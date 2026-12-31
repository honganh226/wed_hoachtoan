import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, beforeEach, test } from 'node:test';

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'remove-test-history-'));
let db;
after(() => {
  db?.close();
  fs.rmSync(out, { recursive: true, force: true });
});

process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(out, 'isolated.db');
new DatabaseSync(process.env.DB_PATH).close();
({ db } = await import('../db/database.js'));
const { initDatabase, removeTestHistory } = await import('../db/init.js');

const reason = 'Kiểm thử cách lưu mới (delta), không đổi giá trị';
const date = '2026-11-28T12:00:00.000Z';

beforeEach(() => {
  db.exec(`
    DROP TABLE IF EXISTS director_history;
    CREATE TABLE director_history (
      id TEXT PRIMARY KEY, entity TEXT, record_id TEXT, before_value TEXT,
      after_value TEXT, actor TEXT, reason TEXT, created_at TEXT, is_undone INTEGER
    );
  `);
});

function insert(id, createdAt = date, message = reason, entity = 'trips') {
  db.prepare(`
    INSERT INTO director_history VALUES (?, ?, 'trip-1', '{"x": 1}', '{"x":1}', 'web', ?, ?, 0)
  `).run(id, entity, message, createdAt);
}

function history() {
  return db.prepare('SELECT * FROM director_history ORDER BY id').all();
}

test('Chỉ xóa dòng khớp đủ ba điều kiện, gọi lại xóa 0 dòng', () => {
  insert('1', '2026-11-28T00:00:00Z');
  insert('2', '2026-11-29T00:00:00Z');
  insert('3', date, reason + ' nữa');
  insert('4', date, reason, 'customers');
  const others = history().slice(1);
  assert.deepEqual(removeTestHistory(), { removed: 1 });
  assert.deepEqual(history(), others);
  assert.deepEqual(removeTestHistory(), { removed: 0 });
  assert.deepEqual(history(), others);
});

test('Hai dòng cùng khớp thì giữ nguyên toàn bộ lịch sử', t => {
  insert('1');
  insert('2', '2026-11-28T23:59:59.999Z');
  const before = history();
  const warn = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(removeTestHistory(), { removed: 0 });
  assert.deepEqual(history(), before);
  assert.equal(warn.mock.callCount(), 1);
});

test('Thiếu bảng director_history thì bỏ qua', () => {
  db.exec('DROP TABLE director_history');
  assert.deepEqual(removeTestHistory(), { removed: 0 });
});

test('Giữ nguyên số dòng và nội dung trips và audit_logs', () => {
  insert('1');
  db.exec(`
    INSERT INTO trips (id, trip_code, trip_date, customer_name, created_at, updated_at)
    VALUES ('trip-1', 'T1', '2026-11-28', 'Khách thử', '${date}', '${date}');
    INSERT INTO audit_logs (id, action, table_name, record_id, reason, created_at)
    VALUES ('log-1', 'UPDATE', 'trips', 'trip-1', '${reason}', '${date}');
  `);
  const trips = db.prepare('SELECT * FROM trips ORDER BY id');
  const logs = db.prepare('SELECT * FROM audit_logs ORDER BY id');
  const beforeTrips = trips.all();
  const beforeLogs = logs.all();
  assert.deepEqual(removeTestHistory(), { removed: 1 });
  assert.deepEqual(trips.all(), beforeTrips);
  assert.deepEqual(logs.all(), beforeLogs);
});

test('initDatabase tự xóa dòng kiểm thử sau khi khôi phục', () => {
  insert('1');
  initDatabase();
  assert.deepEqual(history(), []);
});
