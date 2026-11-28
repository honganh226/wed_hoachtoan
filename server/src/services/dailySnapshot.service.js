import cron from 'node-cron';
import { createDailySnapshot, listDailySnapshots, durabilityStatus, dailySnapshotKeepDays } from './durableState.service.js';

export async function getDailySnapshotStatus() {
  const status = durabilityStatus();
  return { configured: status.configured, ready: status.ready, keepDays: dailySnapshotKeepDays(),
    cronExpression: process.env.DAILY_SNAPSHOT_CRON || '59 23 * * *', timezone: 'Asia/Ho_Chi_Minh',
    backups: await listDailySnapshots() };
}

// Startup recovery is deliberately delayed, and consults timestamps rather than the date
// alone: a snapshot from yesterday at 23:59 can still be less than 24 hours old.
export function initDailySnapshotScheduler({ getStatus = durabilityStatus, capture = createDailySnapshot,
  list = listDailySnapshots, schedule = (...args) => cron.schedule(...args),
  delay = setTimeout, cancel = clearTimeout, repeat = setInterval, cancelRepeat = clearInterval, now = () => new Date() } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.IS_TEST === 'true' || !getStatus().configured || !getStatus().ready) return null;
  const expression = process.env.DAILY_SNAPSHOT_CRON || '59 23 * * *';
  if (!cron.validate(expression)) {
    console.error('[DAILY SNAPSHOT] DAILY_SNAPSHOT_CRON không hợp lệ; lịch chưa được khởi động.');
    return null;
  }
  let stopped = false;
  const available = () => !stopped && getStatus().configured && getStatus().ready;
  const reportError = () => console.error('[DAILY SNAPSHOT] Chưa sao lưu được; kiểm tra kết nối và cấu hình Supabase.');
  const task = schedule(expression, async () => {
    if (!available()) return;
    try { await capture(); } catch { reportError(); }
  }, { timezone: 'Asia/Ho_Chi_Minh', noOverlap: true });
  let checking = false;
  const catchUp = async () => {
    if (!available() || checking) return;
    checking = true;
    try {
      const rows = await list();
      const latest = Math.max(...rows.map(r => Date.parse(r.updated_at)).filter(Number.isFinite), -Infinity);
      const time = now();
      if (available() && time.getTime() - latest > 24 * 60 * 60 * 1000) await capture();
    } catch { reportError(); }
    finally { checking = false; }
  };
  const timer = delay(catchUp, 120000);
  timer?.unref?.();
  const periodic = repeat(catchUp, 30 * 60 * 1000);
  periodic?.unref?.();
  console.log('[DAILY SNAPSHOT] Lịch sao lưu đã bật (Asia/Ho_Chi_Minh); kiểm tra bù sau 2 phút và mỗi 30 phút.');
  return { stop() { stopped = true; cancel(timer); cancelRepeat(periodic); task.stop(); task.destroy?.(); } };
}
