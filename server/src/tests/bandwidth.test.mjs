import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
// Only the unused spreadsheet parser is isolated; real app/auth/RBAC/SQLite/routes,
// ETags, compression and static serving run normally.
await import('./helpers/mockUnusedSheetjs.mjs');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bandwidth-test-'));
Object.assign(process.env, { NODE_ENV: 'test', IS_TEST: 'true', DB_PATH: path.join(temp, 'isolated.db'),
  GROUP_ALLOCATIONS_PATH: path.join(temp, 'groups.json'), BACKUP_DIR: path.join(temp, 'backups'), OFFSITE_HISTORY_FILE: path.join(temp, 'history.json'),
  JWT_SECRET: randomBytes(48).toString('hex'), ENCRYPTION_KEY: randomBytes(32).toString('hex'), SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_SECRET_KEY: '',
  BANDWIDTH_MONTHLY_LIMIT_GB: '1', DURABLE_DELTA_MAX_COUNT: '200' });
fs.writeFileSync(process.env.DB_PATH, '');
const { default: app } = await import('../index.js');
const { db } = await import('../db/database.js');
const meter = await import('../services/bandwidth.service.js');
const { durabilityStatus } = await import('../services/durableState.service.js');
const { default: jwt } = await import('jsonwebtoken');
await (await import('./helpers/bandwidthFixture.mjs')).seedBandwidthFixture(db);
const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${server.address().port}`;
const auth = id => ({ Authorization: 'Bearer ' + jwt.sign({ userId: id }, process.env.JWT_SECRET) });
const get = (url, headers = auth('director')) => fetch(base + url, { headers, cache: 'no-cache', signal: AbortSignal.timeout(5000) });
let passed = 0;
const test = async (name, run) => { await run(); passed++; console.log('PASS', name); };
try {
  await test('Authenticated business JSON revalidates with ETag and empty 304', async () => {
    const a = await get('/api/v1/business/trips'); assert.equal(a.status, 200);
    assert.equal(a.headers.get('cache-control'), 'private, no-cache'); assert.match(a.headers.get('vary'), /Authorization/i);
    const tag = a.headers.get('etag'); assert.ok(tag); await a.arrayBuffer();
    const b = await get('/api/v1/business/trips', { ...auth('director'), 'If-None-Match': tag });
    assert.equal(b.status, 304); assert.equal(await b.text(), '');
    db.prepare("UPDATE trips SET notes='changed synthetic row' WHERE id='synthetic-00000'").run();
    (await import('../services/excelMonthService.js')).invalidateExcelMonthCache();
    const c = await get('/api/v1/business/trips', { ...auth('director'), 'If-None-Match': tag });
    assert.equal(c.status, 200); assert.notEqual(c.headers.get('etag'), tag);
  });
  await test('Role/area separation remains enforced even with another user ETag', async () => {
    const a = await get('/api/v1/data/trips?limit=100', auth('manager-a')); assert.equal(a.status, 200);
    const tag = a.headers.get('etag'), textA = await a.text();
    assert.ok(textA.includes('synthetic-00000')); assert.ok(!textA.includes('synthetic-00001'));
    const b = await get('/api/v1/data/trips?limit=100', { ...auth('manager-b'), 'If-None-Match': tag });
    assert.equal(b.status, 200); assert.notEqual(b.headers.get('etag'), tag);
    const textB = await b.text(); assert.ok(!textB.includes('synthetic-00000')); assert.ok(textB.includes('synthetic-00001'));
  });
  await test('Authentication, errors, uploads, backups and non-GET retain no-store', async () => {
    for (const [url, headers] of [['/api/v1/auth/me', auth('director')], ['/api/v1/business/trips', {}],
      ['/api/v1/unknown', auth('director')], ['/api/v1/backup/download/no-file.sqlite', auth('director')],
      ['/uploads/eir/missing.jpg', auth('director')], ['/.env', {}]]) {
      const r = await get(url, headers); assert.match(r.headers.get('cache-control'), /no-store/, url); await r.arrayBuffer();
    }
    const r = await fetch(base + '/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.match(r.headers.get('cache-control'), /no-store/);
    const backup = (await import('../services/backup.service.js')).createBackup();
    const download = await get('/api/v1/backup/download/' + backup.filename);
    assert.equal(download.status, 200); assert.match(download.headers.get('cache-control'), /no-store/); await download.arrayBuffer();
  });
  await test('A success:false JSON envelope never becomes cacheable even with HTTP 200', async () => {
    const express = (await import('express')).default, { apiCachePolicy } = await import('../middlewares/apiCache.middleware.js');
    const isolated = express(); isolated.use(apiCachePolicy);
    isolated.get('/api/v1/business/failure', (req, res) => { req.user = { role: 'DIRECTOR' }; res.json({ success: false, error: 'synthetic error' }); });
    const s = await new Promise(r => { const s = isolated.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const r = await fetch(`http://127.0.0.1:${s.address().port}/api/v1/business/failure`);
      assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store'); await r.arrayBuffer();
    } finally { s.closeAllConnections(); await new Promise(r => s.close(r)); }
  });
  await test('SSE stays uncompressed/no-store and its authentication is preserved', async () => {
    const abort = new AbortController();
    try {
      const r = await fetch(base + '/api/v1/pl/events', { headers: { ...auth('director'), Accept: 'text/event-stream' }, signal: abort.signal });
      assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /no-store/);
      assert.equal(r.headers.get('content-encoding'), null); await r.body.getReader().read();
    } finally { abort.abort(); }
  });
  await test('Hashed assets immutable for one year; index and SW revalidate', async () => {
    const html = await (await get('/', {})).text(); const asset = html.match(/src="([^"]*\/assets\/[^"]+\.js)"/)?.[1];
    assert.ok(asset, 'Build client before this test.');
    const r = await get(asset, {}); assert.equal(r.headers.get('cache-control'), 'public, max-age=31536000, immutable'); await r.arrayBuffer();
    for (const url of ['/index.html', '/sw.js']) {
      const response = await get(url, {}); assert.equal(response.headers.get('cache-control'), 'no-cache'); await response.arrayBuffer();
    }
  });
  await test('HTTP meter counts exactly encoded gzip bytes, not decoded JSON', async () => {
    const before = meter.bandwidthStatus().httpBytes;
    const raw = await new Promise((resolve, reject) => {
      http.get(base + '/api/v1/business/trips', { headers: { ...auth('director'), 'Accept-Encoding': 'gzip' } }, r => {
        const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => resolve({ encoding: r.headers['content-encoding'], body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });
    assert.equal(raw.encoding, 'gzip'); assert.ok(gunzipSync(raw.body).length > raw.body.length);
    assert.equal(meter.bandwidthStatus().httpBytes - before, raw.body.length);
  });
  await test('Bandwidth endpoint is DIRECTOR only', async () => {
    assert.equal((await get('/api/v1/health/bandwidth', {})).status, 401);
    assert.equal((await get('/api/v1/health/bandwidth', auth('accountant'))).status, 403);
    const r = await get('/api/v1/health/bandwidth'); assert.equal(r.status, 200); assert.match(r.headers.get('cache-control'), /no-store/);
    const body = await r.json(); assert.ok(body.data.totalBytes > 0);
  });
  await test('Supabase request body, including a daily snapshot, is counted once at UTF-8 size', async () => {
    const svc = await import('../services/durableState.service.js');
    const main = { id: 'main', revision: 17, payload: svc.__snapshotCodec.encrypt(svc.captureState()) };
    const original = globalThis.fetch; let postedBytes = 0;
    process.env.SUPABASE_URL = 'https://supabase.test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-only';
    globalThis.fetch = async (url, options = {}) => {
      assert.equal(new URL(url).hostname, 'supabase.test');
      if (options.method === 'POST') { postedBytes += Buffer.byteLength(options.body); return Response.json([]); }
      if (options.method === 'DELETE') return Response.json([]);
      return Response.json(new URL(url).searchParams.get('id') === 'eq.main' ? [main] : []);
    };
    try {
      assert.equal(await svc.initializeDurableState(), true);
      const before = meter.bandwidthStatus().supabaseBytes;
      process.env.NODE_ENV = 'development'; process.env.IS_TEST = 'false';
      assert.equal((await svc.createDailySnapshot()).saved, true);
      assert.ok(postedBytes > 0); assert.equal(meter.bandwidthStatus().supabaseBytes - before, postedBytes);
    } finally {
      globalThis.fetch = original; process.env.SUPABASE_URL = ''; process.env.SUPABASE_SERVICE_ROLE_KEY = '';
      process.env.NODE_ENV = 'test'; process.env.IS_TEST = 'true';
    }
  });
  await test('60/80/95 thresholds, public flags and doubled compaction count', async () => {
    const reach = bytes => meter.recordBandwidth('http', bytes - meter.bandwidthStatus().totalBytes);
    reach(600000000); assert.equal(meter.bandwidthStatus().level, 'warning');
    assert.equal(durabilityStatus().deltaMaxCount, 200);
    reach(800000000); assert.equal(meter.bandwidthStatus().savingMode, true); assert.equal(durabilityStatus().deltaMaxCount, 400);
    reach(950000000); assert.equal(meter.bandwidthStatus().critical, true);
    const r = await get('/api/v1/business/trips'); assert.equal(r.headers.get('x-bandwidth-mode'), 'saving');
    assert.equal(r.headers.get('x-bandwidth-critical'), 'true'); await r.arrayBuffer();
  });
  await test('Ten-minute batching persists once, no network request per response, survives reopening SQLite', async () => {
    const time = new Date(Date.now() + 600001);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM bandwidth_usage').get().n, 0);
    assert.equal(meter.persistBandwidth(time).persisted, true);
    const changes = db.prepare('SELECT total_changes() n').get().n;
    meter.recordBandwidth('http', 55); assert.equal(meter.persistBandwidth(new Date(time.getTime() + 1)).persisted, false);
    assert.equal(db.prepare('SELECT total_changes() n').get().n, changes);
    const copy = new DatabaseSync(process.env.DB_PATH, { readOnly: true });
    assert.ok(copy.prepare('SELECT http_bytes+supabase_bytes AS bytes FROM bandwidth_usage').get().bytes >= 950000000); copy.close();
  });
  await test('Small meter batches never trigger a delta; significant batches sync only once', async () => {
    meter.markBandwidthSynced(); process.env.NODE_ENV = 'development'; process.env.IS_TEST = 'false';
    let tick, now = new Date(Date.now() + 1200002), syncs = 0, queued = 0, stopped = false;
    const task = meter.initBandwidthPersistence({ ready: () => true, now: () => now,
      runSerialized: async fn => { queued++; await fn(); }, sync: async () => { syncs++; meter.markBandwidthSynced(); },
      schedule: (fn, ms) => { assert.equal(ms, 600000); tick = fn; return {}; }, cancel() { stopped = true; } });
    await tick(); assert.equal(syncs, 0);
    meter.recordBandwidth('supabase', 1024 * 1024); now = new Date(now.getTime() + 600000);
    await tick(); assert.equal(syncs, 1); await tick(); assert.equal(syncs, 1); assert.ok(queued >= 2);
    task.stop(); assert.equal(stopped, true); await tick(); assert.equal(syncs, 1);
    process.env.NODE_ENV = 'test'; process.env.IS_TEST = 'true';
  });
  await test('Restart preserves newer local counters; next sync changes only the meter table', async () => {
    const svc = await import('../services/durableState.service.js');
    const before = meter.readPersistedBandwidth(), cloudState = svc.captureState();
    cloudState.tables.bandwidth_usage = [];
    const main = { id: 'main', revision: 80, payload: svc.__snapshotCodec.encrypt(cloudState) };
    const original = globalThis.fetch; let delta;
    process.env.SUPABASE_URL = 'https://supabase.test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-only';
    globalThis.fetch = async (url, options = {}) => {
      assert.equal(new URL(url).hostname, 'supabase.test');
      if (options.method === 'POST') { delta = JSON.parse(options.body); return Response.json([]); }
      return Response.json(new URL(url).searchParams.get('id') === 'eq.main' ? [main] : []);
    };
    try {
      assert.equal(await svc.initializeDurableState(), true);
      assert.deepEqual(meter.readPersistedBandwidth(), before);
      await svc.__durableTest.flushState();
      assert.deepEqual(Object.keys(svc.__snapshotCodec.decrypt(delta.payload).tables), ['bandwidth_usage']);
    } finally { globalThis.fetch = original; process.env.SUPABASE_URL = ''; process.env.SUPABASE_SERVICE_ROLE_KEY = ''; }
  });
  await test('VN calendar month rollover separates November and December counters', async () => {
    const november = new Date('2026-11-30T16:59:59Z'), december = new Date('2026-11-30T17:00:00Z');
    const before = meter.bandwidthStatus(december).httpBytes;
    meter.recordBandwidth('http', 17, november); meter.recordBandwidth('http', 29, december);
    assert.equal(meter.bandwidthStatus(november).month, '2026-11'); assert.equal(meter.bandwidthStatus(december).month, '2026-12');
    assert.equal(meter.bandwidthStatus(december).httpBytes - before, 29);
  });
  await test('Configured quota and thresholds work; invalid ordering uses safe defaults', async () => {
    Object.assign(process.env, { BANDWIDTH_MONTHLY_LIMIT_GB: '2', BANDWIDTH_WARN_PERCENT: '10', BANDWIDTH_SAVING_PERCENT: '20', BANDWIDTH_CRITICAL_PERCENT: '30' });
    assert.equal(meter.bandwidthStatus().limitBytes, 2e9);
    assert.deepEqual(meter.bandwidthStatus().thresholds, { warning: 10, saving: 20, critical: 30 });
    assert.equal(meter.bandwidthStatus().critical, true);
    process.env.BANDWIDTH_WARN_PERCENT = '90'; process.env.BANDWIDTH_MONTHLY_LIMIT_GB = 'invalid';
    assert.equal(meter.bandwidthStatus().limitBytes, 5e9);
    assert.deepEqual(meter.bandwidthStatus().thresholds, { warning: 60, saving: 80, critical: 95 });
  });
  console.log(`PASS bandwidth server: ${passed} cases (real app/HTTP/RBAC/gzip/SQLite; unused Excel parser isolated).`);
} finally {
  server.closeAllConnections(); await new Promise(r => server.close(r)); db.close(); fs.rmSync(temp, { recursive: true, force: true });
}
