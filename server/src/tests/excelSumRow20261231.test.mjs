// Ô cộng tổng nằm trên dòng chuyến: đọc cả sheet, đưa vào web, sửa Excel rồi hoàn tác. Dữ liệu giả.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sum-row-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  DB_PATH: path.join(temp, 'test.db'),
  GROUP_ALLOCATIONS_PATH: path.join(temp, 'groups.json'),
  EXCEL_PATH: path.join(temp, 'none.xlsx'),
  JWT_SECRET: crypto.randomUUID() + crypto.randomUUID(),
  SUPABASE_URL: '',
});
fs.writeFileSync(process.env.DB_PATH, '');

const XLSX = await import('xlsx');
const { db } = await import('../db/database.js');
const { initDatabase } = await import('../db/init.js');
initDatabase();
const { ExcelImportService } = await import('../services/excelImportService.js');
const { previewSync, applySync, undoSync } = await import('../services/excelSync.service.js');
const { listEntity } = await import('../services/directorData.service.js');
const { invalidateExcelMonthCache } = await import('../services/excelMonthService.js');

after(() => {
  db.close?.();
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const now = new Date().toISOString();
db.prepare(`INSERT INTO users(id,username,password_hash,full_name,role,is_active,created_at,updated_at)
  VALUES('sum-row','sum-row','-','Thử','DIRECTOR',1,?,?)`).run(now, now);
const user = { id: 'sum-row', userId: 'sum-row', username: 'sum-row', role: 'DIRECTOR' };

const SHEET = 'T10-2026';
const HEADER = ['STT', 'NGÀY', 'CHỦ HÀNG', 'TUYẾN', 'SỐ CONT', 'BKS', 'LOẠI', 'DẦU', 'TIỀN ĐƯỜNG', 'NX NGOÀI', 'PHÁT SINH', 'CƯỚC RA', 'CƯỚC VÀO', 'ĐÃ TT', 'TƯƠI', 'GHI CHÚ'];
const trip = i => [i, `0${i}/10/2026`, `KHÁCH THỬ ${i}`, 'TUYẾN THỬ', `THUU100000${i}`, `15C-000.1${i}`, '40HC', 50, 300000, '', '', '', 3000000, '', '', ''];
// 4 chuyến ở dòng 2-5; cells ghi đè từng ô, extra là các dòng thêm ở cuối sheet.
function book(cells = {}, extra = []) {
  const sheet = XLSX.utils.aoa_to_sheet([HEADER, ...[1, 2, 3, 4].map(trip), ...extra]);
  for (const [address, cell] of Object.entries(cells)) sheet[address] = cell;
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, SHEET);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}
const parse = buffer => ExcelImportService.parseSheetForSync({ buffer, filename: 'thu.xlsx', sheetName: SHEET });
const errors = parsed => parsed.rows.flatMap(r => r.issues.filter(i => i.level === 'LOI').map(i => i.cell));
const trips = () => { invalidateExcelMonthCache(); return listEntity('trips'); };
const byCont = i => trips().find(t => t.container_number === `THUU100000${i}`);
async function send(buffer) {
  const plan = await previewSync({ buffer, filename: 'thu.xlsx', user });
  const result = applySync({ plan_id: plan.plan_id, sheet: SHEET, run_id: crypto.randomUUID(), confirm: false, choices: {}, user });
  return { plan, result };
}
const subtotal = { t: 'n', v: 900000, f: 'SUBTOTAL(9,I2:I4)' };

test('Dòng chuyến có SUBTOTAL hoặc SUM nhiều dòng bị giữ đúng ô đó', () => {
  for (const f of ['SUBTOTAL(9,I2:I4)', 'SUM(I2:I4)', 'SUM(I2,I3,I4)']) {
    const parsed = parse(book({ I5: { t: 'n', v: 900000, f } }));
    assert.equal(parsed.rows.length, 4);
    assert.deepEqual(errors(parsed), ['I5'], f);
    assert.equal(parsed.rows[3].issues.find(i => i.level === 'LOI').value, 900000);
  }
});

test('Phép tính trong chính dòng chuyến không bị giữ', () => {
  for (const f of ['200000+100000', 'SUM(J5:K5)', 'J5+K5', 'I4']) {
    assert.deepEqual(errors(parse(book({ I5: { t: 'n', v: 300000, f } }))), [], f);
  }
});

test('Dòng tổng cuối sheet vẫn bỏ qua, không thành chuyến và không báo lỗi', () => {
  const total = { I6: { t: 'n', v: 1200000, f: 'SUM(I2:I5)' }, M6: { t: 'n', v: 12000000, f: 'SUM(M2:M5)' } };
  for (const [label, row] of [['có chữ TỔNG', ['TỔNG']], ['không có chữ', [null]]]) {
    const parsed = parse(book(total, [row]));
    assert.equal(parsed.rows.length, 4, label);
    assert.deepEqual(errors(parsed), [], label);
  }
});

test('Chuyến mới bị giữ lại, sửa Excel thì vào web; số sai có sẵn chỉ đổi khi Excel đã sửa; hoàn tác trả lại', async () => {
  const bad = await send(book({ I5: subtotal, H4: { t: 'n', v: 3520800 } }));
  assert.equal(bad.result.added, 2);
  assert.deepEqual(bad.plan.items.filter(i => i.kind === 'HELD').map(i => i.row), [4, 5]);
  assert.equal(byCont(4), undefined);

  // Số tổng từng lọt vào web (gõ thẳng 900.000), lần sau file có công thức: giữ số trên web, báo web cũng đang sai.
  await send(book({ I5: { t: 'n', v: 900000 } }));
  assert.equal(byCont(4).tien_duong, 900000);
  const again = await send(book({ I5: subtotal }));
  assert.equal(again.plan.items.find(i => i.row === 5).issues.find(i => i.cell === 'I5').web_same, true);
  assert.equal(byCont(4).tien_duong, 900000);

  const fixed = await send(book());
  assert.equal(fixed.result.updated, 1);
  assert.equal(byCont(4).tien_duong, 300000);
  assert.equal(trips().length, 4);

  undoSync({ batchId: fixed.result.batch_id, user });
  assert.equal(byCont(4).tien_duong, 900000);
  assert.equal(trips().length, 4);
});
