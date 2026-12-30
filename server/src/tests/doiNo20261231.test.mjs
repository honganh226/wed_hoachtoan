import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { tripAging, customerAging, summarizeAging } from '../../../client/src/utils/debtAging.js';

const today = '2026-12-31';
const terms = { credit_days: 0, promise_date: '2026-12-30', promise_note: 'Gọi lại' };
const trips = [30, 31, 60, 61, 90, 91, -1].map(days => ({
  trip_date: new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10), balance: 1
}));
trips.push({ trip_date: '', balance: 2 }, { trip_date: '2026-02-29', balance: 3 });
assert.deepEqual(trips.map(t => tripAging(t, terms, today).bucket),
  ['d0_30', 'd31_60', 'd31_60', 'd61_90', 'd61_90', 'd90', 'd0_30', 'unknown', 'unknown']);
assert.equal(tripAging(trips[6], terms, today).debtDays, 0);
for (const payment_terms of ['CN366', 'CN 30/60', 'CN 30  / 60', 'CN 30-60 NGÀY', 'CN 30 NGÀY/60 NGÀY', 'CN 300000']) {
  assert.equal(tripAging({ ...trips[0], payment_terms }, terms, today).creditDays, 0);
}
for (const payment_terms of ['CN30', '30 ngày', 'CÔNG NỢ 30 NGÀY', 'cn 30 ngày'.normalize('NFD'), 'CN 30 NGÀY - hẹn sau']) {
  const row = tripAging({ ...trips[0], payment_terms }, terms, today);
  assert.equal(row.dueDate, '2027-01-30');
  assert.equal(row.overdueDays, 0);
  const byTrip = tripAging({ ...trips[0], payment_terms }, { ...terms, credit_from: 'TRIP_DATE' }, today);
  assert.equal(byTrip.dueDate, today);
  assert.equal(byTrip.overdueDays, 0);
}
assert.equal(tripAging({ trip_date: '2026-11-05', balance: 1 }, { credit_days: 30, credit_from: 'MONTH_END' }, today).dueDate, '2026-12-30');
assert.equal(tripAging({ trip_date: '2026-11-05', balance: 1 }, { credit_days: 30, credit_from: 'TRIP_DATE' }, today).dueDate, '2026-12-05');
assert.equal(tripAging({ trip_date: '2028-02-15', balance: 1 }, { credit_days: 0, credit_from: 'MONTH_END' }, today).dueDate, '2028-02-29');
assert.deepEqual(
  tripAging({ trip_date: '2026-11-05', balance: 100, payment_terms: 'CN 30 NGÀY', due_date: '2026-12-10' }, { credit_days: 15, credit_from: 'MONTH_END' }, today),
  { balance: 100, debtDays: 56, bucket: 'd31_60', creditDays: null, creditSource: 'TRIP_DUE', dueDate: '2026-12-10', overdueDays: 21 }
);
assert.deepEqual(
  tripAging({ trip_date: '', balance: 100, due_date: '2026-12-20' }, { credit_days: 15, credit_from: 'MONTH_END' }, today),
  { balance: 100, debtDays: null, bucket: 'unknown', creditDays: null, creditSource: 'TRIP_DUE', dueDate: '2026-12-20', overdueDays: 11 }
);
assert.equal(customerAging({ trips: [{ trip_date: '', balance: 100, due_date: '2026-12-20' }], terms }, today).noTermAmount, 0);
const paid = { balance: 0, trip_date: '2026-12-01', paid_date: '2026-12-10' };
trips.push(paid, { ...paid, paid_date: '2026-11-01' }, { ...paid, offset_amount: 1 }, { ...paid, paid_date: null });
const aging = customerAging({ trips, terms }, today);
assert.deepEqual(aging.buckets, { d0_30: 2, d31_60: 2, d61_90: 2, d90: 1, unknown: 5 });
assert.equal(aging.noTermAmount, 5);
assert.equal(aging.paidSamples, 2);
assert.equal(aging.avgPayDays, 5);
assert.equal(aging.promise.state, 'MISSED');
assert.equal(customerAging({ trips: [paid], terms }, today).promise, null);
const summary = summarizeAging([{ trips, terms }, { trips: [paid], terms }], today);
assert.equal(summary.promiseMissed, 1);
assert.deepEqual(summary.buckets.d31_60, { amount: 2, customers: 1 });

const tmp = fs.mkdtempSync(path.resolve('doi-no-test-'));
let db, server;
try {
  Object.assign(process.env, {
    NODE_ENV: 'test', SERVE_TEST: 'false', RENDER_READ_ONLY: 'false', ONLINE_EDITING: 'false',
    DB_PATH: path.join(tmp, 'test.db'), BACKUP_DIR: path.join(tmp, 'backup'), UPLOADS_DIR: tmp,
    OFFSITE_HISTORY_FILE: path.join(tmp, 'history.json'), SUPABASE_URL: '',
    JWT_SECRET: randomUUID(), ENCRYPTION_KEY: 'ab'.repeat(32)
  });
  fs.writeFileSync(process.env.DB_PATH, '');
  ({ db } = await import('../db/database.js'));
  const { default: app } = await import('../index.js');
  const { createTrip, batchPayTrips, updateTrip } = await import('../services/trip.service.js');
  const { listEntity, saveEntity, history, undoChange } = await import('../services/directorData.service.js');
  const { excelMonthService } = await import('../services/excelMonthService.js');
  const { captureState, restoreState } = await import('../services/durableState.service.js');
  const user = { username: 'DIRECTOR', role: 'DIRECTOR', userId: 'DIRECTOR' };
  const tokens = {};
  for (const role of ['DIRECTOR', 'ACCOUNTANT', 'SECRETARY', 'AREA_MANAGER']) {
    db.prepare(`INSERT INTO users(id,username,password_hash,full_name,role,area_id,created_at,updated_at)
      VALUES(?,?,'-',?,?,'A',?,?)`).run(role, role, role, role, today, today);
    tokens[role] = 'Bearer ' + jwt.sign({ userId: role, role }, process.env.JWT_SECRET);
  }
  const customer_name = 'Cảng Việt';
  const id = createTrip({ user, tripData: {
    trip_date: '2026-11-01', customer_name, base_revenue: 5000000, payment_terms: 'CN 30 NGÀY'
  } }).id;
  const row = () => listEntity('trips').find(r => r.id === id);
  const edit = (values, historyMode) => saveEntity('trips', id, values, row()._version, user, 'Test', { historyMode });
  const batch = paymentDate => batchPayTrips({ tripIds: [id], paymentDate, user });
  const debts = () => excelMonthService.getDebtsData();
  const account = data => data.receivables.customers.find(c => c.customer_name === customer_name);
  const date = '2025-12-01';
  assert.equal(row().customer_paid_date, null);
  assert.throws(() => batch('2025-02-29'), /không hợp lệ/);
  assert.throws(() => batch('9999-01-01'), /không được ở tương lai/);
  assert.throws(() => edit({ customer_paid_date: '9999-01-01' }), /Ngày khách trả tiền không được ở tương lai/);
  batch(date);
  assert.equal(account(debts()).trips[0].paid_date, date);
  undoChange(history()[0].id, user);
  assert.equal(row().customer_paid_date, null);
  assert.equal(row().received_amount, 0);
  edit({ customer_due_date: '2027-01-15' });
  batch(date);
  assert.equal(row().customer_due_date, '2027-01-15');
  undoChange(history()[0].id, user);
  assert.equal(row().customer_due_date, '2027-01-15');
  assert.equal(row().received_amount, 0);
  edit({ customer_due_date: null });
  edit({ customer_payment_status: 'DA_TT' });
  assert.equal(row().customer_paid_date, null);
  edit({ customer_paid_date: date });
  edit({ notes_r: 'Sửa 1' });
  assert.equal(row().customer_paid_date, date);
  updateTrip({ tripId: id, updateData: { notes: 'Sửa 2' }, user });
  assert.equal(row().customer_paid_date, date);
  edit({ customer_payment_status: 'CHUA_TT' }, 'legacy');
  assert.equal(row().customer_paid_date, null);
  undoChange(history()[0].id, user);
  assert.equal(row().customer_paid_date, date);
  updateTrip({ tripId: id, updateData: { customer_payment_status: 'CHUA_TT' }, user });
  assert.equal(row().customer_paid_date, null);
  edit({ received_amount: 2000000, customer_paid_date: date });
  const before = debts();
  assert.deepEqual(account(before).terms, { credit_days: null, credit_from: 'MONTH_END', promise_date: null, promise_note: '', _version: null });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/business/';
  async function put(status, fields = {}, role = 'ACCOUNTANT') {
    const response = await fetch(url + 'customer-terms', {
      method: 'PUT',
      headers: { Authorization: tokens[role], 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ ...terms, customer_name: ' cảng   VIỆT '.normalize('NFD'), version: null, ...fields })
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(result.success, status === 200);
    return result.data;
  }
  await put(403, {}, 'SECRETARY');
  await put(403, {}, 'AREA_MANAGER');
  await put(404, { customer_name: 'Cảng Việt A' });
  for (const credit_days of [1.5, -1, 366, '30']) await put(400, { credit_days });
  for (const credit_from of ['WEEK_END', null, '']) await put(400, { credit_from });
  await put(400, { promise_date: '2026-02-29' });
  await put(400, { promise_note: 'â'.repeat(201) });
  const saved = await put(200, { promise_note: '  Gọi lại  ' });
  assert.equal(saved.promise_note, 'Gọi lại');
  assert.equal(saved.credit_from, 'MONTH_END');
  assert.ok(saved._version);
  await put(409);
  const updated = await put(200, { version: saved._version, credit_days: 15 }, 'DIRECTOR');
  const after = debts();
  const customer = account(after);
  assert.deepEqual({ customer_name, ...customer.terms }, updated);
  const oldFields = data => JSON.stringify(data, (k, v) => ['terms', 'paid_date', 'due_date'].includes(k) ? undefined : v);
  assert.equal(oldFields(after), oldFields(before));
  const current = customerAging(customer, today);
  assert.equal(current.total, customer.balance_due);
  assert.equal(Object.values(current.buckets).reduce((a, b) => a + b), customer.balance_due);
  assert.equal(current.paidSamples, 0);
  assert.deepEqual(tripAging(customer.trips[0], customer.terms, today), {
    balance: 3000000, debtDays: 60, bucket: 'd31_60', dueDate: '2026-12-30',
    creditDays: 30, creditSource: 'TRIP', overdueDays: 1
  });
  // Bản ghi terms cũ thiếu credit_from vẫn đọc ra MONTH_END
  const termRow = db.prepare("SELECT record_id, value FROM director_records WHERE entity='customer_terms'").get();
  const legacyTerms = JSON.parse(termRow.value);
  delete legacyTerms.credit_from;
  db.prepare("UPDATE director_records SET value=? WHERE entity='customer_terms' AND record_id=?").run(JSON.stringify(legacyTerms), termRow.record_id);
  assert.equal(account(debts()).terms.credit_from, 'MONTH_END');
  db.prepare("UPDATE director_records SET value=? WHERE entity='customer_terms' AND record_id=?").run(termRow.value, termRow.record_id);

  async function putDue(status, body = {}, role = 'ACCOUNTANT') {
    const response = await fetch(url + 'trip-due-date', {
      method: 'PUT',
      headers: { Authorization: tokens[role], 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    assert.equal(result.success, status === 200);
    return result.data;
  }
  await putDue(403, { trip_id: id, due_date: '2027-01-15', old_due_date: null }, 'SECRETARY');
  await putDue(400, { trip_id: id, due_date: '2026-02-29', old_due_date: null });
  await putDue(404, { trip_id: 'khong-ton-tai', due_date: '2027-01-15', old_due_date: null });
  const dueSaved = await putDue(200, { trip_id: id, due_date: '2027-01-15', old_due_date: null });
  assert.deepEqual(dueSaved, { trip_id: id, due_date: '2027-01-15' });
  assert.equal(account(debts()).trips[0].due_date, '2027-01-15');
  await putDue(409, { trip_id: id, due_date: '2027-01-20', old_due_date: null });
  await putDue(200, { trip_id: id, due_date: null, old_due_date: '2027-01-15' }, 'DIRECTOR');
  assert.equal(account(debts()).trips[0].due_date, null);

  db.prepare("UPDATE trips SET area_id='A' WHERE id=?").run(id);
  for (const role of ['AREA_MANAGER', 'SECRETARY']) {
    const response = await fetch(url + 'trips', { headers: { Authorization: tokens[role] } });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.ok(result.data.trips.length > 0);
    assert.equal('customer_paid_date' in result.data.trips[0], false);
    assert.equal('customer_due_date' in result.data.trips[0], false);
  }
  assert.equal('customer_paid_date' in row(), true);
  assert.equal('customer_due_date' in row(), true);
  const snapshot = captureState();
  db.prepare("DELETE FROM director_records WHERE entity='customer_terms'").run();
  assert.equal(account(debts()).terms._version, null);
  restoreState(snapshot);
  assert.deepEqual(account(debts()).terms, customer.terms);
  console.log('OK công nợ, hạn trả, lịch sử và snapshot');
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  db?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
