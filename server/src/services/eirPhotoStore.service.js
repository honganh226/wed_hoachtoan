import fs from 'node:fs';
import path from 'node:path';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { db } from '../db/database.js';
import { eirUploadsDirectory as directory } from '../utils/uploadPaths.js';
import { imageExtension } from '../utils/uploadSecurity.js';
import { getVietnamTodayIso, isValidCalendarDate } from '../utils/tripFinancials.js';
import { durabilityStatus, getEncryptionKey, getSupabaseKey } from './durableState.service.js';

const MB = 1024 * 1024;
export const maxPhotoBytes = 15 * MB;
const prefix = '/uploads/eir/';
const bucket = () => process.env.EIR_PHOTO_BUCKET?.trim() || 'eir-photos';
const enabled = () => durabilityStatus().configured;
const downloads = new Map();
let bucketReady, statusCache;

export function canWritePhotos() {
  const { configured, ready, initializing } = durabilityStatus();
  return process.env.RENDER_READ_ONLY !== 'true' && (!configured || (ready && !initializing));
}

function requireWritable() {
  if (!canWritePhotos()) throw Error('Kho ảnh đang chỉ đọc.');
}

function photoName(url) {
  const name = url?.startsWith(prefix) && url.slice(prefix.length);
  return name && /^[\w-][\w.-]*\.(?:jpe?g|png|webp)$/i.test(name) ? name : null;
}

// v1 | IV (12 byte) | tag (16 byte) | bản mã. Giữ nguyên tên khi chuyển vào trash.
function encrypt(name, data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  cipher.setAAD(Buffer.from(name));
  const bytes = cipher.update(data);
  const tail = cipher.final();
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), bytes, tail]);
}

function decrypt(name, data) {
  if (data.length <= 29 || data[0] !== 1) throw Error('Sai định dạng ảnh.');
  const cipher = createDecipheriv('aes-256-gcm', getEncryptionKey(), data.subarray(1, 13));
  cipher.setAAD(Buffer.from(name));
  cipher.setAuthTag(data.subarray(13, 29));
  const bytes = cipher.update(data.subarray(29));
  cipher.final();
  if (!imageExtension(bytes)) throw Error('Ảnh không hợp lệ.');
  return bytes;
}

async function storage(method, route, body, binary = false) {
  const key = getSupabaseKey();
  const headers = { apikey: key };
  if (key.startsWith('ey')) headers.Authorization = 'Bearer ' + key;
  if (body) headers['Content-Type'] = Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json';
  const res = await fetch(process.env.SUPABASE_URL.replace(/\/+$/, '') + '/storage/v1/' + route, {
    method, headers, redirect: 'error', signal: AbortSignal.timeout(20000),
    body: Buffer.isBuffer(body) ? body : JSON.stringify(body)
  });
  const limit = !res.ok ? 8192 : binary ? maxPhotoBytes + 29 : MB;
  if (Number(res.headers.get('content-length')) > limit) {
    await res.body?.cancel();
    throw Error('Phản hồi kho quá lớn.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of res.body || []) {
    size += chunk.length;
    if (size > limit) throw Error('Phản hồi kho quá lớn.');
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks, size);
  if (!res.ok) {
    // Storage cũ trả HTTP 400 kèm statusCode 404/409.
    let detail;
    try { detail = JSON.parse(data.toString()); } catch {}
    const code = detail?.code || detail?.error;
    const missing = res.status === 404 || (res.status === 400 &&
      (Number(detail?.statusCode) === 404 || ['NoSuchKey', 'NoSuchBucket', 'not_found'].includes(code)));
    const duplicate = res.status === 409 || (res.status === 400 &&
      (Number(detail?.statusCode) === 409 || ['Duplicate', 'BucketAlreadyExists'].includes(code)));
    throw Object.assign(Error('Lỗi kho ảnh.'), { missing, duplicate });
  }
  return binary ? data : size ? JSON.parse(data.toString()) : null;
}

async function checkBucket() {
  const id = bucket();
  if (!/^[\w-]+$/.test(id)) throw Error('Tên kho không hợp lệ.');
  const read = () => storage('GET', 'bucket/' + id);
  let info;
  try {
    info = await read();
  } catch (err) {
    if (!err.missing) throw err;
    requireWritable();
    try {
      await storage('POST', 'bucket', { id, name: id, public: false });
      return;
    } catch (createError) {
      if (!createError.duplicate) throw createError;
      info = await read();
    }
  }
  if (info?.public !== false) throw Error('Cần kho ảnh riêng tư.');
}

function ensureBucket() {
  return bucketReady ??= checkBucket().catch(err => { bucketReady = null; throw err; });
}

function cachePhoto(name, bytes) {
  fs.mkdirSync(directory, { recursive: true });
  const tmp = path.join(directory, randomUUID() + '.tmp');
  try {
    fs.writeFileSync(tmp, bytes, { flag: 'wx' });
    fs.renameSync(tmp, path.join(directory, name));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export async function storePhoto(bytes) {
  const ext = imageExtension(bytes);
  if (!ext || bytes.length > maxPhotoBytes) {
    throw Object.assign(Error('Ảnh phải là JPEG, PNG hoặc WebP hợp lệ, tối đa 15 MB.'), { status: 400 });
  }
  const name = 'eir_' + randomUUID() + '.' + ext;
  requireWritable();
  if (enabled()) {
    await ensureBucket();
    requireWritable();
    await storage('POST', 'object/' + bucket() + '/' + name, encrypt(name, bytes));
    statusCache = null;
  }
  cachePhoto(name, bytes);
  return prefix + name;
}

export async function ensurePhotoCached(url) {
  const name = photoName(url);
  if (!name) return false;
  if (fs.existsSync(path.join(directory, name))) return true;
  if (!enabled()) return false;
  if (!downloads.has(name)) {
    const download = async () => {
      await ensureBucket();
      let data;
      try {
        data = await storage('GET', 'object/authenticated/' + bucket() + '/' + name, undefined, true);
      } catch (err) {
        if (err.missing) return false;
        throw err;
      }
      cachePhoto(name, decrypt(name, data));
      return true;
    };
    downloads.set(name, download().finally(() => downloads.delete(name)));
  }
  return downloads.get(name);
}

function referenced(name) {
  return db.prepare('SELECT 1 FROM trips WHERE eir_photo_url=?').get(prefix + name);
}

// Chỉ gọi sau khi SQLite và snapshot đã lưu thành công.
export async function photoCommitted(oldUrl) {
  statusCache = null;
  const name = photoName(oldUrl);
  if (!name) return;
  try {
    if (!canWritePhotos() || referenced(name)) return;
    if (enabled()) {
      await ensureBucket();
      requireWritable();
      if (referenced(name)) return;
      await storage('POST', 'object/move', {
        bucketId: bucket(), sourceKey: name, destinationKey: 'trash/' + getVietnamTodayIso() + '/' + name
      });
    }
    if (canWritePhotos() && !referenced(name)) fs.rmSync(path.join(directory, name), { force: true });
  } catch {
    console.warn('[EIR] Chưa chuyển được ảnh cũ vào thùng rác.');
  } finally {
    statusCache = null;
  }
}

async function* list(folder) {
  const limit = 100;
  for (let offset = 0; ; offset += limit) {
    const rows = await storage('POST', 'object/list/' + bucket(), {
      prefix: folder, limit, offset, sortBy: { column: 'name', order: 'asc' }
    });
    if (!Array.isArray(rows)) throw Error('Lỗi danh sách kho.');
    for (const row of rows) {
      if (!row?.name || /[/\\]/.test(row.name) || ['.', '..'].includes(row.name)) throw Error('Tên không hợp lệ.');
      yield row;
    }
    if (rows.length < limit) break;
  }
}

async function scanPhotos() {
  const names = new Set();
  let usedBytes = 0;
  if (enabled()) {
    await ensureBucket();
    const folders = [''];
    while (folders.length) {
      const folder = folders.pop();
      for await (const row of list(folder)) {
        if (row.id == null && !row.metadata) {
          folders.push(folder + row.name + '/');
          continue;
        }
        const size = Number(row.metadata?.size);
        if (!Number.isSafeInteger(size) || size < 0) throw Error('Thiếu dung lượng ảnh.');
        usedBytes += size;
        if (!folder) names.add(row.name);
      }
    }
  }
  const missing = [];
  for (const { eir_photo_url, ...trip } of db.prepare(`
    SELECT t.id AS trip_id, t.trip_code, t.trip_date, COALESCE(t.vehicle_plate,v.plate_number) AS vehicle_plate, t.eir_photo_url
    FROM trips t LEFT JOIN vehicles v ON t.vehicle_id=v.id
    WHERE t.eir_photo_url IS NOT NULL AND t.eir_photo_url <> '' ORDER BY t.trip_date DESC
  `).all()) {
    const name = photoName(eir_photo_url);
    if (!name || (!names.has(name) && !fs.existsSync(path.join(directory, name)))) missing.push(trip);
  }
  const mb = Number(process.env.EIR_STORAGE_LIMIT_MB);
  const limitBytes = Math.round((Number.isFinite(mb) && mb > 0 ? mb : 1024) * MB);
  return { enabled: enabled(), usedBytes, limitBytes, warning: usedBytes >= limitBytes * 0.8, missing };
}

export function getPhotoStatus() {
  if (!statusCache || statusCache.enabled !== enabled() || statusCache.until <= Date.now()) {
    const result = scanPhotos().catch(err => {
      if (statusCache?.result === result) statusCache = null;
      throw err;
    });
    statusCache = { enabled: enabled(), result, until: Date.now() + 600000 };
  }
  return statusCache.result;
}

export async function cleanEirTrash(now = new Date()) {
  if (!enabled() || !canWritePhotos()) return;
  await ensureBucket();
  const days = Number(process.env.EIR_TRASH_KEEP_DAYS);
  const keep = Number.isSafeInteger(days) && days > 0 ? days : 30;
  const cutoff = Date.parse(getVietnamTodayIso(now)) - keep * 86400000;
  // Lấy hết tên trước khi xóa để offset không nhảy qua trang kế tiếp.
  const expired = [];
  for await (const row of list('trash/')) {
    if (row.id == null && !row.metadata && /^\d{4}-\d{2}-\d{2}$/.test(row.name) &&
        isValidCalendarDate(row.name) && Date.parse(row.name) < cutoff) expired.push(row.name);
  }
  for (const day of expired) {
    const folder = 'trash/' + day + '/';
    const names = [];
    for await (const row of list(folder)) {
      if (row.metadata && photoName(prefix + row.name)) names.push(row.name);
    }
    for (let i = 0; i < names.length; i += 100) {
      requireWritable();
      const prefixes = names.slice(i, i + 100).filter(name => !referenced(name) && !referenced(folder + name))
        .map(name => folder + name);
      if (prefixes.length) {
        await storage('DELETE', 'object/' + bucket(), { prefixes });
        statusCache = null;
      }
    }
  }
}

export function startEirCleanup() {
  const run = () => cleanEirTrash().catch(() => console.warn('[EIR] Chưa dọn được thùng rác.'));
  run();
  return setInterval(run, 86400000).unref();
}
