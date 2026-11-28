/**
 * Lỗi tìm được khi test các thao tác ghi trên bản sao dữ liệu (28/11/2026).
 *   node src/tests/writeFlows20261128.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoachtoan-write-'));
process.env.NODE_ENV = 'test';
process.env.IS_TEST = 'true';
process.env.DB_PATH = path.join(tmp, 'write.db');
process.env.GROUP_ALLOCATIONS_PATH = path.join(tmp, 'groups.json');
process.env.JWT_SECRET = 'kiem-thu-ghi-du-lieu-28-11-2026-khong-dung-that';
process.env.SUPABASE_URL = '';
fs.writeFileSync(process.env.DB_PATH, '');

const { db } = await import('../db/database.js');
const { createTrip } = await import('../services/trip.service.js');
const { saveEntity, listEntity, savePaymentStatusBatch, undoChange, history } = await import('../services/directorData.service.js');
const { createExpense, updateExpense, deleteExpense } = await import('../services/expense.service.js');
const { updateTripEirStatus } = await import('../services/eir.service.js');
const { idempotentWrites } = await import('../middlewares/idempotency.middleware.js');
const { ExcelImportService } = await import('../services/excelImportService.js');
const { default: express } = await import('express');
const { default: jwt } = await import('jsonwebtoken');
const { default: xlsx } = await import('xlsx');

const nowIso = new Date().toISOString();
db.prepare(`INSERT OR IGNORE INTO users (id, username, password_hash, full_name, role, area_id, phone, is_active, created_at, updated_at)
  VALUES ('w-dir', 'w-giamdoc', 'khong-dang-nhap', 'GĐ kiểm thử', 'DIRECTOR', NULL, NULL, 1, ?, ?)`).run(nowIso, nowIso);
const director = { id: 'w-dir', userId: 'w-dir', username: 'w-giamdoc', role: 'DIRECTOR' };

let passed = 0;
const check = async (name, fn) => { await fn(); passed += 1; console.log(`  ✅ ${name}`); };
const row = id => listEntity('trips').find(r => r.id === id);
const mk = (fare = 2000000) => createTrip({ tripData: { trip_date: '2099-06-10', customer_name: 'KH KIEM THU GHI', vehicle_plate: 'XE NGOÀI', base_revenue: fare, trip_revenue: fare }, user: director }).id;

await check('Nhập chi phí qua /expenses: bảng giám đốc thấy ngay khi thêm, sửa, xóa (xóa cache tháng)', () => {
  const id = mk();
  const c0 = row(id).chenh_lech_sau_tru_17; // dựng cache trước
  const { expense } = createExpense({ expenseData: { trip_id: id, expense_type: 'LIFT_ON', amount: 500000 }, user: director });
  assert.equal(c0 - row(id).chenh_lech_sau_tru_17, 500000);
  updateExpense({ expenseId: expense.id, updateData: { amount: 700000 }, user: director });
  assert.equal(c0 - row(id).chenh_lech_sau_tru_17, 700000);
  deleteExpense({ expenseId: expense.id, user: director });
  assert.equal(row(id).chenh_lech_sau_tru_17, c0);
});

await check('Hoàn tác không chép cả dòng đã tính vào lớp phủ; chi phí sau đó vẫn được tính', () => {
  const id = mk();
  const b = row(id);
  saveEntity('trips', id, { customer_payment_status: 'TUOI' }, b._version, director, 'thu tươi');
  const h = history().filter(x => x.record_id === id).sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)))[0];
  undoChange(h.id, director);
  const overlay = JSON.parse(db.prepare("SELECT value FROM director_records WHERE entity='trips' AND record_id=?").get(id).value);
  for (const k of ['additional_expenses', 'chenh_lech_sau_tru_17', 'phoi_balance_due', '_version']) assert.equal(k in overlay, false, k);
  assert.equal(row(id).customer_payment_status, 'CHUA_TT');
  const c0 = row(id).chenh_lech_sau_tru_17;
  createExpense({ expenseData: { trip_id: id, expense_type: 'OTHER', amount: 300000 }, user: director });
  assert.equal(c0 - row(id).chenh_lech_sau_tru_17, 300000);
});

await check('Đổi trạng thái hàng loạt: cuốc đã thu là bỏ qua, không tính là lỗi', () => {
  const a = mk(); const p = mk();
  saveEntity('trips', p, { customer_payment_status: 'DA_TT' }, row(p)._version, director, 'đã thu');
  const r = savePaymentStatusBatch([{ id: a, version: row(a)._version }, { id: p, version: row(p)._version }], 'TUOI', director, 'kiểm thử');
  assert.deepEqual([r.ok, r.failed, r.skipped], [1, 0, 1]);
  assert.equal(row(a).customer_payment_status, 'TUOI');
});

// Lớp chống ghi trùng: lô có lỗi thật -> hoàn tác cả lô và phải báo đúng là chưa lưu
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.user = director; next(); });
app.use(idempotentWrites);
app.post('/batch', (req, res) => res.json({ success: true, data: savePaymentStatusBatch(req.body.items, 'TUOI', director, 'kiểm thử') }));
const server = app.listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const token = jwt.sign({ userId: 'w-dir', username: 'w-giamdoc', role: 'DIRECTOR' }, process.env.JWT_SECRET);
const post = async (items) => {
  const r = await fetch(`http://127.0.0.1:${server.address().port}/batch`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, body: JSON.stringify({ items }) });
  return { status: r.status, body: await r.json() };
};

try {
  await check('Chống ghi trùng: lô có dòng lỗi thật -> 409, không lưu dòng nào, không báo "thành công"', async () => {
    const a = mk(); const z = mk();
    const r = await post([{ id: a, version: row(a)._version }, { id: z, version: 'sai-phien-ban' }]);
    assert.equal(r.status, 409);
    assert.equal(r.body.success, false);
    assert.equal(r.body.data.rolled_back, true);
    assert.equal(r.body.data.ok, 0);
    assert.match(r.body.error, /hoàn tác/);
    assert.equal(row(a).customer_payment_status, 'CHUA_TT');
  });

  await check('Chống ghi trùng: lô chỉ có cuốc bỏ qua -> vẫn lưu dòng hợp lệ (200)', async () => {
    const a = mk(); const p = mk();
    saveEntity('trips', p, { customer_payment_status: 'DA_TT' }, row(p)._version, director, 'đã thu');
    const r = await post([{ id: a, version: row(a)._version }, { id: p, version: row(p)._version }]);
    assert.equal(r.status, 200);
    assert.equal(row(a).customer_payment_status, 'TUOI');
  });
} finally {
  server.close();
}

await check('Trạng thái EIR: chỉ nhận giá trị hợp lệ', () => {
  const id = mk();
  assert.throws(() => updateTripEirStatus({ tripId: id, eirStatus: 'LUNG_TUNG', user: director }), /không hợp lệ/);
  assert.throws(() => updateTripEirStatus({ tripId: id, eirPaidStatus: 'XYZ', user: director }), /không hợp lệ/);
  updateTripEirStatus({ tripId: id, eirStatus: 'DA_TRA', eirPaidStatus: 'DA_TT', user: director });
  assert.equal(db.prepare('SELECT eir_status FROM trips WHERE id=?').get(id).eir_status, 'DA_TRA');
});

await check('Excel: chọn sheet bằng tên đã bỏ khoảng trắng cuối vẫn tìm được', () => {
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet([['STT', 'NGÀY', 'KHÁCH HÀNG', 'CƯỚC']]), 'T11-2026 ');
  const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
  assert.doesNotThrow(() => ExcelImportService.parseAndPreview({ buffer, filename: 'thu.xlsx', sheetName: 'T11-2026' }));
  assert.throws(() => ExcelImportService.parseAndPreview({ buffer, filename: 'thu.xlsx', sheetName: 'T12-2026' }), /Không tìm thấy sheet/);
});

await check('DB mới tạo có đủ cột import_batches.file_hash (để xuất bản sao lưu theo ngày được)', () => {
  assert.ok(db.prepare('PRAGMA table_info(import_batches)').all().some(c => c.name === 'file_hash'));
});

console.log(`PASS write flows 28/11: ${passed}/8`);
