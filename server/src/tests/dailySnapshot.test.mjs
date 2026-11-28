import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-snapshot-test-'));
Object.assign(process.env, { NODE_ENV: 'test', IS_TEST: 'true', DB_PATH: path.join(temp, 'live.db'),
  GROUP_ALLOCATIONS_PATH: path.join(temp, 'live-groups.json'), BACKUP_DIR: path.join(temp, 'backups'),
  ENCRYPTION_KEY: randomBytes(32).toString('hex'), JWT_SECRET: randomBytes(48).toString('hex'),
  SUPABASE_URL: 'https://supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'mock-only', SUPABASE_SECRET_KEY: '',
  DAILY_SNAPSHOT_KEEP_DAYS: '30', DURABLE_DELTA_MAX_COUNT: '1000',
});
fs.writeFileSync(process.env.DB_PATH, '');
await import('./helpers/mockSnapshotExcel.mjs');
const { db } = await import('../db/database.js');
await import('../services/directorData.service.js');
const svc = await import('../services/durableState.service.js');
const { initDailySnapshotScheduler } = await import('../services/dailySnapshot.service.js');
const { exportDailySnapshot } = await import('../services/dailySnapshotExport.service.js');
const { excelMonthService } = await import('../services/excelMonthService.js');
const { captureState, restoreState, initializeDurableState, createDailySnapshot, listDailySnapshots,
  readDailySnapshot, __snapshotCodec, __durableTest: T } = svc;
const { default: express } = await import('express');
const { default: jwt } = await import('jsonwebtoken');
const { default: backupRouter } = await import('../routes/backup.routes.js');
const realFetch = globalThis.fetch;
const store = new Map(), requests = [];
let failUpload = false, failPrune = false;
function matches(row, params) {
  for (const [key, value] of params) {
    if (['select', 'order', 'on_conflict'].includes(key)) continue;
    const dot = value.indexOf('.'), op = value.slice(0, dot), val = value.slice(dot + 1), cell = row[key];
    if (op === 'eq' && String(cell) !== val) return false;
    if (op === 'gt' && !(Number(cell) > Number(val))) return false;
    if (op === 'lte' && !(Number(cell) <= Number(val))) return false;
    if (op === 'lt' && !(String(cell) < val)) return false;
    if (op === 'like' && !String(cell).startsWith(val.replace(/\*$/, ''))) return false;
    if (!['eq', 'gt', 'lte', 'lt', 'like'].includes(op)) throw Error('Unsupported mock filter');
  }
  return true;
}
function handle(url, opts = {}) {
  const u = new URL(url);
  assert.equal(u.pathname, '/rest/v1/hoachtoan_state');
  const method = opts.method || 'GET';
  const body = opts.body ? JSON.parse(opts.body) : null;
  requests.push({ method, url: u, id: body?.id });
  let rows = [...store.values()].filter(row => matches(row, u.searchParams));
  if (method === 'POST') {
    if (body.id.startsWith('daily:') && failUpload) return { status: 503, data: [] };
    if (store.has(body.id) && !opts.headers?.Prefer?.includes('resolution=merge-duplicates')) return { status: 409, data: [] };
    store.set(body.id, { ...body }); rows = [body];
  } else if (method === 'PATCH') rows.forEach(row => Object.assign(row, body));
  else if (method === 'DELETE') {
    if (u.searchParams.getAll('id').some(v => v.startsWith('like.daily')) && failPrune) return { status: 503, data: [] };
    rows.forEach(row => store.delete(row.id));
  } else assert.equal(method, 'GET');
  if (u.searchParams.get('order') === 'revision.asc') rows.sort((a, b) => a.revision - b.revision);
  if (u.searchParams.get('order') === 'id.desc') rows.sort((a, b) => b.id.localeCompare(a.id));
  const fields = u.searchParams.get('select')?.split(',');
  return { status: 200, data: rows.map(row => fields ? Object.fromEntries(fields.map(k => [k, row[k]])) : { ...row }) };
}
globalThis.fetch = async (url, opts) => {
  assert.equal(new URL(url).hostname, 'supabase.test', 'tests must never call a real cloud');
  const r = handle(url, opts);
  return Response.json(r.data, { status: r.status });
};
const canon = state => JSON.stringify(Object.fromEntries(Object.entries(state.tables).sort(([a], [b]) => a.localeCompare(b))
  .map(([name, rows]) => [name, rows.map(r => JSON.stringify(r)).sort()]))) + JSON.stringify(state.allocations || {});
const now = new Date('2026-11-27T18:00:00Z'); // 01:00 on 28 Nov in Vietnam
const stamp = '2026-11-28T00:00:00Z';
for (const role of ['DIRECTOR', 'ACCOUNTANT', 'SECRETARY']) db.prepare('INSERT INTO users(id,username,password_hash,full_name,role,created_at,updated_at) VALUES(?,?,?,?,?,?,?)')
  .run(role, role, 'not-a-real-password', 'TEST', role, stamp, stamp);
for (const [id, fare, status] of [['one', 1000000, 'DA_TT'], ['two', 2000000, 'CHUA_TT']]) {
  db.prepare('INSERT INTO trips(id,trip_code,trip_date,customer_name,trip_revenue,base_revenue,total_revenue,customer_payment_status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id, id, '2026-11-28', 'SYNTHETIC', fare, fare, fare * 1.08, status, stamp, stamp);
}
excelMonthService.groupAllocations.set('synthetic-group', { mode: 'MANUAL', allocations: { one: 100 } });
const initial = captureState();
store.set('main', { id: 'main', revision: 40, payload: __snapshotCodec.encrypt(initial), updated_at: stamp });
let passed = 0, api, cloud;
const check = async (name, fn) => { await fn(); passed++; console.log('PASS', name); };
const scheduler = (rows, time = now) => {
  const state = { captures: 0, scheduled: 0, stopped: false, ready: true };
  state.task = initDailySnapshotScheduler({ getStatus: () => ({ configured: true, ready: state.ready }),
    capture: async () => { state.captures++; }, list: async () => rows, now: () => time,
    schedule: (expression, callback, options) => { state.scheduled++; state.cron = callback;
      assert.equal(options.timezone, 'Asia/Ho_Chi_Minh'); assert.equal(expression, '59 23 * * *');
      return { stop() { state.stopped = true; } }; },
    delay: (callback, ms) => { assert.equal(ms, 120000); state.catchUp = callback; return { unref() {} }; },
    cancel() { state.cancelled = true; },
    repeat: (callback, ms) => { assert.equal(ms, 1800000); state.periodic = callback;
      return { unref() { state.periodicUnref = true; } }; },
    cancelRepeat() { state.periodicCancelled = true; },
  });
  return state;
};
try {
  await check('No backup before ready, without Supabase, or in test mode', async () => {
    assert.equal((await createDailySnapshot({ now })).saved, false);
    assert.equal(requests.length, 0);
    assert.equal(initDailySnapshotScheduler(), null);
    process.env.IS_TEST = 'false'; process.env.NODE_ENV = 'development';
    assert.equal((await createDailySnapshot({ now })).saved, false);
    const url = process.env.SUPABASE_URL; process.env.SUPABASE_URL = '';
    assert.equal((await createDailySnapshot({ now })).saved, false);
    assert.deepEqual(await listDailySnapshots(), []); process.env.SUPABASE_URL = url;
  });
  await check('Restore main and write a real delta before daily capture', async () => {
    assert.equal(await initializeDurableState(), true);
    db.prepare('UPDATE trips SET notes=? WHERE id=?').run('committed delta', 'two');
    await T.flushState(); assert.equal(T.status().revision, 41); assert.ok(store.has('delta:41'));
  });
  await check('Even a ready database cannot capture in test mode or without configuration', async () => {
    assert.equal(svc.durabilityStatus().ready, true); requests.length = 0;
    process.env.IS_TEST = 'true';
    assert.equal((await createDailySnapshot({ now })).saved, false);
    process.env.IS_TEST = 'false'; process.env.NODE_ENV = 'test';
    assert.equal((await createDailySnapshot({ now })).saved, false);
    process.env.NODE_ENV = 'development';
    const url = process.env.SUPABASE_URL; process.env.SUPABASE_URL = '';
    assert.equal((await createDailySnapshot({ now })).saved, false);
    assert.equal(initDailySnapshotScheduler(), null);
    process.env.SUPABASE_URL = url;
    assert.equal(requests.length, 0);
  });
  await check('VN date, full gz1 payload, checksum and revision match captureState', async () => {
    const before = canon(captureState());
    const main = structuredClone(store.get('main')), delta = structuredClone(store.get('delta:41'));
    const result = await createDailySnapshot({ now });
    assert.equal(result.id, 'daily:2026-11-28'); assert.equal(result.revision, 41);
    const row = store.get(result.id); assert.ok(row.payload.startsWith('gz1:'));
    assert.equal(canon(__snapshotCodec.decrypt(row.payload)), before);
    assert.equal(row.payload_hash, createHash('sha256').update(JSON.stringify(captureState())).digest('hex'));
    assert.match(row.write_id, /^[a-f0-9-]{36}$/);
    assert.deepEqual(store.get('main'), main); assert.deepEqual(store.get('delta:41'), delta);
  });
  await check('A second capture on the same VN date overwrites one daily row', async () => {
    const oldId = store.get('daily:2026-11-28').write_id;
    await createDailySnapshot({ now: new Date('2026-11-27T19:00:00Z') });
    assert.equal([...store.keys()].filter(id => id.startsWith('daily:')).length, 1);
    assert.notEqual(store.get('daily:2026-11-28').write_id, oldId);
    assert.equal((await listDailySnapshots())[0].sizeKB, Math.round(Buffer.byteLength(store.get('daily:2026-11-28').payload) / 1024));
  });
  await check('Metadata queries never select or return payloads', async () => {
    requests.length = 0; const list = await listDailySnapshots();
    assert.equal(requests[0].url.searchParams.get('select'), 'id,revision,updated_at');
    assert.ok(list.every(row => !('payload' in row) && !('payload_hash' in row)));
  });
  await check('32 calendar days become exactly 30, today included; main/deltas remain intact', async () => {
    const source = store.get('daily:2026-11-28');
    for (let i = 0; i < 32; i++) {
      const day = new Date(Date.UTC(2026, 10, 28 - i)).toISOString().slice(0, 10);
      store.set('daily:' + day, { ...source, id: 'daily:' + day });
    }
    const main = structuredClone(store.get('main')), delta = structuredClone(store.get('delta:41'));
    const result = await createDailySnapshot({ now });
    assert.equal(result.deleted, 2); const rows = await listDailySnapshots();
    assert.equal(rows.length, 30); assert.equal(rows.at(-1).date, '2026-10-30');
    assert.deepEqual(store.get('main'), main); assert.deepEqual(store.get('delta:41'), delta);
  });
  await check('Daily upload failure neither prunes retention nor changes main/delta/local state', async () => {
    failUpload = true; requests.length = 0; const before = canon(captureState());
    await assert.rejects(createDailySnapshot({ now })); failUpload = false;
    assert.equal(requests.filter(r => r.method === 'DELETE').length, 0); assert.equal(canon(captureState()), before);
    assert.equal(T.status().revision, 41);
  });
  await check('Pruning failure is reported separately from a successful backup', async () => {
    failPrune = true; const result = await createDailySnapshot({ now }); failPrune = false;
    assert.equal(result.saved, true); assert.ok(result.retentionError);
  });
  await check('Restart reads only main + delta; compaction preserves every daily row', async () => {
    const expected = canon(captureState()), daily = [...store.entries()].filter(([id]) => id.startsWith('daily:'));
    restoreState({ format: 1, tables: {}, allocations: {} }); requests.length = 0;
    assert.equal(await initializeDurableState(), true); assert.equal(canon(captureState()), expected);
    assert.ok(requests.every(r => !r.url.search.includes('daily')));
    assert.equal((await svc.forceCompaction()).compacted, true);
    assert.equal(store.get('main').revision, 41); assert.equal(store.has('delta:41'), false);
    assert.deepEqual([...store.entries()].filter(([id]) => id.startsWith('daily:')), daily);
  });
  await check('Broken delta chain keeps daily capture disabled until recovery succeeds', async () => {
    store.set('delta:43', { id: 'delta:43', revision: 43, payload: __snapshotCodec.encrypt({ format: 'delta1', tables: {} }) });
    assert.equal(await initializeDurableState(), false); requests.length = 0;
    assert.equal((await createDailySnapshot({ now })).saved, false); assert.equal(requests.length, 0);
    store.delete('delta:43'); assert.equal(await initializeDurableState(), true);
  });
  await check('Catch-up: older than 24h or absent triggers; newer/exactly 24h does not', async () => {
    for (const [age, expected] of [[25, 1], [23, 0], [24, 0]]) {
      const s = scheduler([{ updated_at: new Date(now.getTime() - age * 3600000).toISOString() }]);
      await s.catchUp(); assert.equal(s.captures, expected); s.task.stop();
    }
    const s = scheduler([]); await s.catchUp(); assert.equal(s.captures, 1); s.task.stop();
  });
  await check('Periodic wake-up: 25h triggers once; 2h does not; fresh metadata prevents another capture', async () => {
    const rows = [{ updated_at: new Date(now.getTime() - 25 * 3600000).toISOString() }];
    const s = scheduler(rows);
    await s.periodic(); assert.equal(s.captures, 1);
    rows[0].updated_at = now.toISOString();
    await s.periodic(); assert.equal(s.captures, 1);
    assert.ok(s.periodicUnref); s.task.stop();
    const fresh = scheduler([{ updated_at: new Date(now.getTime() - 2 * 3600000).toISOString() }]);
    await fresh.periodic(); assert.equal(fresh.captures, 0); fresh.task.stop();
  });
  await check('Cron and catch-up respect readiness and stop cancels the startup timer', async () => {
    const s = scheduler([]); await s.cron(); assert.equal(s.captures, 1);
    s.ready = false; await s.catchUp(); await s.cron(); assert.equal(s.captures, 1);
    s.task.stop(); s.ready = true; await s.catchUp(); await s.cron(); assert.equal(s.captures, 1);
    await s.periodic(); assert.equal(s.captures, 1);
    assert.ok(s.stopped && s.cancelled && s.periodicCancelled);
    process.env.DAILY_SNAPSHOT_CRON = 'invalid'; assert.equal(scheduler([]).task, null); delete process.env.DAILY_SNAPSHOT_CRON;
  });
  await check('Daily API requires DIRECTOR and returns metadata only', async () => {
    const app = express(); app.use('/api/v1/backup', backupRouter);
    api = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const url = `http://127.0.0.1:${api.address().port}/api/v1/backup/daily`;
    assert.equal((await realFetch(url)).status, 401);
    const headers = role => ({ Authorization: 'Bearer ' + jwt.sign({ userId: role, role }, process.env.JWT_SECRET) });
    assert.equal((await realFetch(url, { headers: headers('ACCOUNTANT') })).status, 403);
    const response = await realFetch(url, { headers: headers('DIRECTOR') }); assert.equal(response.status, 200);
    assert.match(response.headers.get('cache-control'), /no-store/);
    const body = await response.json(); assert.equal(body.data.backups.length, 30);
    assert.ok(!JSON.stringify(body).includes('payload')); assert.ok(!JSON.stringify(body).includes(process.env.ENCRYPTION_KEY));
  });
  await check('Capture waits for an active failed write to roll back before taking a snapshot', async () => {
    let entered, release; const started = new Promise(r => { entered = r; }), gate = new Promise(r => { release = r; });
    const app = express(); app.use('/api/v1', svc.durableWrites);
    app.post('/api/v1/change', async (_req, res) => { db.prepare("UPDATE trips SET notes='uncommitted' WHERE id='one'").run(); entered(); await gate; res.status(500).end(); });
    const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    try {
      const request = realFetch(`http://127.0.0.1:${server.address().port}/api/v1/change`, { method: 'POST' });
      await started; let done = false;
      const daily = createDailySnapshot({ now }).then(value => { done = true; return value; });
      await new Promise(r => setTimeout(r, 25)); assert.equal(done, false);
      release(); assert.equal((await request).status, 500); await daily;
      const stored = __snapshotCodec.decrypt(store.get('daily:2026-11-28').payload);
      assert.notEqual(stored.tables.trips.find(t => t.id === 'one').notes, 'uncommitted');
      assert.equal(T.status().revision, 41);
    } finally { release(); await new Promise(r => server.close(r)); }
  });
  await check('Read/export rejects invalid dates and checksum tampering', async () => {
    await assert.rejects(readDailySnapshot('2026-02-30')); await assert.rejects(exportDailySnapshot('../bad'));
    const row = store.get('daily:2026-11-28'), old = row.payload_hash; row.payload_hash = 'invalid';
    await assert.rejects(readDailySnapshot('2026-11-28'), /Checksum/); row.payload_hash = old;
  });
  await check('CLI exports a new valid SQLite + allocations without changing the running DB or remote rows', async () => {
    cloud = http.createServer(async (req, res) => {
      const r = handle(`http://127.0.0.1${req.url}`, { method: req.method });
      assert.equal(req.method, 'GET'); assert.equal(new URL(`http://localhost${req.url}`).searchParams.get('id'), 'eq.daily:2026-11-28');
      res.writeHead(r.status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(r.data));
    });
    await new Promise(r => cloud.listen(0, '127.0.0.1', r));
    process.env.SUPABASE_URL = `http://127.0.0.1:${cloud.address().port}`;
    const target = path.join(temp, 'exported.db'), before = canon(captureState()), remoteBefore = structuredClone([...store]);
    const cli = fileURLToPath(new URL('../scripts/exportDailySnapshot.js', import.meta.url));
    const loader = new URL('./helpers/mockSnapshotExcel.mjs', import.meta.url).href;
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--experimental-test-module-mocks', cli, '2026-11-28', target], {
        cwd: fileURLToPath(new URL('../../', import.meta.url)),
        env: { ...process.env, NODE_ENV: 'test', IS_TEST: 'true', NODE_OPTIONS: `--import=${loader}` },
      });
      let output = ''; child.stdout.on('data', c => { output += c; }); child.stderr.on('data', c => { output += c; });
      child.once('error', reject); child.once('close', code => resolve({ code, output }));
    });
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /Số cuốc: 2; cước gốc: 3000000; đã thu: 1000000; đối trừ: 0; còn phải thu: 2000000/);
    const file = new DatabaseSync(target, { readOnly: true });
    assert.equal(file.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(file.prepare('SELECT COUNT(*) n FROM trips').get().n, 2); file.close();
    assert.deepEqual(JSON.parse(fs.readFileSync(target + '.allocations.json')), captureState().allocations);
    assert.equal(canon(captureState()), before); assert.deepEqual([...store], remoteBefore);
    assert.equal(process.env.DB_PATH, path.join(temp, 'live.db'));
    await assert.rejects(exportDailySnapshot('2026-11-28', process.env.DB_PATH), /DB_PATH/);
    await assert.rejects(exportDailySnapshot('2026-11-28', process.env.DB_PATH + '-wal'), /DB_PATH/);
    await assert.rejects(exportDailySnapshot('2026-11-28', target), /đã tồn tại/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  });
  console.log(`PASS daily snapshots: ${passed} cases (real SQLite/crypto/queue/CLI; mocked Supabase and Excel adapter).`);
} finally {
  globalThis.fetch = realFetch;
  api?.closeAllConnections(); cloud?.closeAllConnections();
  if (api) await new Promise(r => api.close(r));
  if (cloud) await new Promise(r => cloud.close(r));
  db.close(); fs.rmSync(temp, { recursive: true, force: true });
}
