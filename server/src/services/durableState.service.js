import { apiPath } from '../utils/apiPath.js';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { db } from '../db/database.js';
import { initDatabase } from '../db/init.js';
import { excelMonthService, invalidateExcelMonthCache } from './excelMonthService.js';
import { authenticateToken } from '../middlewares/auth.middleware.js';
import { broadcastPLUpdate } from './plEngine.service.js';
import { durableWriteContext } from './durableWriteContext.js';
import { getVietnamTodayIso, isValidCalendarDate } from '../utils/tripFinancials.js';
import { recordSupabaseBytes, isSaverMode } from './bandwidthMeter.service.js';

let revision = null;
let ready = false;
let queue = Promise.resolve();
let initializationInFlight = null;
let pendingDelta = null;

const getSupabaseKey = () => (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
const configured = () => Boolean(process.env.SUPABASE_URL && getSupabaseKey());

export { getSupabaseKey, key as getEncryptionKey };

function sanitizeError(msg) {
  let s = String(msg || '');
  const key = getSupabaseKey();
  if (key) s = s.replaceAll(key, '[REDACTED]');
  const enc = (process.env.ENCRYPTION_KEY || '').trim();
  if (enc) s = s.replaceAll(enc, '[REDACTED]');
  return s;
}

function key() {
  const value = (process.env.ENCRYPTION_KEY || '').trim();
  if (!/^[a-f0-9]{64}$/i.test(value)) {
    throw Error('Cần ENCRYPTION_KEY gồm 64 ký tự hex');
  }
  return Buffer.from(value, 'hex');
}

// Snapshot nén (26/11/2026): "gz1:" + base64(iv | tag | AES-256-GCM(gzip(JSON))).
// Bản cũ không có tiền tố (AES-256-GCM(JSON)) vẫn đọc được. Sau khi đã ghi bản nén,
// không quay về code trước commit này vì code cũ không đọc được tiền tố gz1.
const COMPRESSED_PREFIX = 'gz1:';
const REMOTE_TIMEOUT_MS = 300000;

function encrypt(data) {
  return encryptJson(JSON.stringify(data));
}

// Nhận chuỗi JSON đã có sẵn để không phải stringify snapshot lần thứ hai.
function encryptJson(json) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const packed = gzipSync(json, { level: 6 });
  const body = Buffer.concat([cipher.update(packed), cipher.final()]);
  return COMPRESSED_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

function decrypt(value) {
  const text = String(value || '');
  const compressed = text.startsWith(COMPRESSED_PREFIX);
  const bytes = Buffer.from(compressed ? text.slice(COMPRESSED_PREFIX.length) : text, 'base64');
  if (bytes.length < 28) throw Error('Dữ liệu snapshot không hợp lệ (độ dài quá ngắn)');
  const cipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(12, 28));
  const plain = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]);
  return JSON.parse((compressed ? gunzipSync(plain) : plain).toString('utf8'));
}

export const __snapshotCodec = { encrypt: (d) => encrypt(d), decrypt: (v) => decrypt(v) };

export function captureState() {
  const tables = {};
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) {
    if (!/^[a-zA-Z0-9_]+$/.test(name)) throw Error('Tên bảng không hợp lệ');
    if (name === 'import_previews') continue;
    tables[name] = db.prepare(`SELECT * FROM ${name}`).all();
  }
  return { format: 1, tables, allocations: Object.fromEntries(excelMonthService.groupAllocations) };
}

export function restoreState(state) {
  if (state?.format !== 1 || !state?.tables) throw Error('Định dạng snapshot không hỗ trợ');
  initDatabase();
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name);
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.transaction(() => {
      for (const name of names) {
        if (name === 'import_previews') continue;
        db.prepare(`DELETE FROM ${name}`).run();
      }
      for (const name of names) {
        const columns = new Set(db.prepare(`PRAGMA table_info(${name})`).all().map(c => c.name));
        for (const row of state.tables[name] || []) {
          const keys = Object.keys(row).filter(k => columns.has(k));
          if (keys.length) {
            if (name === 'import_previews') {
              db.prepare(`INSERT OR REPLACE INTO ${name}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`).run(...keys.map(k => row[k]));
            } else {
              db.prepare(`INSERT INTO ${name}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`).run(...keys.map(k => row[k]));
            }
          }
        }
      }
    })();
    initDatabase();
  } finally {
    db.exec('PRAGMA foreign_keys=ON');
  }
  excelMonthService.groupAllocations = new Map(Object.entries(state.allocations || {}));
  excelMonthService.cachedData = null;
  invalidateExcelMonthCache();
}

async function remote(method, suffix = '', body, extraHeaders = {}) {
  const keyStr = getSupabaseKey();
  const url = process.env.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/hoachtoan_state' + suffix;
  const headers = {
    apikey: keyStr,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
    ...extraHeaders
  };
  // Chỉ gửi Authorization Bearer nếu key là JWT (bắt đầu bằng ey).
  // Với Secret key mới của Supabase (sb_secret_...), gửi apikey header để PostgREST xác thực service_role.
  if (keyStr.startsWith('ey')) {
    headers.Authorization = 'Bearer ' + keyStr;
  }
  const bodyText = body ? JSON.stringify(body) : undefined;
  if (bodyText) recordSupabaseBytes(Buffer.byteLength(bodyText) + 512); // + ước lượng header/TLS
  const response = await fetch(url, {
    method,
    headers,
    body: bodyText,
    signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS)
  });
  if (!response.ok) {
    const error = Error(`Không thể lưu database bền vững (HTTP ${response.status})`);
    error.status = response.status;
    throw error;
  }
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}

// =============================================================================
// GHI TĂNG DẦN (28/11/2026) — giảm băng thông Render.
// Dòng `main` giữ bản đầy đủ (gốc) ở revision B. Mỗi lần ghi chỉ gửi phần thay đổi
// thành một dòng `delta:<revision>` (khóa chính id bảo đảm mỗi revision chỉ một phiên
// ghi được, nên vẫn phát hiện 2 nơi cùng ghi). Khôi phục = bản gốc + các delta > B
// theo thứ tự, phải liên tục. Đủ số lượng/dung lượng thì gộp lại (compaction): ghi
// bản đầy đủ vào `main` rồi xóa các delta cũ.
// KHÔNG rollback code về trước commit này khi còn dòng delta: code cũ chỉ đọc `main`.
// Muốn quay lại an toàn: đặt DURABLE_DELTA_MAX_COUNT=0 (gộp sau mỗi lần ghi) trước.
// =============================================================================
const DELTA_PREFIX = 'delta:';
const deltaMaxCount = () => {
  const n = Number(process.env.DURABLE_DELTA_MAX_COUNT ?? 200);
  const base = Number.isFinite(n) && n >= 0 ? n : 200;
  // Chế độ tiết kiệm băng thông (>= 80% hạn mức tháng): gộp thưa gấp đôi
  return base > 0 && isSaverMode() ? base * 2 : base;
};
const deltaMaxBytes = () => {
  const n = Number(process.env.DURABLE_DELTA_MAX_KB ?? 3072);
  return (Number.isFinite(n) && n > 0 ? n : 3072) * 1024;
};

let baseRevision = null;
let deltaCount = 0;
let deltaBytes = 0;
let rowIndex = null;
let compactionPending = false;
let lastCompactionError = null;

const shortHash = (text) => createHash('sha1').update(text).digest('base64');

function primaryKey(name) {
  return db.prepare(`PRAGMA table_info(${name})`).all()
    .filter(c => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map(c => c.name);
}

const rowKey = (pk, row) => JSON.stringify(pk.map(k => row[k] ?? null));

// Chỉ mục băm từng dòng của trạng thái đã lưu lên Supabase.
export function buildRowIndex(state) {
  const tables = new Map();
  for (const [name, rows] of Object.entries(state.tables || {})) {
    const pk = primaryKey(name);
    const entry = { pk: pk.join(','), rows: new Map(), all: null };
    if (pk.length) {
      for (const row of rows) entry.rows.set(rowKey(pk, row), shortHash(JSON.stringify(row)));
    } else {
      entry.all = shortHash(JSON.stringify(rows));
    }
    tables.set(name, entry);
  }
  return { tables, allocations: shortHash(JSON.stringify(state.allocations || {})) };
}

// So trạng thái mới với chỉ mục cũ, trả về phần thay đổi.
export function diffState(previous, state) {
  const index = buildRowIndex(state);
  const delta = { format: 'delta1', tables: {} };
  let changes = 0;
  for (const [name, rows] of Object.entries(state.tables || {})) {
    const cur = index.tables.get(name);
    const old = previous.tables.get(name);
    if (!cur.pk || !old || old.pk !== cur.pk) {
      const oldAll = old && !old.pk ? old.all : null;
      if (!old || oldAll !== cur.all || old.pk !== cur.pk) {
        delta.tables[name] = { replace: rows };
        changes += 1;
      }
      continue;
    }
    const pk = cur.pk.split(',');
    const upsert = [];
    for (const row of rows) {
      const k = rowKey(pk, row);
      if (old.rows.get(k) !== cur.rows.get(k)) upsert.push(row);
    }
    const remove = [];
    for (const k of old.rows.keys()) if (!cur.rows.has(k)) remove.push(JSON.parse(k));
    if (upsert.length || remove.length) {
      delta.tables[name] = { pk, ...(upsert.length ? { upsert } : {}), ...(remove.length ? { delete: remove } : {}) };
      changes += upsert.length + remove.length;
    }
  }
  for (const name of previous.tables.keys()) {
    if (!index.tables.has(name)) { delta.tables[name] = { replace: [] }; changes += 1; }
  }
  if (index.allocations !== previous.allocations) {
    delta.allocations = state.allocations || {};
    changes += 1;
  }
  return { delta, index, changes };
}

// Áp một delta lên DB hiện tại. Sửa dòng có sẵn bằng UPDATE để giữ thứ tự dòng.
export function applyDelta(delta) {
  if (delta?.format !== 'delta1' || !delta.tables) throw Error('Định dạng delta không hỗ trợ');
  const existing = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name));
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.transaction(() => {
      for (const [name, change] of Object.entries(delta.tables)) {
        if (!/^[a-zA-Z0-9_]+$/.test(name)) throw Error('Tên bảng không hợp lệ');
        if (!existing.has(name) || name === 'import_previews') continue;
        const columns = new Set(db.prepare(`PRAGMA table_info(${name})`).all().map(c => c.name));
        const insert = (row) => {
          const keys = Object.keys(row).filter(k => columns.has(k));
          if (keys.length) db.prepare(`INSERT INTO ${name}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`).run(...keys.map(k => row[k]));
        };
        if (change.replace) {
          db.prepare(`DELETE FROM ${name}`).run();
          for (const row of change.replace) insert(row);
          continue;
        }
        const pk = change.pk || [];
        if (!pk.length || pk.some(k => !columns.has(k))) throw Error(`Delta bảng ${name} thiếu khóa chính`);
        const where = pk.map(k => `${k} IS ?`).join(' AND ');
        for (const key of change.delete || []) db.prepare(`DELETE FROM ${name} WHERE ${where}`).run(...key);
        for (const row of change.upsert || []) {
          const keys = Object.keys(row).filter(k => columns.has(k) && !pk.includes(k));
          const updated = keys.length
            ? db.prepare(`UPDATE ${name} SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE ${where}`).run(...keys.map(k => row[k]), ...pk.map(k => row[k] ?? null)).changes
            : db.prepare(`SELECT COUNT(*) n FROM ${name} WHERE ${where}`).get(...pk.map(k => row[k] ?? null)).n;
          if (!updated) insert(row);
        }
      }
    })();
  } finally {
    db.exec('PRAGMA foreign_keys=ON');
  }
  if (delta.allocations) excelMonthService.groupAllocations = new Map(Object.entries(delta.allocations));
  excelMonthService.cachedData = null;
  invalidateExcelMonthCache();
}

function conflict(message) {
  ready = false;
  const error = Error('Xung đột phiên bản: ' + message);
  error.conflict = true;
  return error;
}

async function postDelta(next, payload, payloadHash) {
  const writeId = randomUUID();
  const id = DELTA_PREFIX + next;
  const body = { id, revision: next, payload, write_id: writeId, payload_hash: payloadHash, updated_at: new Date().toISOString() };
  const uncertain = () => {
    ready = false;
    pendingDelta = { id, writeId, next, saved };
    return Object.assign(Error('Chưa xác minh được kết quả ghi trên Supabase. Máy chủ đang đối chiếu lại.'), { uncertain: true });
  };
  const ours = async () => {
    const rows = await remote('GET', `?id=eq.${encodeURIComponent(id)}&select=write_id`);
    if (!rows?.length) return null;
    if (rows[0].write_id === writeId) return true;
    throw conflict(`revision ${next} đã được một phiên khác ghi.`);
  };
  let saved = false;
  for (let attempt = 1; attempt <= 3 && !saved; attempt++) {
    try {
      await remote('POST', '?select=id', body);
      saved = true;
    } catch (err) {
      if (err.conflict) throw err;
      let check;
      try { check = await ours(); } catch (checkErr) { if (checkErr.conflict) throw checkErr; }
      if (check) { saved = true; break; }
      if (check === undefined && (attempt === 3 || err.status === 409)) throw uncertain();
      if (err.status === 409) throw conflict(`revision ${next} đã tồn tại trên Supabase.`);
      if (attempt === 3) throw Error('Lưu lên Supabase không thành công (timeout hoặc mất kết nối).');
      console.warn(`[DURABLE STATE] Lần ghi delta ${attempt}/3 gặp lỗi mạng (${sanitizeError(err.message)}). Thử lại sau ${attempt * 2}s...`);
      await new Promise(r => setTimeout(r, attempt * 2000));
    }
  }
  // Không POST lại khi chỉ mất phản hồi GET. Delta cũ có thể đã bị gộp và xóa,
  // nên ngoài write_id còn phải biết main chưa vượt qua revision đang ghi.
  for (let attempt = 1; attempt <= 3; attempt++) {
    let main;
    try {
      main = await remote('GET', '?id=eq.main&select=revision');
    } catch { continue; }
    const current = Number(main?.[0]?.revision);
    if (current >= next) throw conflict(`bản gốc trên Supabase đã ở revision ${current}.`);
    if (Number.isSafeInteger(current) && current >= baseRevision) return;
  }
  try {
    if (await ours()) {
      const [main] = await remote('GET', '?id=eq.main&select=revision,write_id');
      if (Number(main?.revision) >= next) throw conflict(`bản gốc trên Supabase đã ở revision ${main.revision}.`);
      if (Number(main?.revision) >= baseRevision) return;
    }
  } catch (err) {
    if (err.conflict) throw err;
  }
  throw uncertain();
}

async function compactState() {
  if (!compactionPending || !ready || baseRevision === null) return;
  const startedAt = Date.now();
  const state = captureState();
  let json = JSON.stringify(state);
  const payloadHash = createHash('sha256').update(json).digest('hex');
  const payload = encryptJson(json);
  json = null;
  const writeId = randomUUID();
  const target = revision;
  try {
    let rows;
    try {
      rows = await remote('PATCH', `?id=eq.main&revision=eq.${baseRevision}&select=revision`, {
        revision: target, payload, write_id: writeId, payload_hash: payloadHash, updated_at: new Date().toISOString()
      });
    } catch (err) {
      rows = null;
      console.warn('[DURABLE STATE] Gộp snapshot gặp lỗi mạng, kiểm tra lại:', sanitizeError(err.message));
    }
    if (!rows?.length) {
      const check = await remote('GET', '?id=eq.main&select=revision,write_id');
      const cloud = check?.[0];
      if (!cloud || cloud.write_id !== writeId || Number(cloud.revision) !== target) {
        if (cloud && Number(cloud.revision) !== baseRevision) {
          console.error('[DURABLE STATE] ' + conflict(`bản gốc đã đổi sang revision ${cloud.revision}.`).message);
        }
        lastCompactionError = 'Gộp snapshot chưa thành công';
        return;
      }
    }
    baseRevision = target;
    deltaCount = 0;
    deltaBytes = 0;
    rowIndex = buildRowIndex(state);
    compactionPending = false;
    lastCompactionError = null;
    console.log(`[DURABLE STATE] Đã gộp snapshot đầy đủ ở r${target}: gửi ${Math.round(payload.length / 1024)} KB (${Date.now() - startedAt} ms)`);
    try {
      await remote('DELETE', `?id=like.${encodeURIComponent(DELTA_PREFIX)}*&revision=lte.${target}&select=id`);
    } catch (err) {
      console.warn('[DURABLE STATE] Chưa xóa được delta cũ (sẽ xóa ở lần gộp sau):', sanitizeError(err.message));
    }
  } catch (err) {
    lastCompactionError = sanitizeError(err.message);
    console.error('[DURABLE STATE] Lỗi gộp snapshot:', lastCompactionError);
  }
}

export function initializeDurableState() {
  if (initializationInFlight) return initializationInFlight;
  initializationInFlight = initializeState().finally(() => { initializationInFlight = null; });
  return initializationInFlight;
}

async function initializeState() {
  if (!configured()) {
    ready = false;
    return false;
  }
  try {
    const rows = await remote('GET', '?id=eq.main&select=id,revision,payload');
    if (rows && rows.length > 0) {
      const decrypted = decrypt(rows[0].payload);
      const base = Number(rows[0].revision);
      const deltas = await remote('GET', `?id=like.${encodeURIComponent(DELTA_PREFIX)}*&revision=gt.${base}&order=revision.asc&select=id,revision,payload`);
      if (pendingDelta && base < pendingDelta.next) {
        const { id, writeId, saved } = pendingDelta;
        const [row] = await remote('GET', `?id=eq.${encodeURIComponent(id)}&select=write_id`);
        if ((!row && saved) || Boolean(row) !== deltas.some(d => d.id === id)) throw Error('Chưa đối chiếu được delta.');
        if (row && row.write_id !== writeId) console.warn('[DURABLE STATE] Khôi phục phiên ghi khác:', id);
      }
      restoreState(decrypted);
      baseRevision = base;
      revision = baseRevision;
      deltaCount = 0;
      deltaBytes = 0;
      for (const row of (deltas || []).filter(r => String(r.id || '').startsWith(DELTA_PREFIX))) {
        const rev = Number(row.revision);
        if (rev !== revision + 1 || row.id !== DELTA_PREFIX + rev) {
          throw Error(`Chuỗi delta trên Supabase bị đứt sau revision ${revision} (gặp ${row.id}).`);
        }
        applyDelta(decrypt(row.payload));
        revision = rev;
        deltaCount += 1;
        deltaBytes += String(row.payload || '').length;
      }
      if (deltaCount) initDatabase();
      rowIndex = buildRowIndex(captureState());
      compactionPending = deltaCount > 0 && (deltaCount >= deltaMaxCount() || deltaBytes >= deltaMaxBytes());
      pendingDelta = null;
      ready = true;
      console.log(`[DURABLE STATE] Khôi phục thành công từ Supabase snapshot (revision: ${revision}; gốc r${baseRevision} + ${deltaCount} delta).`);
      return true;
    } else {
      if (revision !== null || pendingDelta) throw Error('Không tìm thấy snapshot gốc đã sử dụng.');
      console.log('[DURABLE STATE] Chưa có snapshot trên Supabase. Đang nạp snapshot mốc ban đầu...');
      const rawState = captureState();
      const writeId = randomUUID();
      const payloadHash = createHash('sha256').update(JSON.stringify(rawState)).digest('hex');
      const payload = encrypt(rawState);
      await remote('POST', '', {
        id: 'main',
        revision: 1,
        payload,
        write_id: writeId,
        payload_hash: payloadHash,
        updated_at: new Date().toISOString()
      });
      revision = 1;
      baseRevision = 1;
      deltaCount = 0;
      deltaBytes = 0;
      rowIndex = buildRowIndex(rawState);
      ready = true;
      console.log('[DURABLE STATE] Đã tạo snapshot mốc ban đầu trên Supabase (revision: 1).');
      return true;
    }
  } catch (err) {
    ready = false;
    console.error('[DURABLE STATE] Lỗi khởi tạo hoặc giải mã snapshot (chuyển sang chỉ đọc):', sanitizeError(err.message));
    return false;
  }
}

async function flushState() {
  if (!ready) throw Error('Database bền vững chưa sẵn sàng');
  const startedAt = Date.now();
  const state = captureState();
  if (!rowIndex) rowIndex = buildRowIndex(state); // an toàn: không nên xảy ra sau khi khôi phục
  const { delta, index, changes } = diffState(rowIndex, state);
  if (!changes) {
    console.log('[DURABLE STATE] Không có dữ liệu thay đổi, bỏ qua lần gửi Supabase.');
    return;
  }
  let json = JSON.stringify(delta);
  const rawBytes = Buffer.byteLength(json);
  const payloadHash = createHash('sha256').update(json).digest('hex');
  const payload = encryptJson(json);
  json = null;
  const next = revision + 1;
  await postDelta(next, payload, payloadHash);
  revision = next;
  rowIndex = index;
  deltaCount += 1;
  deltaBytes += payload.length;
  if (deltaCount >= deltaMaxCount() || deltaBytes >= deltaMaxBytes()) compactionPending = true;
  console.log(`[DURABLE STATE] Delta r${next}: ${changes} thay đổi, JSON ${Math.round(rawBytes / 1024)} KB -> gửi ${Math.round(payload.length / 1024)} KB (${Date.now() - startedAt} ms; ${deltaCount} delta từ gốc r${baseRevision})`);
}

export function durabilityStatus() {
  return {
    configured: configured(), ready, revision, initializing: Boolean(initializationInFlight),
    baseRevision, deltaCount, deltaKB: Math.round(deltaBytes / 1024), compactionPending, lastCompactionError,
  };
}

export function durableWrites(req, res, next) {
  const route = apiPath(req);
  if (req.method === 'POST' && route === '/ai/chat') {
    if (!req.user) return authenticateToken(req, res, () => durableWrites(req, res, next));
    if (req.user.role === 'DIRECTOR') return next();
  }
  if (!configured() || ['GET', 'HEAD', 'OPTIONS'].includes(req.method) || ['/auth/login', '/auth/logout', '/excel/preview'].includes(route)) {
    return next();
  }
  const run = async () => {
    if (!ready) {
      try { await initializeDurableState(); } catch (_) {}
    }
    if (!ready) {
      res.status(503).json({
        success: false,
        error: 'Tạm chưa thể lưu: Database bền vững chưa sẵn sàng. Thay đổi chưa được ghi nhận.'
      });
      return;
    }
    let beforeJson = JSON.stringify(captureState());
    const rollback = () => { if (beforeJson) restoreState(JSON.parse(beforeJson)); };
    const end = res.end.bind(res);
    let finished = false;
    await new Promise(resolve => {
      res.end = function (...args) {
        if (finished) return res;
        finished = true;
        (async () => {
          try {
            if (res.statusCode < 400) {
              if (res.getHeader('X-Idempotent-Replay') !== 'true') {
                await flushState();
                beforeJson = null;
                const context = durableWriteContext.getStore();
                if (context) context.pending = false;
                try {
                  broadcastPLUpdate('DATA_MUTATED', {
                    trigger: 'DURABLE_WRITE',
                    revision,
                    reason: 'Dữ liệu đã được lưu bền vững trên Supabase'
                  });
                } catch (bErr) {
                  console.warn('[SSE] Không thể broadcast sau khi lưu:', bErr.message);
                }
              }
            } else {
              rollback();
            }
            end(...args);
          } catch (e) {
            if (!e.uncertain) rollback();
            res.statusCode = 503;
            res.removeHeader('Content-Length');
            res.setHeader('Content-Type', 'application/json');
            end(JSON.stringify({
              success: false,
              error: e.uncertain || e.conflict ? sanitizeError(e.message) : sanitizeError(e.message) + ' Thay đổi chưa được lưu; nội dung cũ được giữ lại.'
            }));
          } finally {
            resolve();
          }
        })();
        return res;
      };
      res.once('close', () => {
        if (!finished) {
          finished = true;
          rollback();
          resolve();
        }
      });
      durableWriteContext.run({ pending: true }, next);
    });
  };
  const task = queue.then(run);
  // Gộp snapshot (nếu đến hạn) chạy sau khi đã trả lời người dùng, trước lần ghi kế tiếp.
  queue = task.catch(() => {}).then(() => (compactionPending ? compactState() : null)).catch(() => {});
  task.catch(next);
}

// Gộp ngay mọi delta vào bản gốc `main` (dùng trước khi chuyển máy chủ, ví dụ từ máy
// local về Render, hoặc trước khi chạy code cũ). Gọi qua src/scripts/compactDurableState.js.
export async function forceCompaction() {
  if (!ready) throw Error('Database bền vững chưa sẵn sàng');
  if (revision === baseRevision) return { revision, compacted: false };
  compactionPending = true;
  await compactState();
  if (compactionPending) throw Error(lastCompactionError || 'Gộp snapshot chưa thành công');
  return { revision, compacted: true };
}

// Daily copies are independent of the main/delta restore and compaction protocol.
const DAILY_PREFIX = 'daily:';
const dailySizes = new Map();
let dailyInFlight = null;
const inTest = () => process.env.NODE_ENV === 'test' || process.env.IS_TEST === 'true';
export const dailySnapshotKeepDays = () => {
  const n = Number(process.env.DAILY_SNAPSHOT_KEEP_DAYS ?? 30);
  return Number.isSafeInteger(n) && n > 0 ? n : 30;
};
function dailyDate(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !isValidCalendarDate(day)) {
    throw Error('Ngày sao lưu phải có dạng YYYY-MM-DD và là ngày hợp lệ.');
  }
  return day;
}
export async function listDailySnapshots() {
  if (!configured()) return [];
  // Never select payload here: listing 30 daily copies must not download 30 full databases.
  const rows = await remote('GET', '?id=like.daily%3A*&select=id,revision,updated_at&order=id.desc');
  return rows.filter(r => /^daily:\d{4}-\d{2}-\d{2}$/.test(r.id) && isValidCalendarDate(r.id.slice(6)))
    .map(r => {
      const size = dailySizes.get(r.id);
      return { id: r.id, date: r.id.slice(6), revision: r.revision, updated_at: r.updated_at,
        sizeKB: size?.updated_at === r.updated_at && size?.revision === r.revision ? size.sizeKB : null };
    }).sort((a, b) => b.date.localeCompare(a.date));
}

export function createDailySnapshot({ now } = {}) {
  if (inTest() || !configured() || !ready || initializationInFlight) {
    return Promise.resolve({ saved: false, reason: 'not_ready_or_disabled' });
  }
  if (dailyInFlight) return dailyInFlight;
  const run = async () => {
    // Capture only after any in-flight mutation has committed or rolled back. Release the
    // write queue before the network upload; the immutable snapshot can upload independently.
    const capture = queue.then(() => {
      if (inTest() || !configured() || !ready || initializationInFlight) return null;
      const time = now ?? new Date(); // choose the day when the queue is clear, including midnight crossings
      const date = dailyDate(getVietnamTodayIso(time));
      const json = JSON.stringify(captureState());
      return { id: DAILY_PREFIX + date, revision, payload: encryptJson(json),
        payload_hash: createHash('sha256').update(json).digest('hex'),
        write_id: randomUUID(), updated_at: time.toISOString() };
    });
    queue = capture.then(() => {}, () => {});
    const body = await capture;
    if (!body) return { saved: false, reason: 'not_ready_or_disabled' };
    await remote('POST', '?on_conflict=id&select=id,revision,updated_at', body,
      { Prefer: 'resolution=merge-duplicates,return=representation' });
    const sizeKB = Math.round(Buffer.byteLength(body.payload) / 1024);
    dailySizes.set(body.id, { updated_at: body.updated_at, revision: body.revision, sizeKB });
    const keepDays = dailySnapshotKeepDays();
    const cutoff = new Date(body.id.slice(6) + 'T00:00:00Z');
    cutoff.setUTCDate(cutoff.getUTCDate() - (keepDays - 1));
    const oldest = cutoff.toISOString().slice(0, 10);
    let deleted = 0, retentionError = null;
    try {
      const removed = await remote('DELETE', `?id=like.daily%3A*&id=lt.${encodeURIComponent(DAILY_PREFIX + oldest)}&select=id`);
      deleted = removed.length;
      for (const r of removed) dailySizes.delete(r.id);
    } catch (err) {
      retentionError = sanitizeError(err.message);
      console.warn('[DAILY SNAPSHOT] Đã lưu nhưng chưa dọn được bản cũ:', retentionError);
    }
    console.log(`[DAILY SNAPSHOT] ${body.id} r${body.revision} ${sizeKB} KB (giữ ${keepDays} ngày, đã xóa ${deleted} bản cũ)`);
    return { saved: true, id: body.id, date: body.id.slice(6), revision: body.revision,
      sizeKB, updated_at: body.updated_at, keepDays, deleted, retentionError };
  };
  dailyInFlight = run().finally(() => { dailyInFlight = null; });
  return dailyInFlight;
}

// Export uses only this read operation. In particular it must never call initializeState,
// which can create a main row when no cloud database exists.
export async function readDailySnapshot(day) {
  dailyDate(day);
  if (!configured()) throw Error('Chưa cấu hình Supabase cho sao lưu theo ngày.');
  const id = DAILY_PREFIX + day;
  const rows = await remote('GET', `?id=eq.${encodeURIComponent(id)}&select=id,revision,payload,payload_hash,updated_at`);
  const row = rows.find(r => r.id === id);
  if (!row) throw Error('Không tìm thấy bản sao lưu của ngày đã chọn.');
  const state = decrypt(row.payload);
  const hash = createHash('sha256').update(JSON.stringify(state)).digest('hex');
  if (row.payload_hash !== hash) throw Error('Checksum bản sao lưu không khớp; không xuất dữ liệu.');
  if (state?.format !== 1 || !state.tables) throw Error('Bản sao lưu không phải snapshot đầy đủ.');
  return { state, revision: row.revision, updated_at: row.updated_at };
}

// Chỉ dùng cho test (src/tests/durableDelta.test.mjs).
export const __durableTest = {
  flushState: () => flushState(),
  compactState: () => compactState(),
  status: () => ({ revision, baseRevision, deltaCount, deltaBytes, ready, compactionPending }),
};
