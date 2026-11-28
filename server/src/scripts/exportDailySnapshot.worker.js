// Runs in a separate process whose DB_PATH was reserved by exportDailySnapshot.
// No initializeDurableState(), forceCompaction() or remote write is used here.
import fs from 'node:fs';
import path from 'node:path';

try {
  const work = process.env.HOACHTOAN_EXPORT_DIR;
  if (!work || !path.basename(work).startsWith('.daily-export-') ||
      fs.lstatSync(work).isSymbolicLink() || fs.lstatSync(process.env.DB_PATH).isSymbolicLink() ||
      fs.realpathSync(process.env.DB_PATH) !== path.join(fs.realpathSync(work), 'export.db') ||
      fs.statSync(process.env.DB_PATH).size !== 0) {
    throw Error('Worker chỉ được chạy qua script xuất vào file mới đã dành riêng.');
  }
  const { db } = await import('../db/database.js');
  const { readDailySnapshot, restoreState } = await import('../services/durableState.service.js');
  await import('../services/directorData.service.js'); // initialize optional snapshot tables on this isolated connection
  const { state, revision } = await readDailySnapshot(process.argv[2]);
  const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name));
  for (const [name, rows] of Object.entries(state.tables)) {
    if (!names.has(name) || !Array.isArray(rows) || !/^[a-zA-Z0-9_]+$/.test(name)) throw Error('Schema snapshot không được hỗ trợ.');
    const columns = new Set(db.prepare(`PRAGMA table_info(${name})`).all().map(c => c.name));
    if (rows.some(r => Object.keys(r).some(k => !columns.has(k)))) throw Error('Snapshot có cột chưa được hỗ trợ.');
  }
  restoreState(state);
  const overlays = new Map(db.prepare("SELECT record_id,value FROM director_records WHERE entity='trips'").all()
    .map(r => [r.record_id, JSON.parse(r.value)]));
  let trips = 0, baseFare = 0, received = 0, offset = 0, receivable = 0;
  const money = n => Number.isFinite(Number(n)) ? Math.round(Number(n)) : 0;
  for (const t of db.prepare('SELECT * FROM trips').all()) {
    const p = overlays.get(t.id) || {};
    if (p.is_cancelled || t.is_cancelled) continue;
    const base = money(p.cuoc_goc ?? p.cuoc_vao ?? (t.base_revenue || t.trip_revenue));
    const status = p.customer_payment_status ?? t.customer_payment_status;
    const paid = money(p.received_amount ?? (['DA_TT', 'TUOI'].includes(status) ? base : 0));
    const deducted = money(p.offset_amount ?? (status === 'DOI_TRU' ? base : 0));
    trips++; baseFare += base; received += paid; offset += deducted;
    receivable += Math.max(0, base - paid - deducted);
  }
  const check = db.prepare('PRAGMA quick_check').get();
  if (check.quick_check !== 'ok') throw Error('SQLite kiểm tra toàn vẹn thất bại.');
  fs.writeFileSync(process.env.GROUP_ALLOCATIONS_PATH, JSON.stringify(state.allocations || {}), { mode: 0o600 });
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.exec('PRAGMA journal_mode=DELETE');
  db.close();
  console.log('DAILY_EXPORT_RESULT ' + JSON.stringify({ date: process.argv[2], revision, trips, baseFare, received, offset, receivable }));
} catch {
  console.error('Không xuất được snapshot theo ngày. Chỉ chạy qua durable:export-day với file đích mới.');
  process.exitCode = 1;
}
