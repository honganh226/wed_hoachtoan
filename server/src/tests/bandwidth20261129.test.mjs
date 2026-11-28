/**
 * Giảm băng thông + đồng hồ băng thông (29/11/2026).
 *   node src/tests/bandwidth20261129.test.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import http from 'node:http';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoachtoan-bandwidth-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(temp, 'bw.db');
process.env.GROUP_ALLOCATIONS_PATH = path.join(temp, 'groups.json');
process.env.JWT_SECRET = randomBytes(48).toString('hex');
process.env.SUPABASE_URL = ''; process.env.SUPABASE_SERVICE_ROLE_KEY = ''; process.env.SUPABASE_SECRET_KEY = '';
new DatabaseSync(process.env.DB_PATH).close();

const { default: jwt } = await import('jsonwebtoken');
const { default: app } = await import('../index.js');
const { db } = await import('../db/database.js');
const { createTrip } = await import('../services/trip.service.js');
const bw = await import('../services/bandwidthMeter.service.js');
const { isCacheableApiRead } = await import('../middlewares/security.middleware.js');

const now = new Date().toISOString();
for (const [id, role] of [['bw-director', 'DIRECTOR'], ['bw-secretary', 'SECRETARY']]) {
  db.prepare('INSERT INTO users(id,username,password_hash,full_name,role,area_id,is_active,created_at,updated_at) VALUES(?,?,?,?,?,NULL,1,?,?)').run(id, id, 'x', id, role, now, now);
}
const director = { id: 'bw-director', userId: 'bw-director', username: 'bw-director', role: 'DIRECTOR' };
const token = (id, role) => jwt.sign({ id, userId: id, username: id, role }, process.env.JWT_SECRET, { expiresIn: '5m' });
const H = { Authorization: 'Bearer ' + token('bw-director', 'DIRECTOR') };
createTrip({ tripData: { trip_date: '2099-07-01', customer_name: 'KH BANG THONG', base_revenue: 2000000, trip_revenue: 2000000 }, user: director });

const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${server.address().port}`;
const get = (route, headers = H) => fetch(base + route, { headers });
// Hỏi lại như bộ nhớ đệm trình duyệt: http thô (fetch() tự thêm Cache-Control: no-cache khi tự gắn If-None-Match)
const revalidate = (route, etag) => new Promise((resolve, reject) => {
  const req = http.get(base + route, { headers: { ...H, 'If-None-Match': etag } }, (res) => {
    let body = ''; res.on('data', c => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
  });
  req.on('error', reject);
});
let passed = 0;
const check = async (name, fn) => { await fn(); passed += 1; console.log(`  ✅ ${name}`); };

try {
  await check('API đọc nghiệp vụ: private, no-cache + ETag; gửi lại If-None-Match -> 304 rỗng', async () => {
    const r1 = await get('/api/v1/business/debts');
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get('cache-control'), 'private, no-cache');
    assert.match(r1.headers.get('vary') || '', /Authorization/i);
    const etag = r1.headers.get('etag');
    assert.ok(etag);
    await r1.text();
    const r2 = await revalidate('/api/v1/business/debts', etag);
    assert.equal(r2.status, 304);
    assert.equal(r2.body.length, 0);
  });

  await check('Dữ liệu đổi -> 200 với ETag mới', async () => {
    const r1 = await get('/api/v1/business/trips'); const e1 = r1.headers.get('etag'); await r1.text();
    createTrip({ tripData: { trip_date: '2099-07-02', customer_name: 'KH BANG THONG 2', base_revenue: 3000000, trip_revenue: 3000000 }, user: director });
    const r2 = await revalidate('/api/v1/business/trips', e1);
    assert.equal(r2.status, 200);
    assert.notEqual(r2.headers.etag, e1);
  });

  await check('Đường dẫn nhạy cảm, lỗi và phương thức ghi vẫn no-store', async () => {
    for (const route of ['/api/v1/backup/list', '/api/v1/auth/me', '/api/v1/health/bandwidth']) {
      const r = await get(route); await r.text();
      assert.equal(r.headers.get('cache-control'), 'no-store', route);
    }
    const unauth = await fetch(base + '/api/v1/business/debts'); await unauth.text();
    assert.equal(unauth.status, 401);
    assert.equal(unauth.headers.get('cache-control'), 'no-store');
    const notFound = await get('/api/v1/business/trip/khong-co-cuoc-nay'); await notFound.text();
    assert.ok(notFound.status >= 400);
    assert.equal(notFound.headers.get('cache-control'), 'no-store');
    assert.equal(notFound.headers.get('etag'), null);
    for (const [m, r] of [['POST', '/business/debts'], ['GET', '/auth/me'], ['GET', '/pl/events'], ['GET', '/trips/x/eir-photo'], ['GET', '/backup/download/a']]) {
      assert.equal(isCacheableApiRead(m, r), false, `${m} ${r}`);
    }
    assert.equal(isCacheableApiRead('GET', '/manage/trips'), true);
  });

  await check('Đồng hồ: đếm byte HTTP và Supabase, ngưỡng 60/80/95% đổi chế độ', async () => {
    bw.__bandwidthTest.reset();
    const before = bw.bandwidthStatus().http_bytes;
    const r = await get('/api/v1/business/trips'); await r.text();
    await new Promise(res => setTimeout(res, 50));
    assert.ok(bw.bandwidthStatus().http_bytes > before, 'phải đếm byte phản hồi');
    process.env.BANDWIDTH_MONTHLY_LIMIT_GB = '0.001'; // ~1 MB để thử ngưỡng
    bw.__bandwidthTest.reset();
    const limit = 0.001 * 1024 ** 3;
    const modeAt = (pct) => { bw.__bandwidthTest.reset(); bw.recordSupabaseBytes(limit * pct / 100); return bw.bandwidthStatus().mode; };
    assert.equal(modeAt(10), 'normal');
    assert.equal(modeAt(65), 'warn');
    assert.equal(modeAt(85), 'saver');
    assert.equal(bw.isSaverMode(), true);
    assert.equal(modeAt(96), 'critical');
    const res = await get('/api/v1/business/debts'); await res.text();
    assert.equal(res.headers.get('x-bandwidth-mode'), 'critical');
    delete process.env.BANDWIDTH_MONTHLY_LIMIT_GB;
  });

  await check('Lưu theo đợt vào DB; đọc lại làm mốc, không cộng trùng', async () => {
    bw.__bandwidthTest.reset();
    bw.recordHttpBytes(1000); bw.recordSupabaseBytes(500);
    assert.equal(bw.persistBandwidth(), true);
    assert.equal(bw.persistBandwidth(), false, 'không có số mới thì không ghi lại');
    const month = bw.bandwidthStatus().month;
    const row = db.prepare('SELECT http_bytes, supabase_bytes FROM bandwidth_usage WHERE month=?').get(month);
    assert.deepEqual([row.http_bytes, row.supabase_bytes], [1000, 500]);
    bw.recordHttpBytes(200);
    bw.loadBandwidthFromDb(); // như sau khi khôi phục từ Supabase
    bw.loadBandwidthFromDb();
    assert.equal(bw.bandwidthStatus().http_bytes, 1200);
    assert.equal(bw.bandwidthStatus().supabase_bytes, 500);
  });

  await check('API băng thông: giám đốc xem đầy đủ, vai trò khác chỉ thấy chế độ', async () => {
    const d = await (await get('/api/v1/health/bandwidth')).json();
    assert.equal(d.success, true);
    assert.ok('used_bytes' in d.data && 'limit_gb' in d.data);
    const s = await (await get('/api/v1/health/bandwidth', { Authorization: 'Bearer ' + token('bw-secretary', 'SECRETARY') })).json();
    assert.deepEqual(Object.keys(s.data).sort(), ['mode', 'month']);
    const anon = await fetch(base + '/api/v1/health/bandwidth'); await anon.text();
    assert.equal(anon.status, 401);
  });

  await check('File giao diện /assets nhớ lâu dài (immutable); index.html luôn hỏi lại', async () => {
    const dist = path.resolve('..', 'client', 'dist');
    if (!fs.existsSync(path.join(dist, 'index.html'))) { console.log('    (bỏ qua: chưa build client/dist)'); return; }
    const html = await (await fetch(base + '/')).text();
    const asset = html.match(/\/assets\/[^"']+\.js/)?.[0];
    const a = await fetch(base + asset); await a.arrayBuffer();
    assert.match(a.headers.get('cache-control'), /immutable/);
    const i = await fetch(base + '/index.html'); await i.text();
    assert.doesNotMatch(i.headers.get('cache-control') || '', /immutable/);
  });
} finally {
  server.close();
}
console.log(`PASS bandwidth 29/11: ${passed}/7`);
