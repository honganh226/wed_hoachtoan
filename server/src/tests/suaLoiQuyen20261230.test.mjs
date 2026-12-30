import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

const tmp = fs.mkdtempSync(path.resolve('sua-2099-test-'));
const http = globalThis.fetch;
let db, server, recovery;
try {
  Object.assign(process.env, {
    NODE_ENV: 'test', SERVE_TEST: 'false', RENDER_READ_ONLY: 'false', ONLINE_EDITING: 'false',
    DB_PATH: path.join(tmp, 'test.db'), BACKUP_DIR: path.join(tmp, 'backup'),
    OFFSITE_HISTORY_FILE: path.join(tmp, 'history.json'), UPLOADS_DIR: tmp,
    JWT_SECRET: randomUUID(), SUPABASE_URL: '', ENCRYPTION_KEY: 'ab'.repeat(32)
  });
  fs.writeFileSync(process.env.DB_PATH, ''); // Không sao chép DB vận hành.
  ({ db } = await import('../db/database.js'));
  const { default: app } = await import('../index.js');
  const { listEntity } = await import('../services/directorData.service.js');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const jan = '2099-01-31', feb = '2099-02-01', now = feb + 'T00:00:00Z';
  const manager = 'AREA_MANAGER', accountant = 'ACCOUNTANT', director = 'DIRECTOR';
  const tokens = {};
  for (const role of [manager, accountant, director, 'SECRETARY']) {
    run("INSERT INTO users(id,username,password_hash,full_name,role,area_id,created_at,updated_at) VALUES(?,?,'-',?,?,'A',?,?)",
      role, role, role, role, now, now);
    tokens[role] = 'Bearer ' + jwt.sign({ userId: role, role }, process.env.JWT_SECRET);
  }
  async function api(method, route, expected, body, role = accountant, key) {
    const headers = { Authorization: tokens[role], 'Content-Type': 'application/json' };
    if (key) headers['Idempotency-Key'] = key;
    const response = await http(base + '/api/v1' + route, { method, headers, body: JSON.stringify(body) });
    const text = await response.text();
    assert.equal(response.status, expected, method + ' ' + route + ' ' + text.slice(0, 300));
    return { ...JSON.parse(text), replay: response.headers.get('X-Idempotent-Replay') };
  }

  for (const area of ['A', 'B']) {
    run('INSERT INTO drivers(id,full_name,area_id,created_at,updated_at) VALUES(?,?,?,?,?)', 'Dr' + area, area, area, now, now);
  }
  function trip(id, area = 'A', date = feb, fare = 0, batch = null) {
    run(`INSERT INTO trips(id,trip_code,trip_date,driver_id,customer_name,area_id,trip_revenue,base_revenue,
      total_revenue,driver_salary,raw_data,created_at,updated_at) VALUES(?,?,?,'DrA',?,?,?,?,?,?,?,?,?)`,
      id, id, date, area, area, fare, fare, fare * 1.08, fare / 10, JSON.stringify({ batch_id: batch }), now, now);
  }
  function expense(id, tripId, date, amount, component = 'toll_fee') {
    run(`INSERT INTO expenses(id,trip_id,expense_type,expense_date,amount,source_component,created_at,updated_at)
      VALUES(?,?,'TOLL_BOT',?,?,?,?,?)`, id, tripId, date, amount, component, now, now);
  }
  function advance(id, tripId, date, amount, settled = 0, status = 'PENDING') {
    run(`INSERT INTO trip_advances(id,trip_id,driver_id,advance_date,advance_amount,settled_amount,status,created_at,updated_at)
      VALUES(?,?,'DrA',?,?,?,?,?,?)`, id, tripId, date, amount, settled, status, now, now);
  }
  trip('XaA', 'A', feb, 1000000);
  trip('XbB', 'B', feb, 2000000);
  expense('ExA', 'XaA', feb, 11000);
  expense('ExB', 'XbB', feb, 22000);
  advance('AdA', 'XaA', feb, 50000, 50000, 'SETTLED');
  advance('AdB', 'XbB', feb, 90000);

  await api('PUT', '/Trips/XbB', 403, { notes: 'ngoài khu' }, manager);
  await api('GET', '/Expenses/TrIp/%58bB/', 403, undefined, manager);
  await api('GET', '/KpI/Driver/%44rB/', 403, undefined, manager);
  await api('DELETE', '/ExPenses/%45xB/', 403, {}, manager);
  await api('GET', '/TrIpS/routes/', 403, undefined, 'SECRETARY');
  await api('GET', '/Expenses/AnALyTics/', 403, undefined, manager);
  await api('GET', '/TRIPS/RoUtes/', 200, undefined, manager);
  const patch = { notes: 'đúng khu', area_id: 'B' };
  await api('PUT', '/Trips/%58aA/', 200, patch, manager, 'quyen');
  assert.equal((await api('PUT', '/trips/XaA', 200, patch, manager, 'quyen')).replay, 'true');
  assert.equal(one("SELECT area_id FROM trips WHERE id='XaA'").area_id, 'A');
  assert.equal(one("SELECT notes FROM trips WHERE id='XbB'").notes, null);
  process.env.RENDER_READ_ONLY = 'true';
  await api('POST', '/ExceL/PrevIew/', 400, {});
  await api('PUT', '/TRIPS/XaA/', 403, {});
  process.env.RENDER_READ_ONLY = 'false';
  console.log('S1 OK');

  const payroll = async role => (await api('GET', '/payroll/summary?month=2099-02', 200, undefined, role)).data;
  const pay = await payroll(manager);
  assert.deepEqual(pay.drivers[0].trips.map(t => t.id), ['XaA']);
  assert.deepEqual(pay.drivers[0].advances.map(a => a.id), ['AdA']);
  assert.deepEqual([pay.summary.total_trip_salary, pay.summary.total_deductions, pay.summary.total_revenue_generated], [100000, 50000, 1000000]);
  assert.equal((await payroll(accountant)).summary.total_deductions, 140000);
  const kpi = (await api('GET', '/kpi/driver/DrA?month=2099-02', 200, undefined, manager)).data;
  assert.deepEqual(kpi.trips.map(t => t.id), ['XaA']);
  assert.deepEqual(kpi.expenses.map(e => e.id), ['ExA']);
  assert.deepEqual([kpi.summary.total_revenue, kpi.summary.total_expenses], [1000000, 11000]);
  const team = (await api('GET', '/kpi/progress?month=2099-02', 200, undefined, manager)).data.team_summary;
  assert.deepEqual([team.total_drivers, team.total_actual_revenue], [1, 1000000]);
  const all = (await api('GET', '/kpi/driver/DrA', 200, undefined, director)).data.summary;
  assert.deepEqual([all.total_revenue, all.total_expenses], [3000000, 33000]);
  console.log('S8 OK');

  advance('partial', 'XaA', feb, 100, 50);
  advance('zero', 'XaA', feb, 100, 0, 'SETTLED');
  for (const id of ['AdA', 'partial', 'zero']) {
    await api('DELETE', '/advances/' + id, 400, {});
    assert.ok(one('SELECT id FROM trip_advances WHERE id=?', id));
  }
  await api('DELETE', '/advances/AdB', 200, {});
  console.log('S9 OK');

  run("INSERT INTO period_locks(id,period_month,is_locked,locked_at) VALUES('lock','2099-01',1,?)", now);
  run("INSERT INTO import_batches(id,batch_name,created_at) VALUES('Lo','Lo',?)", now);
  trip('First', 'A', feb, 0, 'Lo');
  trip('Last', 'B', jan, 0, 'Lo');
  run("UPDATE trips SET updated_at='2099-02-02' WHERE id='First'");
  const rollback = (status, force = true) => api('POST', '/excel/batches/Lo/rollback', status, { force }, director);
  await rollback(423, false);
  await rollback(423);
  run("UPDATE trips SET trip_date=?, is_locked=1 WHERE id='Last'", feb);
  await rollback(423);
  run("UPDATE trips SET is_locked=0 WHERE id='Last'");
  expense('batchExpense', 'Last', jan, 1);
  await rollback(423);
  assert.equal(one("SELECT count(*) n FROM trips WHERE id IN ('First','Last')").n, 2);
  assert.equal(one("SELECT status FROM import_batches WHERE id='Lo'").status, 'ACTIVE');
  run("UPDATE expenses SET expense_date=? WHERE id='batchExpense'", feb);
  advance('batchAdvance', 'Last', jan, 1);
  await rollback(423);
  run("UPDATE trip_advances SET advance_date=? WHERE id='batchAdvance'", feb);
  await rollback(400, false);
  await rollback(200);
  assert.equal(one("SELECT count(*) n FROM trips WHERE id IN ('First','Last')").n, 0);
  console.log('S2 OK');

  expense('old', 'XaA', jan, 100000);
  run("UPDATE trips SET toll_fee=111000 WHERE id='XaA'");
  await api('PUT', '/trips/XaA', 423, { notes: 'không lưu', toll_fee: 0, parking_fee: 1 });
  assert.equal(one("SELECT notes FROM trips WHERE id='XaA'").notes, patch.notes);
  await api('PUT', '/expenses/old', 423, { expense_date: feb });
  await api('DELETE', '/expenses/old', 423, {});
  assert.equal(one("SELECT amount FROM expenses WHERE id='old'").amount, 100000);
  await api('PUT', '/trips/XaA', 200, { toll_fee: 111000 });
  expense('fuel', 'XaA', jan, 10, 'fuel_cost');
  await api('POST', '/business/fuel-prices', 423, { apply_date: feb, price_per_liter: 18000 });
  assert.equal(one('SELECT count(*) n FROM fuel_prices').n, 0);
  console.log('S3 OK');

  trip('Late', 'A', jan);
  const phoi = '/business/eir-advances';
  const payload = { trip_id: 'Late', advance_date: jan, advance_amount: 300000 };
  await api('POST', phoi, 423, payload);
  await api('POST', phoi, 423, { ...payload, advance_date: feb });
  await api('POST', '/trips', 423, { trip_date: feb, customer_name: 'test', eir_advances: [payload] });
  assert.equal(one('SELECT count(*) n FROM trips').n, 3);
  run("UPDATE period_locks SET is_locked=0");
  const item = (await api('POST', phoi, 201, payload)).data;
  const url = phoi + '/' + item.id;
  run("UPDATE period_locks SET is_locked=1");
  run("UPDATE trips SET is_locked=1 WHERE id='Late'");
  await api('POST', url + '/refund', 423, { refund_date: jan, refund_amount: 300000 });
  await api('PUT', url, 423, { advance_date: feb });
  await api('POST', url + '/correct-customer', 423, { customer_name: 'Mới', reason: 'thử' });
  const version = listEntity('eir_advances').find(a => a.id === item.id)._version;
  await api('DELETE', '/manage/eir_advances/' + item.id, 423, { version, reason: 'thử xóa' }, director);
  assert.equal(one('SELECT count(*) n FROM eir_refunds').n, 0);
  assert.equal(one('SELECT count(*) n FROM eir_advance_history').n, 1);
  assert.equal(one('SELECT refunded_amount FROM eir_advances').refunded_amount, 0);
  const late = (await api('POST', url + '/refunds', 200, { refund_date: feb })).data;
  assert.equal(late.refunded_amount, 300000);
  const cancel = '/business/eir-refunds/' + late.refunds[0].id + '/cancel';
  run("INSERT INTO period_locks(id,period_month,is_locked,locked_at) VALUES('feb','2099-02',1,?)", now);
  await api('POST', cancel, 423, { reason: 'thử hủy' });
  assert.equal(one("SELECT eir_paid_status FROM trips WHERE id='Late'").eir_paid_status, 'DA_TT');
  run("UPDATE period_locks SET is_locked=0 WHERE id='feb'");
  await api('POST', cancel, 200, { reason: 'thử hủy' });
  console.log('S6 OK');

  const { startDurableRecovery } = await import('../services/durableRecovery.service.js');
  const { durabilityStatus, __snapshotCodec } = await import('../services/durableState.service.js');
  const photo = '/trips/XaA/eir-photo', original = path.join(tmp, 'eir', 'old.jpg');
  fs.writeFileSync(original, 'original');
  run("UPDATE trips SET eir_photo_url='/uploads/eir/old.jpg' WHERE id='XaA'");
  process.env.SUPABASE_URL = 'https://fake.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy';
  const cloud = new Map();
  let failures = 0, checks = 0, posts = 0, mode = '', tick;
  globalThis.fetch = async (url, { method, body }) => {
    if (new URL(url).pathname.startsWith('/storage/v1/')) {
      return Response.json(method === 'GET' ? { public: false } : {});
    }
    const params = new URL(url).searchParams;
    const filter = params.get('id'), select = params.get('select');
    if (method === 'POST') {
      const row = JSON.parse(body);
      assert.ok(row.payload.startsWith('gz1:'));
      if (row.id !== 'main') {
        posts++;
        assert.equal(__snapshotCodec.decrypt(row.payload).format, 'delta1');
        if (mode === 'reject') return new Response('', { status: 503 });
        if (mode === 'conflict') return new Response('', { status: 409 });
      }
      assert.ok(!cloud.has(row.id));
      cloud.set(row.id, row);
      return Response.json([{ id: row.id }]);
    }
    assert.equal(method, 'GET');
    if (filter === 'like.delta:*') return Response.json([...cloud.values()].filter(row => row.revision > cloud.get('main').revision));
    if (select === 'revision' && failures-- > 0) throw Error('mất kết nối main');
    if (select === 'write_id') {
      checks++;
      if (mode === 'conflict') return Response.json([{ write_id: 'other' }]);
      if (mode === 'offline') throw Error('mất mạng');
    }
    const row = cloud.get(filter.slice(3));
    return Response.json(row ? [row] : []);
  };
  recovery = startDurableRecovery({ schedule(fn) { tick = fn; } });
  assert.equal(await recovery.first, true);
  async function recover() {
    assert.equal(durabilityStatus().ready, false);
    mode = '';
    failures = 0;
    tick();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(durabilityStatus().ready, true);
  }
  failures = 1;
  const write = () => api('PUT', '/trips/XaA', 200, { notes: 'mạng' }, accountant, 'key');
  await write();
  assert.equal((await write()).replay, 'true');
  assert.equal(posts, 1);
  failures = 10;
  await api('PUT', '/trips/XaA', 200, { notes: 'đối chiếu' });
  assert.equal(checks, 1);
  assert.equal(durabilityStatus().revision, 3);
  mode = 'offline';
  const pending = await api('PUT', '/trips/XaA', 503, { notes: 'chờ' }, accountant, 'wait');
  assert.doesNotMatch(pending.error, /chưa được lưu/);
  assert.equal(one("SELECT notes FROM trips WHERE id='XaA'").notes, 'chờ');
  await recover();
  assert.equal((await api('PUT', '/trips/XaA', 200, { notes: 'chờ' }, accountant, 'wait')).replay, 'true');
  mode = 'conflict';
  await api('PUT', '/trips/XaA', 503, { notes: 'đụng' });
  await api('PUT', '/trips/XaA', 503, { notes: 'bị chặn' });
  assert.equal(posts, 4);
  await recover();
  assert.equal(one("SELECT notes FROM trips WHERE id='XaA'").notes, 'chờ');
  console.log('S5 OK');

  mode = 'reject';
  await api('DELETE', photo, 503, {});
  assert.equal(fs.readFileSync(original, 'utf8'), 'original');
  assert.equal(one("SELECT eir_photo_url FROM trips WHERE id='XaA'").eir_photo_url, '/uploads/eir/old.jpg');
  const image = { photo_base64: Buffer.from([255, 216, 255, 217]).toString('base64') };
  mode = 'conflict';
  await api('POST', photo, 503, image);
  assert.equal(fs.readFileSync(original, 'utf8'), 'original');
  await recover();
  const saved = (await api('POST', photo, 200, image)).data.photoUrl;
  assert.equal(fs.existsSync(original), false);
  const current = path.join(tmp, 'eir', path.basename(saved));
  assert.ok(fs.existsSync(current));
  await api('DELETE', photo, 200, {});
  assert.equal(fs.existsSync(current), false);
  console.log('S7 OK');
} finally {
  recovery?.stop();
  globalThis.fetch = http;
  if (server) await new Promise(resolve => server.close(resolve));
  db?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
