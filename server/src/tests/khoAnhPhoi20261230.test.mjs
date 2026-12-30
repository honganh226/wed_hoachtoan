import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import jwt from 'jsonwebtoken';

const tmp = fs.mkdtempSync(path.resolve('eir-test-'));
const uploads = path.join(tmp, 'uploads');
const disk = path.join(uploads, 'eir');
const http = globalThis.fetch;
const host = '127.0.0.1';
globalThis.fetch = (url, options) => {
  assert.equal(new URL(url).hostname, host);
  return http(url, { ...options, redirect: 'error' });
};

const objects = new Map(), rows = new Map();
const bucket = 'eir-photos';
let db, server, bucketExists = false, fail = '', calls = 0, reads = 0, pages = 0, onUpload;
const fake = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  const body = Buffer.concat(parts);
  const json = () => JSON.parse(body.toString());
  function reply(status, data = {}) {
    res.writeHead(status, { 'Content-Type': Buffer.isBuffer(data) ? 'application/octet-stream' : 'application/json' });
    res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
  }
  assert.equal(req.headers.apikey, 'sb_secret_fake');
  assert.equal(req.headers.authorization, undefined);
  if (url.pathname === '/rest/v1/hoachtoan_state') {
    if (req.method === 'POST') {
      const row = json();
      if (fail === 'snapshot') return reply(409);
      rows.set(row.id, row);
      return reply(201, [{ id: row.id }]);
    }
    const id = url.searchParams.get('id').slice(3);
    return reply(200, rows.has(id) ? [rows.get(id)] : []);
  }

  calls++;
  const route = url.pathname.slice('/storage/v1/'.length);
  if (route === 'bucket/' + bucket) {
    return bucketExists ? reply(200, { public: false }) : reply(404);
  }
  if (route === 'bucket') {
    assert.deepEqual(json(), { name: bucket, id: bucket, public: false });
    bucketExists = true; // Một yêu cầu khác vừa tạo trước.
    return reply(400, { statusCode: '409', error: 'Duplicate' });
  }
  if (route === 'object/list/' + bucket) {
    pages++;
    if (fail === 'list') return reply(503);
    const { prefix, offset, limit } = json();
    const entries = new Map();
    for (const [key, data] of objects) {
      if (!key.startsWith(prefix)) continue;
      const [name, child] = key.slice(prefix.length).split('/');
      entries.set(name, child ? { name, id: null, metadata: null } : { name, id: key, metadata: { size: data.length } });
    }
    const sorted = [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
    return reply(200, sorted.slice(offset, offset + limit));
  }
  if (route === 'object/move') {
    const { bucketId, sourceKey, destinationKey } = json();
    assert.equal(bucketId, bucket);
    if (fail === 'move') return reply(500);
    if (!objects.has(sourceKey)) return reply(404);
    objects.set(destinationKey, objects.get(sourceKey));
    objects.delete(sourceKey);
    return reply(200);
  }
  if (route === 'object/' + bucket && req.method === 'DELETE') {
    for (const key of json().prefixes) {
      assert.match(key, /^trash\/\d{4}-\d{2}-\d{2}\/[^/]+$/);
      objects.delete(key);
    }
    return reply(200, []);
  }
  const name = path.basename(route);
  if (route === 'object/' + bucket + '/' + name && req.method === 'POST') {
    if (fail === 'store') return reply(500);
    assert.equal(req.headers['content-type'], 'application/octet-stream');
    assert.match(name, /^eir_[a-f0-9-]{36}\.jpg$/);
    assert.ok(!objects.has(name));
    objects.set(name, body);
    if (onUpload) await onUpload();
    return reply(200, { Key: name });
  }
  assert.equal(route, 'object/authenticated/' + bucket + '/' + name);
  assert.equal(req.method, 'GET');
  reads++;
  await delay(25);
  if (fail === 'read') return reply(503);
  if (!objects.has(name)) return reply(400, { statusCode: '404', error: 'not_found' });
  return reply(200, objects.get(name));
});

try {
  fake.listen(0, host);
  await once(fake, 'listening');
  Object.assign(process.env, {
    NODE_ENV: 'test', SERVE_TEST: 'false', RENDER_READ_ONLY: 'false', ONLINE_EDITING: 'false',
    DB_PATH: path.join(tmp, 'test.db'), BACKUP_DIR: path.join(tmp, 'backup'), UPLOADS_DIR: uploads,
    GROUP_ALLOCATIONS_PATH: path.join(tmp, 'groups.json'), OFFSITE_HISTORY_FILE: path.join(tmp, 'history.json'),
    JWT_SECRET: randomUUID(), ENCRYPTION_KEY: 'ab'.repeat(32), SUPABASE_URL: '',
    SUPABASE_SECRET_KEY: 'sb_secret_fake', SUPABASE_SERVICE_ROLE_KEY: '',
    EIR_PHOTO_BUCKET: '', EIR_TRASH_KEEP_DAYS: '', EIR_STORAGE_LIMIT_MB: '1', DURABLE_DELTA_MAX_COUNT: '1000'
  });
  fs.writeFileSync(process.env.DB_PATH, '');
  ({ db } = await import('../db/database.js'));
  const { default: app } = await import('../index.js');
  const { initializeDurableState } = await import('../services/durableState.service.js');
  const { cleanEirTrash } = await import('../services/eirPhotoStore.service.js');
  const { getVietnamTodayIso } = await import('../utils/tripFinancials.js');
  server = app.listen(0, host);
  await once(server, 'listening');
  const base = 'http://' + host + ':' + server.address().port;
  const auth = {};
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  for (const role of ['DIRECTOR', 'ACCOUNTANT', 'AREA_MANAGER', 'SECRETARY']) {
    run("INSERT INTO users(id,username,password_hash,full_name,role,area_id,created_at,updated_at) VALUES(?,?,'-',?,?,'B','','')",
      role, role, role, role);
    auth[role] = 'Bearer ' + jwt.sign({ userId: role, role }, process.env.JWT_SECRET);
  }
  for (const id of ['XeA', 'XeB', 'XeC', 'XeD']) {
    run(`INSERT INTO trips(id,trip_code,trip_date,vehicle_plate,customer_name,area_id,created_at,updated_at)
      VALUES(?,?,'2099-01-02','51A','Khách','A','','')`, id, 'CODE-' + id);
  }
  const current = () => db.prepare("SELECT eir_photo_url FROM trips WHERE id='XeA'").get().eir_photo_url;
  const photo = '/api/v1/trips/XeA/eir-photo';
  const status = '/api/v1/trips/eir-photo-status';
  const bytes = Buffer.from('ffd8ff01020304050607ffd9', 'hex');
  const image = { photo_base64: 'data:image/jpeg;base64,' + bytes.toString('base64') };
  async function request(route, expected, method = 'GET', data, role = 'ACCOUNTANT') {
    const headers = role ? { Authorization: auth[role] } : {};
    const form = data instanceof FormData;
    if (!form) headers['Content-Type'] = 'application/json';
    const res = await fetch(base + route, { method, headers, body: form ? data : JSON.stringify(data) });
    assert.equal(res.status, expected, method + ' ' + route + ' (' + res.status + ')');
    if (route.startsWith('/uploads/')) {
      if (expected === 200) {
        assert.match(res.headers.get('cache-control'), /private, no-store/);
        assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; sandbox");
      }
      return Buffer.from(await res.arrayBuffer());
    }
    return res.json();
  }
  const save = (expected = 200, data = image) => request(photo, expected, 'POST', data);
  const trash = name => 'trash/' + getVietnamTodayIso() + '/' + name;
  async function moved(name) {
    for (let i = 0; i < 100 && !objects.has(trash(name)); i++) await delay(10);
    assert.ok(objects.has(trash(name)) && !objects.has(name));
  }

  const local = (await save()).data.photoUrl;
  assert.deepEqual(await request(local, 200), bytes);
  assert.equal((await request(status, 200)).data.enabled, false);
  await request(photo, 200, 'DELETE');
  assert.equal(fs.existsSync(path.join(disk, path.basename(local))), false);
  process.env.SUPABASE_URL = 'http://' + host + ':' + fake.address().port;
  await save(503);
  await cleanEirTrash();
  assert.equal(calls, 0);
  assert.equal(await initializeDurableState(), true);
  await request(photo, 403, 'POST', image, 'AREA_MANAGER');
  await request(status, 403, 'GET', undefined, 'SECRETARY');
  await save(400, { photo_base64: 'AAAA' });
  assert.equal(calls, 0);
  const url = (await save()).data.photoUrl;
  const name = path.basename(url);
  assert.equal(current(), url);
  assert.ok(bucketExists && rows.has('delta:2'));
  const encrypted = objects.get(name);
  assert.equal(encrypted[0], 1);
  assert.equal(encrypted.includes(bytes), false);
  fs.rmSync(uploads, { recursive: true });
  const beforeRead = calls;
  await request(url, 403, 'GET', undefined, 'AREA_MANAGER');
  await request(url, 401, 'GET', undefined, null);
  assert.equal(calls, beforeRead);
  const results = await Promise.all(Array.from({ length: 5 }, () => request(url, 200)));
  for (const result of results) assert.deepEqual(result, bytes);
  assert.deepEqual(fs.readFileSync(path.join(disk, name)), bytes);
  assert.equal(reads, 1);
  fail = 'store';
  assert.match((await save(503)).error, /gửi lại/);
  assert.equal(current(), url);
  assert.deepEqual(await request(url, 200), bytes);
  assert.equal(reads, 1);
  fs.rmSync(disk, { recursive: true });
  fail = 'read';
  await request(url, 502);
  fail = '';
  encrypted[30] ^= 1;
  await request(url, 502);
  assert.ok(!fs.existsSync(path.join(disk, name)));
  encrypted[30] ^= 1;
  objects.set('swap.jpg', encrypted);
  await request('/uploads/eir/swap.jpg', 502);
  await request('/uploads/eir/gone.jpg', 404);
  assert.deepEqual(await request(url, 200), bytes);

  const form = new FormData();
  form.set('photo', new Blob([bytes], { type: 'image/jpeg' }), 'CODE-XeA.jpg');
  const second = (await save(200, form)).data.photoUrl;
  await moved(name);
  assert.notDeepEqual(objects.get(path.basename(second)).subarray(1, 13), encrypted.subarray(1, 13));
  await request(photo, 200, 'DELETE');
  await moved(path.basename(second));
  assert.equal(current(), null);

  run("UPDATE trips SET eir_photo_url='/uploads/eir/gone.jpg' WHERE id='XeB'");
  run("UPDATE trips SET eir_photo_url='/uploads/eir/local.jpg' WHERE id='XeC'");
  run("UPDATE trips SET eir_photo_url='/uploads/eir/zzz.jpg' WHERE id='XeD'");
  fs.writeFileSync(path.join(disk, 'local.jpg'), bytes);
  for (let i = 0; i < 105; i++) objects.set('a' + i + '.jpg', Buffer.alloc(8192));
  objects.set('zzz.jpg', encrypted);
  fail = 'list';
  assert.equal((await request(status, 503)).data, null);
  fail = '';
  const report = (await request(status, 200, 'GET', undefined, 'DIRECTOR')).data;
  assert.deepEqual(report.missing, [{ trip_id: 'XeB', trip_code: 'CODE-XeB', trip_date: '2099-01-02', vehicle_plate: '51A' }]);
  assert.equal(report.usedBytes, [...objects.values()].reduce((n, b) => n + b.length, 0));
  assert.ok(report.warning && report.enabled && report.limitBytes === 1048576);
  const scanned = pages;
  await request(status, 200);
  assert.equal(pages, scanned);
  await request('/api/v1/trips/XeB/eir-photo', 200, 'POST', image);
  assert.deepEqual((await request(status, 200)).data.missing, []);
  await request('/api/v1/trips/XeB/eir-photo', 200, 'DELETE');
  const afterReplace = pages;
  await request(status, 200);
  assert.ok(pages > afterReplace);

  const expired = 'trash/2026-01-01/old.jpg';
  const kept = ['trash/2026-01-02/edge.jpg', 'trash/2026-01-01/zzz.jpg', 'trash/2026-01-01/file.txt',
    'trash/2025-02-30/invalid.jpg', 'other/2020-01-01/out.jpg', 'old.jpg'];
  for (const key of [expired, ...kept]) objects.set(key, bytes);
  const now = new Date('2026-01-31T17:10:00Z'); // 01/02 tại Việt Nam
  process.env.RENDER_READ_ONLY = 'true';
  const before = calls;
  await cleanEirTrash(now);
  await save(403);
  assert.equal(calls, before);
  process.env.RENDER_READ_ONLY = 'false';
  await cleanEirTrash(now);
  assert.ok(!objects.has(expired));
  for (const key of kept) assert.ok(objects.has(key), key);

  onUpload = () => run("UPDATE trips SET is_locked=1 WHERE id='XeA'");
  await save(423);
  assert.equal(current(), null);
  run("UPDATE trips SET is_locked=0 WHERE id='XeA'");
  onUpload = null;
  const both = await Promise.all([save(), save()]);
  const last = current();
  const replaced = both.find(r => r.data.photoUrl !== last);
  await moved(path.basename(replaced.data.photoUrl));
  assert.ok(objects.has(path.basename(last)));
  fail = 'snapshot';
  await save(503);
  assert.equal(current(), last);
  assert.ok(objects.has(path.basename(last)));
  assert.deepEqual(await request(last, 200), bytes);
  console.log('Kho ảnh phơi OK');
} finally {
  globalThis.fetch = http;
  for (const s of [server, fake]) if (s?.listening) await new Promise(resolve => s.close(resolve));
  db?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
