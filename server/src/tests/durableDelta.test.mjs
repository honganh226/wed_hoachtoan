/**
 * Ghi tăng dần lên Supabase (28/11/2026): mỗi lần ghi chỉ gửi phần thay đổi (delta),
 * khôi phục = bản gốc + delta, gộp lại khi đủ số lượng. Dùng Supabase giả lập trong bộ nhớ.
 *   node src/tests/durableDelta.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoachtoan-delta-'));
process.env.NODE_ENV = 'test';
process.env.IS_TEST = 'true';
process.env.DB_PATH = path.join(tmp, 'delta.db');
process.env.GROUP_ALLOCATIONS_PATH = path.join(tmp, 'groups.json');
process.env.ENCRYPTION_KEY = randomBytes(32).toString('hex');
process.env.SUPABASE_URL = 'https://supabase.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'khoa-gia-lap';
process.env.DURABLE_DELTA_MAX_COUNT = '1000';
fs.writeFileSync(process.env.DB_PATH, '');

// ---- Supabase (PostgREST) giả lập cho bảng hoachtoan_state ----
const store = new Map();
const sent = [];
let failNextPost = false;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const match = (row, params) => {
  for (const [k, v] of params) {
    if (k === 'select' || k === 'order') continue;
    const dot = v.indexOf('.');
    const op = v.slice(0, dot);
    const val = v.slice(dot + 1);
    const cell = row[k];
    if (op === 'eq' && String(cell) !== val) return false;
    if (op === 'gt' && !(Number(cell) > Number(val))) return false;
    if (op === 'lte' && !(Number(cell) <= Number(val))) return false;
    if (op === 'like' && !new RegExp('^' + val.split('*').map(escapeRe).join('.*') + '$').test(String(cell))) return false;
  }
  return true;
};
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  assert.equal(u.pathname, '/rest/v1/hoachtoan_state');
  const params = [...u.searchParams.entries()];
  const method = opts.method || 'GET';
  const body = opts.body ? JSON.parse(opts.body) : null;
  if (opts.body) sent.push({ method, bytes: opts.body.length, id: body.id });
  const reply = (status, data) => new Response(data === undefined ? '' : JSON.stringify(data), { status });
  const rows = () => [...store.values()].filter(r => match(r, params)).sort((a, b) => a.revision - b.revision);
  if (method === 'GET') return reply(200, rows());
  if (method === 'POST') {
    if (failNextPost) { failNextPost = false; store.set(body.id, { ...body }); throw Error('mất mạng giả lập'); }
    if (store.has(body.id)) return reply(409, { message: 'duplicate key' });
    store.set(body.id, { ...body });
    return reply(201, [body]);
  }
  if (method === 'PATCH') { const hit = rows(); for (const r of hit) Object.assign(r, body); return reply(200, hit); }
  if (method === 'DELETE') { const hit = rows(); for (const r of hit) store.delete(r.id); return reply(200, hit); }
  throw Error('method lạ ' + method);
};

const { db } = await import('../db/database.js');
const svc = await import('../services/durableState.service.js');
const { captureState, restoreState, initializeDurableState, __snapshotCodec, __durableTest: T } = svc;
const { seedJanuaryIfMissing } = await import('./helpers/seedJanuary.mjs');
const { excelMonthService } = await import('../services/excelMonthService.js');

await seedJanuaryIfMissing();
let passed = 0;
const check = async (name, fn) => { await fn(); passed += 1; console.log(`  ✅ ${name}`); };
const canon = (state) => JSON.stringify(Object.fromEntries(Object.entries(state.tables).sort(([a], [b]) => a.localeCompare(b))
  .map(([n, rows]) => [n, rows.map(r => JSON.stringify(r)).sort()]))) + JSON.stringify(state.allocations || {});
const reload = async () => {
  restoreState({ format: 1, tables: {}, allocations: {} }); // xóa sạch như máy chủ mới khởi động
  assert.equal(db.prepare('SELECT COUNT(*) n FROM trips').get().n, 0);
  return initializeDurableState();
};

// Bản gốc hiện có trên Supabase (định dạng cũ, chỉ có dòng main)
const full = captureState();
store.set('main', { id: 'main', revision: 10, payload: __snapshotCodec.encrypt(full), write_id: 'cu', payload_hash: 'cu' });
const fullBytes = store.get('main').payload.length;

await check('Khôi phục từ dòng main cũ (chưa có delta) như trước', async () => {
  assert.equal(await reload(), true);
  assert.equal(canon(captureState()), canon(full));
  assert.deepEqual([T.status().revision, T.status().baseRevision, T.status().deltaCount], [10, 10, 0]);
});

const tripIds = db.prepare('SELECT id FROM trips ORDER BY rowid').all().map(r => r.id);
const orderBefore = tripIds.slice();

await check('Sửa 1 cuốc: chỉ gửi 1 delta nhỏ, không ghi đè main', async () => {
  db.prepare('UPDATE trips SET notes = ? WHERE id = ?').run('ghi chú delta', tripIds[5]);
  sent.length = 0;
  await T.flushState();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, 'delta:11');
  assert.ok(sent[0].bytes * 20 < fullBytes, `delta quá lớn: ${sent[0].bytes} so với ${fullBytes}`);
  assert.equal(store.get('main').revision, 10);
  assert.equal(T.status().revision, 11);
});

await check('Không có thay đổi: không gửi gì, revision giữ nguyên', async () => {
  sent.length = 0;
  await T.flushState();
  assert.equal(sent.length, 0);
  assert.equal(T.status().revision, 11);
});

await check('Thêm, xóa dòng; bảng khóa chính kép (director_records); phân bổ nhóm', async () => {
  const removed = tripIds[7];
  db.prepare('DELETE FROM containers WHERE trip_id = ?').run(removed);
  db.prepare('DELETE FROM trips WHERE id = ?').run(removed);
  db.prepare("INSERT OR REPLACE INTO director_records (entity, record_id, value) VALUES ('trips', ?, ?)").run(tripIds[3], JSON.stringify({ id: tripIds[3], customer_payment_status: 'TUOI' }));
  excelMonthService.groupAllocations.set('nhom-thu', { a: 1 });
  await T.flushState();
  db.prepare("UPDATE director_records SET value = ? WHERE entity = 'trips' AND record_id = ?").run(JSON.stringify({ id: tripIds[3], customer_payment_status: 'DA_TT' }), tripIds[3]);
  await T.flushState();
  assert.equal(T.status().revision, 13);
});

await check('Khởi động lại: bản gốc + 3 delta ra đúng dữ liệu, giữ thứ tự dòng', async () => {
  const expected = canon(captureState());
  excelMonthService.groupAllocations = new Map();
  assert.equal(await reload(), true);
  assert.equal(canon(captureState()), expected);
  assert.deepEqual([T.status().revision, T.status().baseRevision, T.status().deltaCount], [13, 10, 3]);
  const order = db.prepare('SELECT id FROM trips ORDER BY rowid').all().map(r => r.id);
  assert.deepEqual(order, orderBefore.filter(id => id !== tripIds[7]));
  assert.equal(db.prepare('SELECT notes FROM trips WHERE id = ?').get(tripIds[5]).notes, 'ghi chú delta');
  assert.deepEqual(excelMonthService.groupAllocations.get('nhom-thu'), { a: 1 });
});

await check('Hai nơi cùng ghi: revision đã có người ghi -> báo xung đột, chuyển chỉ đọc', async () => {
  store.set('delta:14', { id: 'delta:14', revision: 14, payload: 'x', write_id: 'phien-khac' });
  db.prepare('UPDATE trips SET notes = ? WHERE id = ?').run('ghi đè', tripIds[6]);
  await assert.rejects(T.flushState(), /Xung đột phiên bản/);
  assert.equal(T.status().ready, false);
  store.delete('delta:14');
  assert.equal(await reload(), true);
});

await check('Mất mạng nhưng delta đã tới Supabase: nhận ra là của mình, không báo lỗi', async () => {
  db.prepare('UPDATE trips SET notes = ? WHERE id = ?').run('mất mạng', tripIds[8]);
  failNextPost = true;
  await T.flushState();
  assert.equal(T.status().revision, 14);
  assert.ok(store.has('delta:14'));
});

await check('Gộp snapshot: main thành bản đầy đủ ở revision hiện tại, xóa delta cũ, khôi phục vẫn đúng', async () => {
  process.env.DURABLE_DELTA_MAX_COUNT = '1';
  db.prepare('UPDATE trips SET notes = ? WHERE id = ?').run('trước khi gộp', tripIds[9]);
  await T.flushState();
  assert.equal(T.status().compactionPending, true);
  await T.compactState();
  assert.equal(store.get('main').revision, 15);
  assert.equal([...store.keys()].filter(k => k.startsWith('delta:')).length, 0);
  assert.deepEqual([T.status().baseRevision, T.status().deltaCount, T.status().compactionPending], [15, 0, false]);
  const expected = canon(captureState());
  process.env.DURABLE_DELTA_MAX_COUNT = '1000';
  assert.equal(await reload(), true);
  assert.equal(canon(captureState()), expected);
  assert.equal(T.status().revision, 15);
});

await check('Phiên cũ ghi sau khi nơi khác đã gộp xa hơn -> xung đột', async () => {
  store.get('main').revision = 30; // nơi khác đã gộp tới r30
  db.prepare('UPDATE trips SET notes = ? WHERE id = ?').run('cũ', tripIds[10]);
  await assert.rejects(T.flushState(), /Xung đột phiên bản/);
  assert.equal(T.status().ready, false);
  store.get('main').revision = 15;
  store.delete('delta:16');
});

await check('Chuỗi delta bị đứt -> không khôi phục, giữ chỉ đọc', async () => {
  store.set('delta:17', { id: 'delta:17', revision: 17, payload: __snapshotCodec.encrypt({ format: 'delta1', tables: {} }) });
  assert.equal(await reload(), false);
  assert.equal(T.status().ready, false);
  store.delete('delta:17');
  assert.equal(await reload(), true);
});

await check('Lệnh gộp thủ công: đưa mọi delta vào main, chạy lại thì không gộp nữa', async () => {
  db.prepare('UPDATE trips SET notes = ? WHERE id = ?').run('trước khi chuyển máy chủ', tripIds[11]);
  await T.flushState();
  assert.ok(store.has('delta:16'));
  const first = await svc.forceCompaction();
  assert.equal(first.compacted, true);
  assert.equal(store.get('main').revision, 16);
  assert.equal([...store.keys()].filter(k => k.startsWith('delta:')).length, 0);
  // code cũ chỉ đọc main vẫn thấy thay đổi mới nhất
  const mainState = __snapshotCodec.decrypt(store.get('main').payload);
  assert.equal(mainState.tables.trips.find(t => t.id === tripIds[11]).notes, 'trước khi chuyển máy chủ');
  assert.equal((await svc.forceCompaction()).compacted, false);
});

console.log(`PASS durable delta: ${passed}/11`);
