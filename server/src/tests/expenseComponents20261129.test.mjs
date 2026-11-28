import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { matchesExpenseTripSearch } from '../utils/expenseTripSearch.js';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'expense-components-'));
Object.assign(process.env, { NODE_ENV: 'test', IS_TEST: 'true',
  DB_PATH: path.join(temp, 'isolated.db'), GROUP_ALLOCATIONS_PATH: path.join(temp, 'groups.json'),
  EXCEL_PATH: path.join(temp, 'no-company-workbook.xlsx'), BACKUP_DIR: path.join(temp, 'backups'),
  JWT_SECRET: randomBytes(48).toString('hex'),
  SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_SECRET_KEY: '' });
new DatabaseSync(process.env.DB_PATH).close();
const { db } = await import('../db/database.js');
const { createTrip } = await import('../services/trip.service.js');
const { listEntity, saveEntity, history, undoChange, deleteEntity } = await import('../services/directorData.service.js');
const { invalidateExcelMonthCache } = await import('../services/excelMonthService.js');
const { lockPeriod } = await import('../services/periodLock.service.js');
const { default: jwt } = await import('jsonwebtoken');
const { default: app } = await import('../index.js');
const user = { id: 'expense-test-director', userId: 'expense-test-director', username: 'expense-test-director', role: 'DIRECTOR' };
const now = new Date().toISOString();
db.prepare(`INSERT INTO users(id,username,password_hash,full_name,role,is_active,created_at,updated_at)
  VALUES(?,?,?,?,?,1,?,?)`).run(user.id, user.username, randomBytes(32).toString('hex'), 'TEST DIRECTOR', user.role, now, now);
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api/v1`;
const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET);
async function request(method, route, body, auth = token) {
  const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json',
    ...(auth ? { Authorization: 'Bearer ' + auth } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
const row = id => listEntity('trips').find(trip => trip.id === id);
const mk = (extra = {}) => {
  const id = createTrip({ tripData: { trip_date: '2099-06-10', customer_name: 'TEST EXPENSE',
    base_revenue: 1000000, ...extra }, user }).id;
  // Synthetic fixture specifically models old/imported trips with a cost column
  // but no corresponding ledger row. Only this test's isolated DB is touched.
  db.prepare('DELETE FROM expenses WHERE trip_id=?').run(id);
  invalidateExcelMonthCache(); return id;
};
const add = (trip_id, amount, expense_type = 'TOLL_BOT', extra = {}) => request('POST', '/expenses', { trip_id, amount, expense_type, ...extra });
function rawExpense(tripId, amount, component = null) {
  const id = randomUUID();
  db.prepare(`INSERT INTO expenses(id,trip_id,expense_type,category,amount,expense_date,source_component,created_at,updated_at)
    VALUES(?,?,'TOLL_BOT','VARIABLE',?,'2099-06-10',?,?,?)`).run(id, tripId, amount, component, now, now);
  invalidateExcelMonthCache(); return id;
}
let passed = 0;
async function check(name, fn) { await fn(); passed++; console.log('PASS', name); }
try {
  await check('POST/PUT/DELETE BOT change toll, leave additional costs alone, reduce margin once', async () => {
    const id = mk(); const before = row(id);
    const made = await add(id, 150000); assert.equal(made.status, 201);
    assert.equal(made.body.data.expense.source_component, 'toll_fee');
    assert.equal(row(id).tien_duong, 150000);
    assert.equal(row(id).additional_expenses, before.additional_expenses);
    assert.equal(row(id).chenh_lech_sau_tru_17, before.chenh_lech_sau_tru_17 - 150000);
    const expense = made.body.data.expense.id;
    assert.equal((await request('PUT', '/expenses/' + expense, { amount: 200000 })).status, 200);
    assert.equal(row(id).tien_duong, 200000);
    assert.equal(row(id).chenh_lech_sau_tru_17, before.chenh_lech_sau_tru_17 - 200000);
    assert.equal((await request('DELETE', '/expenses/' + expense)).status, 200);
    assert.equal(row(id).tien_duong, 0);
    assert.equal(row(id).chenh_lech_sau_tru_17, before.chenh_lech_sau_tru_17);
  });
  await check('Unrepresented 100k toll survives adding/editing/deleting the new BOT; base is audited', async () => {
    const id = mk({ toll_fee: 100000 }); const before = row(id).chenh_lech_sau_tru_17;
    assert.equal(db.prepare('SELECT count(*) AS n FROM expenses WHERE trip_id=?').get(id).n, 0);
    const made = await add(id, 50000); assert.equal(made.status, 201);
    assert.equal(row(id).tien_duong, 150000);
    assert.equal(row(id).chenh_lech_sau_tru_17, before - 50000);
    const baseline = db.prepare('SELECT * FROM expenses WHERE trip_id=? AND id!=?').get(id, made.body.data.expense.id);
    assert.equal(baseline.amount, 100000);
    assert.ok(db.prepare("SELECT id FROM audit_logs WHERE table_name='expenses' AND record_id=?").get(baseline.id));
    await request('PUT', '/expenses/' + made.body.data.expense.id, { amount: 70000 });
    assert.equal(row(id).tien_duong, 170000);
    await request('DELETE', '/expenses/' + made.body.data.expense.id);
    assert.equal(row(id).tien_duong, 100000);
    assert.equal(row(id).chenh_lech_sau_tru_17, before);
  });
  await check('Partial representation preserves only the missing balance, never duplicates it', async () => {
    const id = mk({ toll_fee: 100000 }); rawExpense(id, 60000, 'toll_fee');
    assert.equal((await add(id, 20000)).status, 201);
    assert.equal(row(id).tien_duong, 120000);
    assert.equal(db.prepare('SELECT count(*) AS n FROM expenses WHERE trip_id=? AND amount=40000').get(id).n, 1);
    await add(id, 10000); assert.equal(row(id).tien_duong, 130000);
  });
  await check('Lift-on mapping also preserves unrepresented costs', async () => {
    const id = mk({ lift_on_fee: 80000 });
    assert.equal((await add(id, 20000, 'LIFT_ON')).status, 201);
    assert.equal(row(id).lift_on_fee, 100000);
  });
  await check('Unmapped REPAIR stays additional; old NULL rows stay NULL even on edit', async () => {
    const id = mk(); const before = row(id).chenh_lech_sau_tru_17;
    const made = await add(id, 30000, 'REPAIR'); assert.equal(made.status, 201);
    assert.equal(made.body.data.expense.source_component, null);
    assert.equal(row(id).additional_expenses, 30000); assert.equal(row(id).tien_duong, 0);
    assert.equal(row(id).chenh_lech_sau_tru_17, before - 30000);
    const legacy = rawExpense(id, 35000);
    assert.equal((await request('PUT', '/expenses/' + legacy, { amount: 50000 })).status, 200);
    assert.equal(db.prepare('SELECT source_component FROM expenses WHERE id=?').get(legacy).source_component, null);
    assert.equal(row(id).additional_expenses, 80000); assert.equal(row(id).tien_duong, 0);
  });
  await check('Changing a newly linked BOT into REPAIR restores base toll and moves only the new cost', async () => {
    const id = mk({ toll_fee: 100000 }); const made = await add(id, 50000);
    assert.equal((await request('PUT', '/expenses/' + made.body.data.expense.id, { expense_type: 'REPAIR' })).status, 200);
    assert.equal(row(id).tien_duong, 100000); assert.equal(row(id).additional_expenses, 50000);
  });
  await check('Batch shares component mapping, preserves base once and rolls back all rows on failure', async () => {
    const id = mk({ toll_fee: 100000 });
    const saved = await request('POST', '/expenses/trip/' + id + '/batch', { expenses: [
      { expense_type: 'TOLL_BOT', amount: 50000 }, { expense_type: 'TOLL_BOT', amount: 20000 },
    ] });
    assert.equal(saved.status, 200); assert.equal(row(id).tien_duong, 170000);
    const before = JSON.stringify(db.prepare('SELECT * FROM expenses WHERE trip_id=? ORDER BY id').all(id));
    const auditBefore = db.prepare('SELECT count(*) AS n FROM audit_logs').get().n;
    const failed = await request('POST', '/expenses/trip/' + id + '/batch', { expenses: [
      { expense_type: 'TOLL_BOT', amount: 1000 }, { expense_type: 'TOLL_BOT', amount: -1 },
    ] });
    assert.equal(failed.status, 400); assert.equal(row(id).tien_duong, 170000);
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM expenses WHERE trip_id=? ORDER BY id').all(id)), before);
    assert.equal(db.prepare('SELECT count(*) AS n FROM audit_logs').get().n, auditBefore);
  });
  await check('Failed creation rolls back a newly preserved base row too', async () => {
    const id = mk({ toll_fee: 100000 }); const invalid = await add(id, 50000, 'TOLL_BOT', { vehicle_id: 'nonexistent-vehicle' });
    assert.equal(invalid.status, 400); assert.equal(row(id).tien_duong, 100000);
    assert.equal(db.prepare('SELECT count(*) AS n FROM expenses WHERE trip_id=?').get(id).n, 0);
  });
  await check('Director path uses the same mapping and protects a preexisting trip component', () => {
    const id = mk({ toll_fee: 100000 });
    saveEntity('expenses', null, { trip_id: id, expense_type: 'TOLL_BOT', category: 'VARIABLE', amount: 50000, expense_date: '2099-06-10' }, null, user);
    assert.equal(row(id).tien_duong, 150000);
    let expense = listEntity('expenses').find(e => e.trip_id === id && e.amount === 50000);
    saveEntity('expenses', expense.id, { expense_type: 'LIFT_ON' }, expense._version, user, 'TEST CHANGE COMPONENT');
    assert.equal(row(id).tien_duong, 100000); assert.equal(row(id).lift_on_fee, 50000);
    const edit = history().find(h => h.record_id === expense.id && h.reason === 'TEST CHANGE COMPONENT');
    undoChange(edit.id, user);
    assert.equal(row(id).tien_duong, 150000); assert.equal(row(id).lift_on_fee, 0);
    const partial = mk({ toll_fee: 100000 }); const detail = rawExpense(partial, 60000, 'toll_fee');
    expense = listEntity('expenses').find(e => e.id === detail);
    deleteEntity('expenses', detail, user, 'TEST DELETE COMPONENT', expense._version);
    assert.equal(row(partial).tien_duong, 40000, 'Management deletion also preserves the unrepresented base.');
  });
  await check('Inconsistent represented cost is rejected with 409 instead of guessing or overwriting', async () => {
    const id = mk({ toll_fee: 10000 }); rawExpense(id, 20000, 'toll_fee');
    assert.equal((await add(id, 5000)).status, 409); assert.equal(row(id).tien_duong, 10000);
    assert.equal(db.prepare('SELECT count(*) AS n FROM expenses WHERE trip_id=?').get(id).n, 1);
  });
  await check('Locked month blocks create/update/delete/batch, including an expense date in another month', async () => {
    const id = mk({ trip_date: '2099-07-10', toll_fee: 100000 }); const made = await add(id, 50000);
    lockPeriod({ periodMonth: '2099-07', user });
    assert.equal((await add(id, 1000, 'TOLL_BOT', { expense_date: '2099-08-10' })).status, 423);
    assert.equal((await request('PUT', '/expenses/' + made.body.data.expense.id, { amount: 60000 })).status, 423);
    assert.equal((await request('DELETE', '/expenses/' + made.body.data.expense.id)).status, 423);
    assert.equal((await request('POST', '/expenses/trip/' + id + '/batch', { expenses: [{ expense_type: 'TOLL_BOT', amount: 1000 }] })).status, 423);
    assert.equal(row(id).tien_duong, 150000);
  });
  await check('Search finds trips outside the newest 50 by code, customer, container, plate and date', async () => {
    const old = mk({ trip_date: '2098-01-03', customer_name: 'ĐẶNG TEST OLD', vehicle_plate: 'TEST-OLD-PLATE', container_number: 'TEST-OLD-CONT' });
    for (let i = 0; i < 55; i++) mk({ customer_name: 'TEST NEW ' + i });
    const first = await request('GET', '/data/trips?limit=50');
    assert.ok(!first.body.data.some(t => t.id === old));
    const trip = db.prepare('SELECT trip_code FROM trips WHERE id=?').get(old);
    for (const search of [trip.trip_code, 'dang test old', 'test-old-cont', 'test-old-plate', '3/1/2098']) {
      const result = await request('GET', '/data/trips?limit=100&search=' + encodeURIComponent(search));
      assert.equal(result.status, 200); assert.ok(result.body.data.some(t => t.id === old), search);
    }
    assert.equal((await request('GET', '/data/trips?search=TEST', undefined, null)).status, 401);
    assert.ok(matchesExpenseTripSearch({ customer_name: 'ĐẶNG', trip_date: '2098-01-03' }, 'dang'));
  });
  await check('Search keeps AREA_MANAGER scope intact', async () => {
    const a = mk(), b = mk();
    db.prepare('UPDATE trips SET area_id=? WHERE id=?').run('TEST AREA A', a);
    db.prepare('UPDATE trips SET area_id=? WHERE id=?').run('TEST AREA B', b);
    db.prepare(`INSERT INTO users(id,username,password_hash,full_name,role,area_id,is_active,created_at,updated_at)
      VALUES('expense-area','expense-area',?,'TEST AREA','AREA_MANAGER','TEST AREA A',1,?,?)`).run(randomBytes(32).toString('hex'), now, now);
    const manager = jwt.sign({ userId: 'expense-area' }, process.env.JWT_SECRET);
    const result = await request('GET', '/data/trips?limit=100&search=TEST', undefined, manager);
    assert.equal(result.status, 200); assert.ok(result.body.data.some(t => t.id === a));
    assert.ok(!result.body.data.some(t => t.id === b));
  });
  if (process.env.EXPENSE_BROWSER_DEPS_DIR) {
    await check('Chromium expense modal finds/selects an old trip and submits BOT to that trip', async () => {
      const { createRequire } = await import('node:module');
      const deps = createRequire(path.join(process.env.EXPENSE_BROWSER_DEPS_DIR, 'package.json'));
      const { chromium } = deps('playwright-core');
      const provider = deps('@sparticuz/chromium').default;
      const browser = await chromium.launch({ headless: true, executablePath: await provider.executablePath(), args: provider.args });
      try {
        const context = await browser.newContext();
        await context.addInitScript(({ token, user }) => {
          localStorage.setItem('hoachtoan_auth_token', token);
          localStorage.setItem('hoachtoan_auth_user', JSON.stringify(user));
        }, { token, user });
        const page = await context.newPage();
        const errors = []; page.on('pageerror', error => errors.push(error.message));
        await page.goto(base.replace('/api/v1', '/') , { waitUntil: 'domcontentloaded' });
        await page.locator('[data-navigation="two-level"]').getByRole('button', { name: 'Chuyến xe', exact: true }).click();
        await page.getByRole('button', { name: 'Nhập chi phí', exact: true }).click();
        await page.getByLabel('Tìm cuốc: mã, khách, cont, biển số hoặc ngày').fill('dang test old');
        const old = db.prepare("SELECT id FROM trips WHERE customer_name='ĐẶNG TEST OLD'").get().id;
        await page.locator('#expense-trip-select option[value="' + old + '"]').waitFor({ state: 'attached' });
        await page.getByLabel('Chọn cuốc xe:').selectOption(old);
        const submit = page.getByRole('button', { name: 'Thêm Khoản Chi Phí', exact: true });
        await page.getByPlaceholder('VD: 300000').fill('150000');
        await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(b => b.textContent === 'Thêm Khoản Chi Phí')?.disabled);
        const saved = page.waitForResponse(response => response.url().endsWith('/api/v1/expenses') && response.request().method() === 'POST');
        await submit.click(); assert.equal((await saved).status(), 201);
        assert.equal(row(old).tien_duong, 150000);
        assert.deepEqual(errors, []);
      } finally { await browser.close(); }
    });
  }
  console.log(`PASS expense components: ${passed} cases; actual HTTP/auth/SQLite; Excel parser ${process.env.EXCEL_PARSER_ISOLATED ? 'explicitly isolated (not tested)' : 'installed'}.`);
} finally {
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  db.close(); fs.rmSync(temp, { recursive: true, force: true });
}
