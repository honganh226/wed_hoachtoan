import { decodePathPart } from '../utils/apiPath.js';
/**
 * Đồng hồ băng thông gửi đi (29/11/2026).
 *
 * Render Free cho 5 GB băng thông gửi đi mỗi tháng; tháng 11/2026 vượt hạn mức nên dịch vụ bị ngừng.
 * Đếm byte phản hồi HTTP (sau nén) + byte gửi lên Supabase theo tháng (giờ Việt Nam).
 *
 * Lưu vào bảng bandwidth_usage theo đợt (tối đa 10 phút/lần) mà KHÔNG tự kích hoạt lần gửi
 * snapshot riêng: dòng này đi kèm lần ghi dữ liệu kế tiếp. Vì vậy khi máy chủ khởi động lại,
 * phần đếm chưa kịp đi kèm lần ghi nào có thể bị mất -> số trong web thường THẤP hơn số Render
 * tính (Render còn tính cả TLS/header). Luôn đối chiếu với Render -> Usage hằng tuần.
 */
import { db } from '../db/database.js';
import { getVietnamTodayIso } from '../utils/tripFinancials.js';

const PERSIST_INTERVAL_MS = 10 * 60 * 1000;
const GB = 1024 ** 3;

// base* = số đã lưu trong DB (đọc lại sau khi khôi phục); add* = số đếm thêm từ lúc khởi động/lần lưu trước.
const state = { month: null, baseHttp: 0, baseSupabase: 0, addHttp: 0, addSupabase: 0 };

const currentMonth = (now = new Date()) => getVietnamTodayIso(now).slice(0, 7);
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

export function bandwidthConfig() {
  return {
    limitGB: num(process.env.BANDWIDTH_MONTHLY_LIMIT_GB, 5),
    warnPct: num(process.env.BANDWIDTH_WARN_PCT, 60),
    saverPct: num(process.env.BANDWIDTH_SAVER_PCT, 80),
    criticalPct: num(process.env.BANDWIDTH_CRITICAL_PCT, 95),
  };
}

function rollMonth(now = new Date()) {
  const m = currentMonth(now);
  if (state.month !== m) {
    if (state.month) persistBandwidth();
    state.month = m;
    state.addHttp = 0;
    state.addSupabase = 0;
    loadBandwidthFromDb();
  }
}

/** Đọc số đã lưu trong DB làm mốc (gọi lại sau khi khôi phục từ Supabase). Không cộng dồn hai lần. */
export function loadBandwidthFromDb() {
  if (!state.month) state.month = currentMonth();
  try {
    const row = db.prepare('SELECT http_bytes, supabase_bytes FROM bandwidth_usage WHERE month = ?').get(state.month);
    state.baseHttp = Number(row?.http_bytes) || 0;
    state.baseSupabase = Number(row?.supabase_bytes) || 0;
  } catch (_) { /* bảng chưa có (trước initDatabase) */ }
}

export function persistBandwidth() {
  if (!state.month || (!state.addHttp && !state.addSupabase)) return false;
  try {
    const http = state.baseHttp + state.addHttp;
    const supa = state.baseSupabase + state.addSupabase;
    db.prepare(`INSERT INTO bandwidth_usage (month, http_bytes, supabase_bytes, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(month) DO UPDATE SET http_bytes = excluded.http_bytes, supabase_bytes = excluded.supabase_bytes, updated_at = excluded.updated_at`)
      .run(state.month, Math.round(http), Math.round(supa), new Date().toISOString());
    state.baseHttp = http; state.baseSupabase = supa; state.addHttp = 0; state.addSupabase = 0;
    return true;
  } catch (_) {
    return false;
  }
}

export function recordHttpBytes(bytes) {
  if (!(bytes > 0)) return;
  rollMonth();
  state.addHttp += bytes;
}

export function recordSupabaseBytes(bytes) {
  if (!(bytes > 0)) return;
  rollMonth();
  state.addSupabase += bytes;
}

export function bandwidthStatus(now = new Date()) {
  rollMonth(now);
  const cfg = bandwidthConfig();
  const httpBytes = state.baseHttp + state.addHttp;
  const supaBytes = state.baseSupabase + state.addSupabase;
  const used = httpBytes + supaBytes;
  const pct = (used / (cfg.limitGB * GB)) * 100;
  const mode = pct >= cfg.criticalPct ? 'critical' : pct >= cfg.saverPct ? 'saver' : pct >= cfg.warnPct ? 'warn' : 'normal';
  return {
    month: state.month,
    http_bytes: Math.round(httpBytes),
    supabase_bytes: Math.round(supaBytes),
    used_bytes: Math.round(used),
    used_mb: Math.round(used / 1024 / 1024 * 10) / 10,
    limit_gb: cfg.limitGB,
    percent: Math.round(pct * 10) / 10,
    mode,
    thresholds: { warn: cfg.warnPct, saver: cfg.saverPct, critical: cfg.criticalPct },
    note: 'Số đếm trong web thấp hơn số Render tính (Render tính cả TLS/header). Đối chiếu Render → Usage hằng tuần.',
  };
}

export const bandwidthMode = () => bandwidthStatus().mode;
export const isSaverMode = () => ['saver', 'critical'].includes(bandwidthMode());

/**
 * Middleware đặt TRƯỚC compression: đếm byte thực gửi trên socket (đã nén) cho mỗi phản hồi,
 * và gắn chế độ băng thông vào header để giao diện biết (không tốn thêm request).
 */
export function bandwidthMiddleware(req, res, next) {
  const socket = req.socket;
  const start = socket?.bytesWritten || 0;
  let counted = false;
  const count = () => {
    if (counted) return;
    counted = true;
    const sent = (socket?.bytesWritten || 0) - start;
    if (sent > 0) recordHttpBytes(sent);
  };
  res.once('finish', count);
  res.once('close', count);
  if (/^\/api\//i.test(decodePathPart(req.path))) res.setHeader('X-Bandwidth-Mode', bandwidthMode());
  next();
}

export function startBandwidthPersistence() {
  loadBandwidthFromDb();
  const timer = setInterval(persistBandwidth, PERSIST_INTERVAL_MS);
  timer.unref?.();
  return { stop() { clearInterval(timer); persistBandwidth(); } };
}

// Chỉ dùng cho test
export const __bandwidthTest = {
  reset() { Object.assign(state, { month: null, baseHttp: 0, baseSupabase: 0, addHttp: 0, addSupabase: 0 }); },
  state: () => ({ ...state }),
};
