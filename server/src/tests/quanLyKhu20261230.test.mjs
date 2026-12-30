import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';

const tmp = fs.mkdtempSync(path.resolve('khu-2099-test-'));
const http = globalThis.fetch;
let db, server;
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
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const now = '2099-02-01T00:00:00Z';
  const manager = 'AREA_MANAGER';
  for (const role of [manager, 'SECRETARY', 'DIRECTOR', 'ACCOUNTANT']) {
    run("INSERT INTO users(id,username,password_hash,full_name,role,area_id,created_at,updated_at) VALUES(?,?,'-',?,?,'A',?,?)",
      role, role, role, role, now, now);
  }
  async function get(route, status, role = manager) {
    const token = jwt.sign({ userId: role, role, areaId: 'B' }, process.env.JWT_SECRET);
    const res = await http(base + '/api/v1/business/' + route, { headers: { Authorization: 'Bearer ' + token } });
    const body = await res.json();
    assert.equal(res.status, status, role + ' ' + route + ' ' + JSON.stringify(body).slice(0, 200));
    return body.data;
  }

  run("INSERT INTO drivers(id,full_name,area_id,created_at,updated_at) VALUES('DrA','A','A',?,?)", now, now);
  for (const [id, area, fare] of [['XaA', 'A', 1000000], ['XbB', 'B', 2000000], ['X0', null, 3000000]]) {
    run(`INSERT INTO trips(id,trip_code,trip_date,driver_id,customer_name,area_id,trip_revenue,base_revenue,
      group_id,toll_fee,created_at,updated_at) VALUES(?,?,'2099-02-01','DrA',?,?,?,?,?,?,?,?)`,
      id, id, id, area, fare, fare, area ? 'AB' : null, area === 'B' ? 50000 : 0, now, now);
  }
  const { excelMonthService } = await import('../services/excelMonthService.js');
  excelMonthService.groupAllocations.set('AB', { mode: 'MANUAL', allocations: { XaA: 20000, XbB: 30000 } });
  for (const route of ['trips', 'trips?area_id=B']) {
    const { trips, total } = await get(route, 200);
    assert.equal(total, 1);
    assert.deepEqual(trips.map(t => t.id), ['XaA']);
    assert.equal(trips[0].cuoc_goc, 1000000);
    assert.equal(trips[0].direct_cost, 0);
    assert.equal(trips[0].group_id, undefined);
    assert.equal(trips[0].allocated_shared_cost, undefined);
  }
  assert.equal((await get('trips?customer=XbB', 200)).total, 0);
  for (const route of ['overview', 'debts', 'groups', 'financial-report']) await get(route, 403);
  for (const route of ['overview', 'groups', 'financial-report']) await get(route, 403, 'SECRETARY');
  for (const role of ['SECRETARY', 'DIRECTOR', 'ACCOUNTANT']) {
    const { trips, total } = await get('trips', 200, role);
    assert.equal(total, 3);
    assert.deepEqual(trips.map(t => t.id).sort(), ['X0', 'XaA', 'XbB']);
    assert.equal(trips.find(t => t.id === 'XaA').allocated_shared_cost, 20000);
  }
  run('UPDATE users SET area_id=NULL WHERE id=?', manager);
  await get('trips?area_id=A', 403);
  console.log('Quản lý khu OK');
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  db?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
