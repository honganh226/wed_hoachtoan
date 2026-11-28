import { db } from '../db/database.js';

const BATCH_MS = 10 * 60 * 1000;
export const BANDWIDTH_SYNC_MIN_BYTES = 1024 * 1024;
const pending = new Map();
let lastPersist = Date.now();
let unsyncedBytes = 0;
const monthFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit' });
const monthOf = now => monthFormat.format(now);
const positive = (value, fallback) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback;

export function recordBandwidth(kind, bytes, now = new Date()) {
  if (!['http', 'supabase'].includes(kind) || !Number.isSafeInteger(bytes) || bytes <= 0) return;
  const month = monthOf(now);
  const row = pending.get(month) || { http: 0, supabase: 0 };
  row[kind] += bytes; pending.set(month, row);
}

export function bandwidthStatus(now = new Date()) {
  const month = monthOf(now);
  const saved = db.prepare('SELECT * FROM bandwidth_usage WHERE month=?').get(month);
  const extra = pending.get(month) || { http: 0, supabase: 0 };
  const httpBytes = Number(saved?.http_bytes || 0) + extra.http;
  const supabaseBytes = Number(saved?.supabase_bytes || 0) + extra.supabase;
  const limitBytes = positive(process.env.BANDWIDTH_MONTHLY_LIMIT_GB, 5) * 1e9;
  const configured = [process.env.BANDWIDTH_WARN_PERCENT, process.env.BANDWIDTH_SAVING_PERCENT, process.env.BANDWIDTH_CRITICAL_PERCENT]
    .map((v, i) => positive(v, [60, 80, 95][i]));
  const [warning, saving, critical] = configured[0] < configured[1] && configured[1] < configured[2] && configured[2] <= 100
    ? configured : [60, 80, 95];
  const percentage = (httpBytes + supabaseBytes) * 100 / limitBytes;
  return { month, httpBytes, supabaseBytes, totalBytes: httpBytes + supabaseBytes, limitBytes,
    percent: Math.round(percentage * 100) / 100, thresholds: { warning, saving, critical },
    level: percentage >= critical ? 'critical' : percentage >= saving ? 'saving' : percentage >= warning ? 'warning' : 'normal',
    savingMode: percentage >= saving, critical: percentage >= critical,
    updatedAt: saved?.updated_at || null, pendingBytes: extra.http + extra.supabase };
}

// The caller serializes this with durable writes: a failed business transaction must
// not roll back a usage batch after its pending counters have been cleared.
export function persistBandwidth(now = new Date()) {
  if (now.getTime() - lastPersist < BATCH_MS) return { persisted: false, unsyncedBytes };
  if (!pending.size) { lastPersist = now.getTime(); return { persisted: false, unsyncedBytes }; }
  let written = 0;
  db.transaction(() => {
    for (const [month, row] of pending) {
      db.prepare(`INSERT INTO bandwidth_usage(month,http_bytes,supabase_bytes,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(month) DO UPDATE SET http_bytes=http_bytes+excluded.http_bytes,
        supabase_bytes=supabase_bytes+excluded.supabase_bytes,updated_at=excluded.updated_at`)
        .run(month, row.http, row.supabase, now.toISOString());
      written += row.http + row.supabase;
    }
  })();
  pending.clear(); lastPersist = now.getTime(); unsyncedBytes += written;
  return { persisted: true, unsyncedBytes };
}
export function markBandwidthSynced() { unsyncedBytes = 0; }

export const readPersistedBandwidth = () => db.prepare('SELECT * FROM bandwidth_usage').all();
// A normal restart restores Supabase over SQLite. Keep newer local telemetry so a
// quiet period without business writes cannot reset the locally persisted meter.
// This is deliberately not part of restoreState/transaction rollback/export.
export function preserveLocalBandwidth(rows) {
  db.transaction(() => {
    for (const row of rows) {
      const cloud = db.prepare('SELECT * FROM bandwidth_usage WHERE month=?').get(row.month);
      const http = Math.max(row.http_bytes, cloud?.http_bytes || 0);
      const supabase = Math.max(row.supabase_bytes, cloud?.supabase_bytes || 0);
      const difference = http + supabase - Number(cloud?.http_bytes || 0) - Number(cloud?.supabase_bytes || 0);
      if (difference <= 0) continue;
      db.prepare(`INSERT INTO bandwidth_usage(month,http_bytes,supabase_bytes,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(month) DO UPDATE SET http_bytes=excluded.http_bytes,supabase_bytes=excluded.supabase_bytes,updated_at=excluded.updated_at`)
        .run(row.month, http, supabase, row.updated_at);
      unsyncedBytes += difference;
    }
  })();
}

export function initBandwidthPersistence({ runSerialized, ready, sync, schedule = setInterval, cancel = clearInterval, now = () => new Date() } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.IS_TEST === 'true') return null;
  let stopped = false, busy = false;
  const tick = async () => {
    if (stopped || busy || !ready()) return;
    busy = true;
    try {
      await runSerialized(async () => {
        if (stopped || !ready()) return;
        const result = persistBandwidth(now());
        // Significant batches only; a small counter update never creates its own delta.
        if (result.unsyncedBytes >= BANDWIDTH_SYNC_MIN_BYTES) await sync();
      });
    } catch { console.warn('[BANDWIDTH] Chưa lưu được bộ đếm; sẽ thử ở đợt sau.'); }
    finally { busy = false; }
  };
  const timer = schedule(tick, BATCH_MS); timer?.unref?.();
  return { stop() { stopped = true; cancel(timer); } };
}
