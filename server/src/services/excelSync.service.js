import { randomUUID } from 'node:crypto';
import { db } from '../db/database.js';
import { readUploadedWorkbook } from './excelReader.service.js';
import { ExcelImportService } from './excelImportService.js';
import { excelMonthService, invalidateExcelMonthCache } from './excelMonthService.js';
import { entities, listEntity, overlayBusiness, saveTripsBatch } from './directorData.service.js';
import { createEirAdvance } from './eirAdvance.service.js';
import { isPeriodLocked, assertPeriodOpen, assertTripDocumentsOpen } from './periodLock.service.js';
import { broadcastPLUpdate } from './plEngine.service.js';
import { legacyDemoIds } from './demoData.service.js';
import { toIntVnd } from '../utils/tripFinancials.js';
import { COMPACT_HISTORY_FORMAT } from '../utils/directorHistory.js';
import { syncValues } from '../utils/excelCheck.js';

export const SYNC_FIELDS = [
  'trip_date',
  'customer_name',
  'route_name',
  'vehicle_plate',
  'container_number',
  'container_size',
  'is_subcontractor',
  'subcontractor_name',
  'lift_on_location',
  'lift_on_fee',
  'lift_off_location',
  'lift_off_fee',
  'dau_liters',
  'tien_duong',
  'other_costs',
  'cuoc_ra',
  'cuoc_goc',
  'customer_payment_status',
  'subcontractor_payment_status',
  'payment_terms',
  'notes_r',
];

const ALL_BASE_FIELDS = [...SYNC_FIELDS, 'phoi'];
const MATCH_PARTS = ['trip_date', 'customer_name', 'container_number', 'route_name', 'vehicle_plate'];
const MONEY_FIELDS = new Set(['lift_on_fee', 'lift_off_fee', 'tien_duong', 'other_costs', 'cuoc_ra', 'cuoc_goc', 'phoi']);
const FLOAT_FIELDS = new Set(['dau_liters']);
const BOOL_FIELDS = new Set(['is_subcontractor']);
const SETTLED_STATUSES = new Set(['DA_TT', 'TUOI', 'DOI_TRU']);
const switchesSettlement = (from, to) => SETTLED_STATUSES.has(from) && SETTLED_STATUSES.has(to) &&
  (from === 'DOI_TRU') !== (to === 'DOI_TRU');

const FIELD_LABELS = Object.fromEntries([
  ...entities.trips.fields.map(f => [f.key, f.label]),
  ['phoi', 'Tiền phơi trả hộ'],
]);

// Tên cột như trong Excel, dùng khi báo file thiếu cột.
const COLUMN_NAMES = {
  route_name: 'TUYẾN', vehicle_plate: 'BKS', container_number: 'SỐ CONT', container_size: 'LOẠI CONT',
  is_subcontractor: 'NX NGOÀI', subcontractor_name: 'NX NGOÀI', lift_on_location: 'NÂNG', lift_on_fee: 'PHÍ NÂNG',
  lift_off_location: 'HẠ', lift_off_fee: 'PHÍ HẠ', dau_liters: 'DẦU', tien_duong: 'TIỀN ĐƯỜNG',
  other_costs: 'PHÁT SINH', cuoc_ra: 'CƯỚC RA', customer_payment_status: 'ĐÃ TT',
  subcontractor_payment_status: 'PHÁT SINH', payment_terms: 'TƯƠI', notes_r: 'GHI CHÚ',
};

const FIELD_TO_COLMAP = {
  trip_date: ['trip_date'],
  customer_name: ['customer_name'],
  route_name: ['route_name'],
  vehicle_plate: ['vehicle_plate'],
  container_number: ['container_number'],
  container_size: ['container_type_col', 'cont_40', 'cont_20'],
  subcontractor_name: ['subcontractor_name'],
  lift_on_location: ['lift_on'],
  lift_on_fee: ['lift_on_fee_col', 'lift_on'],
  lift_off_location: ['lift_off'],
  lift_off_fee: ['lift_off_fee_col', 'lift_off'],
  dau_liters: ['fuel_liters'],
  tien_duong: ['toll_fee'],
  other_costs: ['other_costs'],
  cuoc_ra: ['subcontractor_cost'],
  cuoc_goc: ['base_revenue'],
  customer_payment_status: ['customer_paid', 'payment_timing'],
  subcontractor_payment_status: ['other_costs'],
  payment_terms: ['payment_timing'],
  notes_r: ['notes'],
  phoi: ['phoi_nang_ha'],
};

const PLAN_TTL_MS = 60 * 60 * 1000; // 60 phút
const MAX_PLANS = 2;
const planStore = new Map();

const yieldImmediate = () => new Promise(resolve => setImmediate(resolve));

function prunePlans() {
  const now = Date.now();
  for (const [id, entry] of planStore.entries()) {
    if (now - entry.at > PLAN_TTL_MS) planStore.delete(id);
  }
}

function storePlan({ owner, filename, sheets, skipped_sheets }) {
  prunePlans();
  while (planStore.size >= MAX_PLANS) {
    const oldestKey = planStore.keys().next().value;
    if (oldestKey === undefined) break;
    planStore.delete(oldestKey);
  }
  const planId = randomUUID();
  planStore.set(planId, {
    owner,
    at: Date.now(),
    filename,
    sheets,
    skipped_sheets,
  });
  return planId;
}

function requirePlan(planId, owner) {
  prunePlans();
  const entry = typeof planId === 'string' && planId ? planStore.get(planId) : null;
  if (!entry || entry.owner !== owner || Date.now() - entry.at > PLAN_TTL_MS) {
    const err = new Error('Bản xem trước đã hết hạn hoặc không tồn tại. Vui lòng tải lại file Excel.');
    err.status = 410;
    err.code = 'PLAN_EXPIRED';
    throw err;
  }
  return entry;
}

export function _clearPlansForTest() {
  planStore.clear();
}

// ============================================================
// CHUẨN HÓA CHỮ & SO SÁNH GIÁ TRỊ
// ============================================================

function stripDiacritics(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, m => (m === 'đ' ? 'd' : 'D'));
}

// So khớp: bỏ dấu tiếng Việt, bỏ khoảng trắng và ký tự lạ, viết hoa.
function normMatchText(val) {
  return stripDiacritics(val).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// So tên giữ dấu tiếng Việt: chỉ bỏ khoảng trắng, hoa thường, dấu chấm câu / ký tự phân cách.
function normKeepDiacritics(val) {
  return String(val ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function normNoDiacritics(val) {
  return stripDiacritics(String(val ?? '').normalize('NFC'))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normPlate(val) {
  return String(val ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normText(val) {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function normPaymentStatus(val) {
  const s = normText(val).toUpperCase();
  return s || 'CHUA_TT';
}

function webFieldValue(trip, field) {
  if (field === 'container_size') {
    return normText(trip.container_type_raw ?? trip.container_size ?? '');
  }
  if (field === 'is_subcontractor') {
    return trip.is_subcontractor ? 1 : 0;
  }
  if (MONEY_FIELDS.has(field)) {
    return toIntVnd(trip[field] ?? 0);
  }
  if (FLOAT_FIELDS.has(field)) {
    return Number(trip[field] ?? 0) || 0;
  }
  if (field === 'customer_payment_status' || field === 'subcontractor_payment_status') {
    return normPaymentStatus(trip[field]);
  }
  return normText(trip[field]);
}

function normalizeSyncValue(field, val) {
  if (val === undefined) return undefined;
  if (field === 'is_subcontractor') return val ? 1 : 0;
  if (MONEY_FIELDS.has(field)) return toIntVnd(val ?? 0);
  if (FLOAT_FIELDS.has(field)) return Number(val ?? 0) || 0;
  if (field === 'customer_payment_status' || field === 'subcontractor_payment_status') {
    return normPaymentStatus(val);
  }
  return normText(val);
}

function sameFieldValue(field, a, b) {
  if (BOOL_FIELDS.has(field)) {
    return Boolean(Number(a || 0)) === Boolean(Number(b || 0));
  }
  if (MONEY_FIELDS.has(field)) {
    return toIntVnd(a || 0) === toIntVnd(b || 0);
  }
  if (FLOAT_FIELDS.has(field)) {
    return Math.abs((Number(a || 0) || 0) - (Number(b || 0) || 0)) < 1e-6;
  }
  if (field === 'customer_payment_status') {
    const na = normPaymentStatus(a);
    const nb = normPaymentStatus(b);
    if (na === nb) return true;
    // DA_TT và TUOI coi như bằng nhau.
    return (na === 'DA_TT' || na === 'TUOI') && (nb === 'DA_TT' || nb === 'TUOI');
  }
  if (field === 'subcontractor_payment_status') {
    return normPaymentStatus(a) === normPaymentStatus(b);
  }
  if (field === 'container_size') {
    return normText(a).toUpperCase() === normText(b).toUpperCase();
  }
  return normText(a) === normText(b);
}

function sameBaseObject(baseA, baseB) {
  if (!baseA && !baseB) return true;
  if (!baseA || !baseB) return false;
  for (const f of ALL_BASE_FIELDS) {
    const a = baseA[f];
    const b = baseB[f];
    if (a === undefined && b === undefined) continue;
    if (a === undefined || b === undefined) return false;
    if (!sameFieldValue(f, a, b)) return false;
  }
  return true;
}

function cellForField(parsed, row, field) {
  if (row?.cells && row.cells[field]) return row.cells[field];
  if (row?.field_cells && row.field_cells[field]) return row.field_cells[field];
  const issueWithCell = (row?.issues || []).find(i => i.field === field && i.cell);
  if (issueWithCell) return issueWithCell.cell;
  const colMap = parsed?.applied_mapping || parsed?.col_map || null;
  if (colMap && row?.source_row != null) {
    for (const k of FIELD_TO_COLMAP[field] || []) {
      const col = colMap[k];
      if (typeof col === 'string' && /^[A-Z]+$/.test(col)) {
        return `${col}${row.source_row}`;
      }
    }
  }
  return null;
}

// Thiếu một trong các cột này thì không đủ căn cứ để đọc tháng, bỏ qua cả tháng và báo rõ.
const REQUIRED_COLUMNS = { trip_date: 'NGÀY', customer_name: 'CHỦ HÀNG', base_revenue: 'CƯỚC VÀO' };

/**
 * File không còn cột của trường này: Excel không nói gì về trường đó, giữ số trên web (không coi là 0).
 */
function columnMissing(colMap, field, exVal, webVal) {
  if (!colMap) return false;
  const has = (...keys) => keys.some(k => Boolean(colMap[k]));
  if (field === 'is_subcontractor') return !exVal && !(has('subcontractor_name') && has('subcontractor_cost'));
  if (field === 'subcontractor_payment_status') return exVal !== 'DA_TT' && !(has('other_costs') && has('subcontractor_cost'));
  if (field === 'payment_terms') return !has('payment_timing', 'extra_last_col');
  if (field === 'customer_payment_status') {
    return !has('customer_paid') || (webVal === 'TUOI' && !has('payment_timing', 'extra_last_col'));
  }
  const keys = FIELD_TO_COLMAP[field];
  return Boolean(keys) && !has(...keys);
}

function makeRowLabel(row, excelVals) {
  return {
    trip_date: excelVals?.trip_date || row?.trip_date || null,
    customer_name: excelVals?.customer_name || row?.customer_name || '',
    route_name: excelVals?.route_name || row?.route_name || '',
    container_number: excelVals?.container_number || row?.container_number || '',
    cuoc_goc: toIntVnd(excelVals?.cuoc_goc ?? row?.cuoc_goc ?? 0),
  };
}

function makeTripLabel(trip) {
  return {
    trip_date: trip?.trip_date || null,
    customer_name: trip?.customer_name || '',
    route_name: trip?.route_name || '',
    container_number: trip?.container_number || '',
    cuoc_goc: toIntVnd(trip?.cuoc_goc ?? 0),
  };
}

function tripDisplayText(trip, fallbackId) {
  if (!trip) return `[${fallbackId}]`;
  const parts = [
    trip.trip_code || trip.id,
    trip.trip_date,
    trip.customer_name,
    trip.container_number,
  ].filter(Boolean);
  return parts.join(' - ');
}

// ============================================================
// TẢI DỮ LIỆU WEB HIỆN TẠI (GỒM CHUYẾN ĐÃ HỦY & DANH MỤC TÊN)
// ============================================================

function adaptCancelledDbTrip(dt) {
  const baseRev = dt.base_revenue || dt.trip_revenue || dt.total_revenue || 0;
  const toll = dt.toll_fee || 0;
  const subCost = dt.subcontractor_cost || 0;
  const fuel = dt.fuel_liters || 0;
  const liftOnFee = dt.lift_on_fee || 0;
  const liftOffFee = dt.lift_off_fee || 0;
  const hasSplitLift = liftOnFee > 0 || liftOffFee > 0;
  const legacyPort = hasSplitLift ? 0 : (dt.port_fee || 0);
  const other = (dt.other_costs || 0) + legacyPort + (dt.parking_fee || 0) + (dt.handling_fee || 0) + (dt.meal_allowance || 0);
  return {
    id: dt.id,
    trip_code: dt.trip_code,
    row_index: dt.source_row || 0,
    stt: dt.stt_source || null,
    stt_source: dt.stt_source || null,
    trip_date: dt.trip_date,
    raw_date: dt.trip_date,
    customer_name: dt.customer_name || '',
    route_name: dt.route_name || '',
    container_number: dt.container_number || null,
    vehicle_plate: dt.vehicle_plate || null,
    is_subcontractor: Boolean(dt.is_subcontractor),
    subcontractor_name: dt.subcontractor_name || null,
    driver_name: dt.driver_name || '',
    container_size: dt.container_type_raw || dt.container_size || '',
    container_type: dt.container_type_raw || dt.container_size || '',
    container_type_raw: dt.container_type_raw || dt.container_size || '',
    lift_on_location: dt.lift_on_location || dt.pickup_location || null,
    lift_on_fee: liftOnFee,
    lift_off_location: dt.lift_off_location || dt.dropoff_location || null,
    lift_off_fee: liftOffFee,
    cuoc_goc: baseRev,
    cuoc_vao: baseRev,
    dau_liters: fuel,
    tien_duong: toll,
    phat_sinh: other,
    cuoc_ra: subCost,
    customer_payment_status: dt.customer_payment_status || 'CHUA_TT',
    subcontractor_payment_status: dt.subcontractor_payment_status || 'CHUA_TT',
    payment_terms: dt.payment_terms || null,
    other_costs: dt.other_costs || 0,
    additional_expenses: 0,
    port_fee: legacyPort,
    parking_fee: dt.parking_fee || 0,
    handling_fee: dt.handling_fee || 0,
    meal_allowance: dt.meal_allowance || 0,
    notes_r: dt.notes || null,
    source_type: dt.source_type || 'MANUAL',
    source_file: dt.source_file || null,
    source_sheet: dt.source_sheet || null,
    source_row: dt.source_row || null,
    group_id: dt.group_id || null,
    is_grouped: Boolean(dt.group_id),
  };
}

function createNameIndex() {
  return {
    exact: new Set(),
    keepDiacritics: new Map(),
    noDiacritics: new Map(),
  };
}

function registerName(index, name) {
  const trimmed = normText(name);
  if (!trimmed) return;
  index.exact.add(trimmed);
  const kKeep = normKeepDiacritics(trimmed);
  if (kKeep && !index.keepDiacritics.has(kKeep)) index.keepDiacritics.set(kKeep, trimmed);
  const kNo = normNoDiacritics(trimmed);
  if (kNo && !index.noDiacritics.has(kNo)) index.noDiacritics.set(kNo, trimmed);
}

function cloneFileCatalog(source) {
  const copy = {
    customers: createNameIndex(),
    routes: createNameIndex(),
  };
  if (source) {
    for (const domain of ['customers', 'routes']) {
      if (!source[domain]) continue;
      for (const v of source[domain].exact) copy[domain].exact.add(v);
      for (const [k, v] of source[domain].keepDiacritics) copy[domain].keepDiacritics.set(k, v);
      for (const [k, v] of source[domain].noDiacritics) copy[domain].noDiacritics.set(k, v);
    }
  }
  return copy;
}

function loadWebNameCatalog(activeTrips) {
  const customers = createNameIndex();
  const routes = createNameIndex();
  const plates = { exact: new Set(), norm: new Map() };

  for (const r of db.prepare('SELECT name FROM customers').all()) registerName(customers, r.name);
  for (const r of db.prepare('SELECT route_name AS name FROM routes').all()) registerName(routes, r.name);
  for (const r of db.prepare('SELECT plate_number AS plate FROM vehicles').all()) {
    const p = normText(r.plate);
    if (!p) continue;
    plates.exact.add(p);
    const np = normPlate(p);
    if (np && !plates.norm.has(np)) plates.norm.set(np, p);
  }

  for (const t of activeTrips) {
    registerName(customers, t.customer_name);
    registerName(routes, t.route_name);
    const p = normText(t.vehicle_plate);
    if (p && p.toUpperCase() !== 'XE NGOÀI') {
      plates.exact.add(p);
      const np = normPlate(p);
      if (np && !plates.norm.has(np)) plates.norm.set(np, p);
    }
  }

  return { customers, routes, plates };
}

function loadWebContext() {
  invalidateExcelMonthCache();
  const activeTrips = listEntity('trips');
  const activeById = new Map(activeTrips.map(t => [t.id, t]));

  const dbTrips = db.prepare(`
    SELECT t.*,
      (SELECT GROUP_CONCAT(container_number, ', ') FROM containers WHERE trip_id=t.id) AS container_number,
      (SELECT container_size FROM containers WHERE trip_id=t.id ORDER BY is_second_cont LIMIT 1) AS container_size
    FROM trips t WHERE COALESCE(t.source_type,'MANUAL') != 'LEGACY_TEST'
  `).all().filter(t => !legacyDemoIds.has(t.id));

  const dbTripById = new Map(dbTrips.map(t => [t.id, t]));

  // Chuyến đã hủy (is_cancelled trong director_records) bị excelMonthService lọc ra, cần nạp lại làm ứng viên.
  const cancelledAdapted = [];
  const overlayRows = db.prepare("SELECT record_id, value FROM director_records WHERE entity='trips'").all();
  const cancelledIds = new Set();
  for (const ov of overlayRows) {
    try {
      const patch = JSON.parse(ov.value);
      if (patch?.is_cancelled) cancelledIds.add(ov.record_id);
    } catch (_) {}
  }
  for (const dt of dbTrips) {
    if (!activeById.has(dt.id) && cancelledIds.has(dt.id)) {
      cancelledAdapted.push(adaptCancelledDbTrip(dt));
    }
  }
  const cancelledTrips = cancelledAdapted.length ? overlayBusiness(cancelledAdapted) : [];

  const allTrips = [...activeTrips, ...cancelledTrips].map(trip => {
    const dt = dbTripById.get(trip.id) || null;
    let rawObj = {};
    if (dt?.raw_data) {
      try {
        const parsedRaw = JSON.parse(dt.raw_data);
        if (parsedRaw && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)) {
          rawObj = parsedRaw;
        }
      } catch (_) {}
    }
    const rawBase = Object.hasOwn(rawObj, 'excel_base') && rawObj.excel_base && typeof rawObj.excel_base === 'object'
      ? rawObj.excel_base
      : null;

    let base = {};
    if (rawBase) {
      base = rawBase;
    } else if (dt?.source_type === 'EXCEL' && Object.keys(rawObj).length > 0) {
      base = syncValues(rawObj) || {};
    }

    return {
      ...trip,
      _dbTrip: dt,
      _isLocked: Boolean(dt?.is_locked),
      _rawObj: rawObj,
      _rawBase: rawBase,
      _base: base,
      _sheetTrimmed: normText(trip.source_sheet),
      _accountingMonth: excelMonthService.getAccountingMonth(trip),
    };
  });

  const catalog = loadWebNameCatalog(activeTrips);
  return { allTrips, catalog };
}

// ============================================================
// CHUẨN HÓA TÊN KHÁCH, TUYẾN, BIỂN SỐ (YÊU CẦU 4)
// ============================================================

function canonicalizeTextEntity(rawVal, webIndex, fileIndex, field, entityWord, parsed, row) {
  const trimmed = normText(rawVal);
  if (!trimmed) return { value: trimmed, issue: null };

  // Có sẵn tên y hệt trên web thì không đổi gì.
  if (webIndex.exact.has(trimmed)) {
    return { value: trimmed, issue: null };
  }

  const kKeep = normKeepDiacritics(trimmed);
  if (kKeep && webIndex.keepDiacritics.has(kKeep)) {
    const target = webIndex.keepDiacritics.get(kKeep);
    return {
      value: target,
      issue: {
        level: 'NHAC',
        naming: true,
        field,
        cell: cellForField(parsed, row, field),
        header: FIELD_LABELS[field] || field,
        value: trimmed,
        message: `Hiểu là ${target}`,
        suggest: target,
      },
    };
  }

  const kNo = normNoDiacritics(trimmed);
  if (kNo && webIndex.noDiacritics.has(kNo)) {
    const target = webIndex.noDiacritics.get(kNo);
    return {
      value: trimmed,
      issue: {
        level: 'NHAC',
        naming: true,
        field,
        cell: cellForField(parsed, row, field),
        header: FIELD_LABELS[field] || field,
        value: trimmed,
        message: `Gần giống ${target}, kiểm lại có phải cùng một ${entityWord}`,
        suggest: target,
      },
    };
  }

  // So với tên đã gặp trước đó trong file.
  if (fileIndex.exact.has(trimmed)) {
    return { value: trimmed, issue: null };
  }
  if (kKeep && fileIndex.keepDiacritics.has(kKeep)) {
    const target = fileIndex.keepDiacritics.get(kKeep);
    return {
      value: target,
      issue: {
        level: 'NHAC',
        naming: true,
        field,
        cell: cellForField(parsed, row, field),
        header: FIELD_LABELS[field] || field,
        value: trimmed,
        message: `Hiểu là ${target}`,
        suggest: target,
      },
    };
  }
  if (kNo && fileIndex.noDiacritics.has(kNo)) {
    const target = fileIndex.noDiacritics.get(kNo);
    return {
      value: trimmed,
      issue: {
        level: 'NHAC',
        naming: true,
        field,
        cell: cellForField(parsed, row, field),
        header: FIELD_LABELS[field] || field,
        value: trimmed,
        message: `Gần giống ${target}, kiểm lại có phải cùng một ${entityWord}`,
        suggest: target,
      },
    };
  }

  registerName(fileIndex, trimmed);
  return { value: trimmed, issue: null };
}

function canonicalizePlate(rawVal, webPlates) {
  const trimmed = normText(rawVal);
  if (!trimmed || trimmed.toUpperCase() === 'XE NGOÀI') return trimmed;
  if (webPlates.exact.has(trimmed)) return trimmed;
  const kp = normPlate(trimmed);
  if (kp && webPlates.norm.has(kp)) return webPlates.norm.get(kp);
  return trimmed;
}

// ============================================================
// SO KHỚP 5 PHẦN & CÁC LƯỢT GHÉP (YÊU CẦU 3)
// ============================================================

function normPartValue(part, val) {
  if (part === 'trip_date') return normText(val).slice(0, 10);
  return normMatchText(val);
}

function partMatches(ex, trip, part) {
  const exNorm = normPartValue(part, ex[part]);
  if (!exNorm) return false; // Hai ô cùng trống không tính là trùng.
  if (normPartValue(part, webFieldValue(trip, part)) === exNorm) return true;
  if (trip._base[part] !== undefined && normPartValue(part, trip._base[part]) === exNorm) return true;
  return false;
}

function countMatchingParts(ex, trip) {
  let count = 0;
  for (const part of MATCH_PARTS) {
    if (partMatches(ex, trip, part)) count++;
  }
  return count;
}

function countMatchingSyncFields(ex, trip) {
  let count = 0;
  for (const f of SYNC_FIELDS) {
    if (ex[f] === undefined) continue;
    const matchWeb = sameFieldValue(f, ex[f], webFieldValue(trip, f));
    const matchBase = trip._base[f] !== undefined && sameFieldValue(f, ex[f], trip._base[f]);
    if (matchWeb || matchBase) count++;
  }
  return count;
}

function allSyncFieldsMatchWebOrBase(ex, trip) {
  let checked = 0;
  for (const f of SYNC_FIELDS) {
    if (ex[f] === undefined) continue;
    checked++;
    const matchWeb = sameFieldValue(f, ex[f], webFieldValue(trip, f));
    const matchBase = trip._base[f] !== undefined && sameFieldValue(f, ex[f], trip._base[f]);
    if (!matchWeb && !matchBase) return false;
  }
  return checked > 0;
}

function bothContEmpty(ex, trip) {
  if (normMatchText(ex.container_number)) return false;
  const webEmpty = !normMatchText(trip.container_number);
  const baseEmpty = trip._base.container_number !== undefined && !normMatchText(trip._base.container_number);
  return webEmpty || baseEmpty;
}

function cuocMatches(ex, trip) {
  if (ex.cuoc_goc === undefined) return false;
  if (sameFieldValue('cuoc_goc', ex.cuoc_goc, webFieldValue(trip, 'cuoc_goc'))) return true;
  if (trip._base.cuoc_goc !== undefined && sameFieldValue('cuoc_goc', ex.cuoc_goc, trip._base.cuoc_goc)) return true;
  return false;
}

function normStt(val) {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  if (!s) return '';
  const n = Number(s);
  return Number.isInteger(n) && n > 0 ? String(n) : s.toUpperCase();
}

function sameStt(row, trip) {
  const a = normStt(row.stt_source ?? row.stt);
  const b = normStt(trip.stt_source);
  return Boolean(a && b && a === b);
}

function sameSourceRow(row, trip) {
  return row.source_row != null && trip.source_row != null && Number(row.source_row) === Number(trip.source_row);
}

function rowDist(row, trip) {
  if (row.source_row == null || trip.source_row == null) return 1e9;
  return Math.abs(Number(row.source_row) - Number(trip.source_row));
}

function compareTuples(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return -1;
    if (a[i] > b[i]) return 1;
  }
  return 0;
}

// Cùng dòng hoặc STT nhưng cả số cont lẫn cước đều khác: có thể là chuyến khác ghi vào chỗ cũ, để lượt nghi hỏi.
function maybeReplaced(ex, trip) {
  if (cuocMatches(ex, trip)) return false;
  const web = normMatchText(trip.container_number) || normMatchText(trip._base.container_number);
  return Boolean(web && normMatchText(ex.container_number) && !partMatches(ex, trip, 'container_number'));
}

// Ghép cặp tối ưu tham lam cho một lượt (hoàn tất toàn bộ sheet trước khi sang lượt kế).
function runPass(rowEntries, candidates, unmatchedRowIdxs, matchedTripIds, rowMatch, scorer) {
  const pairs = [];
  for (const rowIdx of unmatchedRowIdxs) {
    const entry = rowEntries[rowIdx];
    for (const trip of candidates) {
      if (matchedTripIds.has(trip.id)) continue;
      const score = scorer(entry, trip);
      if (score) {
        pairs.push({ rowIdx, trip, score });
      }
    }
  }
  pairs.sort((x, y) => compareTuples(x.score, y.score) || x.rowIdx - y.rowIdx || String(x.trip.id).localeCompare(String(y.trip.id)));
  for (const p of pairs) {
    if (!unmatchedRowIdxs.has(p.rowIdx) || matchedTripIds.has(p.trip.id)) continue;
    unmatchedRowIdxs.delete(p.rowIdx);
    matchedTripIds.add(p.trip.id);
    rowMatch.set(p.rowIdx, p.trip);
  }
}

// ============================================================
// TỔNG HỢP SỐ LIỆU (YÊU CẦU 8)
// ============================================================

function emptyTotals() {
  return {
    cuoc_goc: 0,
    cuoc_ra: 0,
    tien_duong: 0,
    nang_ha: 0,
    other_costs: 0,
    dau_liters: 0,
    phoi: 0,
  };
}

function addExcelTotals(acc, ex) {
  acc.cuoc_goc += toIntVnd(ex.cuoc_goc ?? 0);
  acc.cuoc_ra += toIntVnd(ex.cuoc_ra ?? 0);
  acc.tien_duong += toIntVnd(ex.tien_duong ?? 0);
  acc.nang_ha += toIntVnd(ex.lift_on_fee ?? 0) + toIntVnd(ex.lift_off_fee ?? 0);
  acc.other_costs += toIntVnd(ex.other_costs ?? 0);
  acc.dau_liters += Number(ex.dau_liters ?? 0) || 0;
  acc.phoi += toIntVnd(ex.phoi ?? 0);
}

function addWebTotals(acc, trip) {
  acc.cuoc_goc += toIntVnd(trip.cuoc_goc ?? 0);
  acc.cuoc_ra += toIntVnd(trip.cuoc_ra ?? 0);
  acc.tien_duong += toIntVnd(trip.tien_duong ?? 0);
  acc.nang_ha += toIntVnd(trip.lift_on_fee ?? 0) + toIntVnd(trip.lift_off_fee ?? 0);
  acc.other_costs += toIntVnd(trip.other_costs ?? 0);
  acc.dau_liters += Number(trip.dau_liters ?? 0) || 0;
  acc.phoi += toIntVnd(trip.phoi_total_advance ?? 0);
}

function finalizeTotals(acc) {
  acc.dau_liters = Math.round(acc.dau_liters * 1000) / 1000;
  return acc;
}

// ============================================================
// planSheet(parsed, options) — DÙNG CHO CẢ PREVIEW VÀ APPLY
// ============================================================

export function planSheet(parsed, { choices = {}, webContext = null, fileCatalog = null } = {}) {
  const ctx = webContext || loadWebContext();
  const seenFile = fileCatalog || cloneFileCatalog(null);

  const sheet = normText(parsed.sheet || parsed.sheet_name || '');
  const month = parsed.month || excelMonthService.getAccountingMonth({ source_sheet: sheet });
  const sheetLocked = Boolean(month && isPeriodLocked(month));

  // 1. Sao chép dòng để không làm biến đổi bản lưu trong kho tạm; chuẩn hóa tên theo yêu cầu 4.
  const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
  const missingColumns = new Map(); // tên cột → các chuyến giữ nguyên vì file không còn cột đó
  const rowEntries = rawRows.map((orig, idx) => {
    const row = {
      ...orig,
      source_row: orig.source_row ?? (idx + 1),
      issues: Array.isArray(orig.issues) ? orig.issues.map(i => ({ ...i })) : [],
    };

    // Chuẩn hóa tên khách hàng
    const custRes = canonicalizeTextEntity(
      row.customer_name,
      ctx.catalog.customers,
      seenFile.customers,
      'customer_name',
      'khách',
      parsed,
      row
    );
    row.customer_name = custRes.value;
    if (custRes.issue) row.issues.push(custRes.issue);

    // Chuẩn hóa tên tuyến (chỉ khác cách viết thì gom về một tên, không nhắc vì quá nhiều)
    const routeRes = canonicalizeTextEntity(
      row.route_name,
      ctx.catalog.routes,
      seenFile.routes,
      'route_name',
      'tuyến',
      parsed,
      row
    );
    row.route_name = routeRes.value;

    // Chuẩn hóa biển số xe
    row.vehicle_plate = canonicalizePlate(row.vehicle_plate, ctx.catalog.plates);

    const exRaw = syncValues(row) || {};
    const excelVals = {};
    for (const f of ALL_BASE_FIELDS) {
      if (exRaw[f] !== undefined) {
        excelVals[f] = normalizeSyncValue(f, exRaw[f]);
      }
    }
    if (excelVals.customer_name !== undefined) excelVals.customer_name = row.customer_name;
    if (excelVals.route_name !== undefined) excelVals.route_name = row.route_name;
    if (excelVals.vehicle_plate !== undefined) excelVals.vehicle_plate = row.vehicle_plate;

    const key = `${sheet}#${row.source_row}`;
    return { idx, key, row, excelVals };
  });

  // 2. Tập ứng viên trên web
  const sameSheetTrips = ctx.allTrips.filter(t => t._sheetTrimmed === sheet ||
    (month && t.source_type === 'EXCEL' && t._sheetTrimmed && t._accountingMonth === month));
  const sameSheetIdSet = new Set(sameSheetTrips.map(t => t.id));
  const otherTrips = ctx.allTrips.filter(t => {
    if (sameSheetIdSet.has(t.id)) return false;
    // Chuyến nhập tay cùng tháng hoặc chuyến thuộc sheet khác
    if (t.source_type !== 'EXCEL' || !t._sheetTrimmed) {
      return !month || t._accountingMonth === month;
    }
    return true;
  });

  const unmatchedRowIdxs = new Set(rowEntries.map((_, i) => i));
  const matchedTripIds = new Set();
  const rowMatch = new Map();

  // Lượt 0: cùng sheet, mọi trường đồng bộ trùng khít web hoặc mốc; ưu tiên gần số dòng nhất.
  runPass(rowEntries, sameSheetTrips, unmatchedRowIdxs, matchedTripIds, rowMatch, (entry, trip) => {
    if (!allSyncFieldsMatchWebOrBase(entry.excelVals, trip)) return null;
    return [rowDist(entry.row, trip)];
  });

  // Cước có thể đã sửa. Giữ chuyến trùng cả 5 phần trước khi xét vị trí.
  runPass(rowEntries, sameSheetTrips, unmatchedRowIdxs, matchedTripIds, rowMatch, (entry, trip) => {
    if (!MATCH_PARTS.every(part => partMatches(entry.excelVals, trip, part))) return null;
    return [-countMatchingSyncFields(entry.excelVals, trip), rowDist(entry.row, trip)];
  });

  // Lượt a: cùng sheet, trùng ngày, khách, tuyến, cont (hoặc cùng trống) và cước.
  runPass(rowEntries, sameSheetTrips, unmatchedRowIdxs, matchedTripIds, rowMatch, (entry, trip) => {
    const ex = entry.excelVals;
    if (!partMatches(ex, trip, 'trip_date')) return null;
    if (!partMatches(ex, trip, 'customer_name')) return null;
    if (!partMatches(ex, trip, 'route_name')) return null;
    if (!partMatches(ex, trip, 'container_number') && !bothContEmpty(ex, trip)) return null;
    if (!cuocMatches(ex, trip)) return null;
    return [
      -countMatchingSyncFields(ex, trip),
      sameSourceRow(entry.row, trip) ? 0 : 1,
      sameStt(entry.row, trip) ? 0 : 1,
      rowDist(entry.row, trip),
    ];
  });

  // Lượt b: cùng sheet, cùng STT nguồn, trùng từ 3 phần.
  runPass(rowEntries, sameSheetTrips, unmatchedRowIdxs, matchedTripIds, rowMatch, (entry, trip) => {
    if (!sameStt(entry.row, trip)) return null;
    if (maybeReplaced(entry.excelVals, trip)) return null;
    const parts = countMatchingParts(entry.excelVals, trip);
    if (parts < 3) return null;
    return [
      -parts,
      -countMatchingSyncFields(entry.excelVals, trip),
      sameSourceRow(entry.row, trip) ? 0 : 1,
      rowDist(entry.row, trip),
    ];
  });

  // Lượt c: cùng sheet, cùng source_row, trùng từ 3 phần.
  runPass(rowEntries, sameSheetTrips, unmatchedRowIdxs, matchedTripIds, rowMatch, (entry, trip) => {
    if (!sameSourceRow(entry.row, trip)) return null;
    if (maybeReplaced(entry.excelVals, trip)) return null;
    const parts = countMatchingParts(entry.excelVals, trip);
    if (parts < 3) return null;
    return [-parts, -countMatchingSyncFields(entry.excelVals, trip)];
  });

  // Lượt d: cùng sheet, cont không trống và trùng, cùng ngày hoặc cùng cả khách và tuyến.
  runPass(rowEntries, sameSheetTrips, unmatchedRowIdxs, matchedTripIds, rowMatch, (entry, trip) => {
    const ex = entry.excelVals;
    if (!normMatchText(ex.container_number)) return null;
    if (!partMatches(ex, trip, 'container_number')) return null;
    const dateOk = partMatches(ex, trip, 'trip_date');
    const custRouteOk = partMatches(ex, trip, 'customer_name') && partMatches(ex, trip, 'route_name');
    if (!dateOk && !custRouteOk) return null;
    return [
      -countMatchingParts(ex, trip),
      -countMatchingSyncFields(ex, trip),
      sameSourceRow(entry.row, trip) ? 0 : 1,
      sameStt(entry.row, trip) ? 0 : 1,
      rowDist(entry.row, trip),
    ];
  });

  // Lượt e: chuyến nhập tay hoặc sheet khác: trùng ngày, khách, tuyến và cont không trống.
  runPass(rowEntries, otherTrips, unmatchedRowIdxs, matchedTripIds, rowMatch, (entry, trip) => {
    const ex = entry.excelVals;
    if (!normMatchText(ex.container_number)) return null;
    if (!partMatches(ex, trip, 'trip_date')) return null;
    if (!partMatches(ex, trip, 'customer_name')) return null;
    if (!partMatches(ex, trip, 'route_name')) return null;
    if (!partMatches(ex, trip, 'container_number')) return null;
    return [
      trip.source_type !== 'EXCEL' ? 0 : 1,
      -countMatchingSyncFields(ex, trip),
      rowDist(entry.row, trip),
    ];
  });

  // Lượt nghi: dòng chưa ghép mà giống một chuyến chưa ghép trên web. Chèn dòng làm lệch STT rồi sửa số cont hoặc cước
  // thì không lượt nào ở trên nhận ra; tự thêm sẽ nhân đôi chuyến nên phải hỏi (MAIN, 31/12/2026).
  const suspectMatch = new Map();
  const suspectTrips = [...sameSheetTrips, ...otherTrips.filter(t => t.source_type !== 'EXCEL' && !t.is_cancelled)];
  const suspectScore = (entry, trip) => {
    const parts = countMatchingParts(entry.excelVals, trip);
    const inSheet = sameSheetIdSet.has(trip.id);
    const samePos = inSheet && (sameStt(entry.row, trip) || sameSourceRow(entry.row, trip));
    const sameDate = partMatches(entry.excelVals, trip, 'trip_date');
    if (!(parts >= 3 && (inSheet || sameDate)) && !(parts === 2 && samePos)) return null;
    return [-parts, sameDate ? 0 : 1, -countMatchingSyncFields(entry.excelVals, trip), samePos ? 0 : 1, rowDist(entry.row, trip)];
  };
  const suspectRows = new Set(unmatchedRowIdxs);
  runPass(rowEntries, suspectTrips, suspectRows, new Set(matchedTripIds), suspectMatch, suspectScore);
  // Dòng còn lại mà cùng ngày với một chuyến đang nghi thì cũng hỏi: chưa biết dòng nào mới là chuyến cũ.
  for (const rowIdx of suspectRows) {
    let best = null;
    for (const trip of suspectTrips) {
      if (matchedTripIds.has(trip.id)) continue;
      const score = suspectScore(rowEntries[rowIdx], trip);
      if (score && score[1] === 0 && (!best || compareTuples(score, best.score) < 0)) best = { trip, score };
    }
    if (best) suspectMatch.set(rowIdx, best.trip);
  }

  // 3. Đánh giá từng dòng: suspect / NEW / CANCELLED / CHANGED / CONFLICT / HELD / SAME / LOCKED
  const counts = { new: 0, changed: 0, same: 0, held: 0, conflict: 0, cancelled: 0, locked: 0, missing: 0 };
  const excelTotals = emptyTotals();
  const webTotals = emptyTotals();
  const phoiNew = { count: 0, amount: 0 };
  const phoiAsk = { count: 0, amount: 0 };

  const versions = new Map();
  const items = [];
  const rowsToAdd = [];
  const tripsToUpdate = [];
  const phoiToCreate = [];
  const baseUpdates = [];
  const applyErrors = [];

  for (const entry of rowEntries) {
    const { idx, key, row, excelVals } = entry;
    addExcelTotals(excelTotals, excelVals);

    const rowChoice = (choices && typeof choices === 'object' && choices[key]) || {};
    const loiFields = new Set(row.issues.filter(i => i.level === 'LOI' && i.field).map(i => i.field));
    for (const field of row.invalid_fields || []) loiFields.add(field);
    const rowDateLocked = Boolean(row.trip_date && isPeriodLocked(String(row.trip_date).slice(0, 10)));

    let matchedTrip = rowMatch.get(idx) || null;
    let suspect = null;

    // Nếu chưa ghép: có chuyến trên web giống nhiều phần thì hỏi "chuyến cũ hay mới", không tự thêm.
    if (!matchedTrip) {
      let bestSuspect = suspectMatch.get(idx) || null;
      if (bestSuspect && matchedTripIds.has(bestSuspect.id)) {
        if (rowChoice.suspect === 'SAME') {
          // Hai dòng cùng nhận một chuyến cũ: giữ dòng sau lại, không thêm.
          row.issues.push({
            level: 'LOI', field: 'duplicate', cell: null, header: 'TRÙNG CHUYẾN', value: `Dòng ${row.source_row}`,
            message: `Dòng ${row.source_row} được chọn là chuyến cũ đã ghép với dòng khác. Kiểm lại hai dòng này.`, suggest: null,
          });
        }
        bestSuspect = null;
      }
      if (bestSuspect) {
        if (rowChoice.suspect === 'SAME') {
          matchedTrip = bestSuspect;
          matchedTripIds.add(bestSuspect.id);
          rowMatch.set(idx, bestSuspect);
        } else if (rowChoice.suspect !== 'NEW') {
          versions.set(bestSuspect.id, bestSuspect._version);
          suspect = { trip_id: bestSuspect.id, label: makeTripLabel(bestSuspect) };
          const isLocked = sheetLocked || rowDateLocked;
          const kind = isLocked ? 'LOCKED' : 'HELD';
          counts[kind.toLowerCase()]++;
          items.push({
            key,
            sheet,
            row: row.source_row,
            stt: row.stt_source ?? row.stt ?? null,
            kind,
            label: makeRowLabel(row, excelVals),
            issues: row.issues,
            changes: [],
            conflicts: [],
            suspect,
          });
          continue;
        }
      }
    }

    // Không ghép được với chuyến nào → NEW (hoặc HELD nếu có LOI, hoặc LOCKED nếu tháng khóa)
    if (!matchedTrip) {
      const isLocked = sheetLocked || rowDateLocked;
      let kind;
      if (isLocked) {
        kind = 'LOCKED';
      } else if (row.issues.some(i => i.level === 'LOI')) {
        kind = 'HELD';
      } else {
        kind = 'NEW';
        const exPhoi = toIntVnd(excelVals.phoi ?? 0);
        // Giữ ô gốc trong source_cells, nhưng mốc phơi chưa ghi là 0 để sau khi thêm sẽ hỏi.
        const deferPhoi = parsed.combined_lift && exPhoi > 0;
        rowsToAdd.push(deferPhoi ? { ...row, phoi_advance_amount: 0 } : row);
        if (exPhoi > 0 && !deferPhoi) {
          phoiNew.count += 1;
          phoiNew.amount += exPhoi;
        }
      }
      counts[kind.toLowerCase()]++;
      items.push({
        key,
        sheet,
        row: row.source_row,
        stt: row.stt_source ?? row.stt ?? null,
        kind,
        label: makeRowLabel(row, excelVals),
        issues: row.issues,
        changes: [],
        conflicts: [],
        suspect: null,
      });
      continue;
    }

    // Ghép với chuyến đã hủy → CANCELLED, không thêm lại, không cộng vào tổng web.
    if (matchedTrip.is_cancelled) {
      counts.cancelled++;
      items.push({
        key,
        sheet,
        row: row.source_row,
        stt: row.stt_source ?? row.stt ?? null,
        kind: 'CANCELLED',
        label: makeRowLabel(row, excelVals),
        issues: row.issues,
        changes: [],
        conflicts: [],
        suspect: null,
      });
      continue;
    }

    // Ghép với chuyến web đang hoạt động
    versions.set(matchedTrip.id, matchedTrip._version);
    addWebTotals(webTotals, matchedTrip);
    for (const issue of row.issues) {
      if (issue.level !== 'LOI' || !SYNC_FIELDS.includes(issue.field) || !Number.isFinite(issue.value)) continue;
      if (sameFieldValue(issue.field, issue.value, webFieldValue(matchedTrip, issue.field))) {
        issue.web_same = true;
      }
    }
    // Tên trong Excel không đổi so với web thì không nhắc lại chuyện viết khác ở mỗi lần đưa file.
    row.issues = row.issues.filter(i => !(i.naming && sameFieldValue(i.field, excelVals[i.field], webFieldValue(matchedTrip, i.field))));

    const tripLocked = Boolean(
      sheetLocked ||
      rowDateLocked ||
      matchedTrip._isLocked ||
      isPeriodLocked(matchedTrip._accountingMonth) ||
      (matchedTrip.trip_date && isPeriodLocked(String(matchedTrip.trip_date).slice(0, 10)))
    );

    const changes = [];
    const conflicts = [];
    const updates = {};
    const unresolvedConflictFields = new Set();
    const missingColFields = new Set();

    // So từng trường trong 21 trường đồng bộ
    for (const f of SYNC_FIELDS) {
      const exVal = excelVals[f];
      if (exVal === undefined) continue;
      if (loiFields.has(f)) continue; // Chuyến đã có: chỉ bỏ qua ô bị LOI.

      const webVal = webFieldValue(matchedTrip, f);
      if (sameFieldValue(f, exVal, webVal)) continue;

      const baseVal = matchedTrip._base[f];
      const cell = cellForField(parsed, row, f);
      const label = FIELD_LABELS[f] || f;

      // Excel không đổi so với lần nhập trước: số trên web là do sửa tay, giữ nguyên, không hỏi.
      if (baseVal !== undefined && sameFieldValue(f, exVal, baseVal)) continue;

      // File lần này không còn cột đó: giữ số trên web, chỉ báo khi lần trước cột từng có dữ liệu.
      if (columnMissing(parsed.col_map, f, exVal, webVal) ||
          (f === 'lift_on_fee' && !parsed.col_map?.lift_on_fee_col && !row.numeric_lift_on) ||
          (f === 'lift_off_fee' && !parsed.col_map?.lift_off_fee_col && !row.numeric_lift_off)) {
        missingColFields.add(f);
        const cot = COLUMN_NAMES[f] || label;
        if (baseVal !== undefined) missingColumns.set(cot, (missingColumns.get(cot) || new Set()).add(matchedTrip.id));
        continue;
      }

      let forceConflict = false;
      let conflictNote = '';

      // Không tự đổi hình thức tất toán hay đưa chuyến đã thu hoặc đối trừ về chưa thu.
      if (f === 'customer_payment_status' && switchesSettlement(webVal, exVal)) {
        forceConflict = true;
        conflictNote = 'Đổi giữa tiền đã thu và đối trừ. Cần xác nhận lại khoản thanh toán.';
      } else if (f === 'customer_payment_status' && SETTLED_STATUSES.has(webVal) && !SETTLED_STATUSES.has(exVal)) {
        forceConflict = true;
        conflictNote = 'Chuyến trên web đã thu hoặc đối trừ; Excel đang ghi chưa thu.';
      }

      // cuoc_goc đổi trên chuyến đã có tiền thu hoặc đối trừ luôn là CONFLICT.
      if (f === 'cuoc_goc') {
        const rec = toIntVnd(matchedTrip.received_amount || 0);
        const off = toIntVnd(matchedTrip.offset_amount || 0);
        if (rec > 0 || off > 0) {
          forceConflict = true;
          const parts = [];
          if (rec > 0) parts.push(`đã thu ${rec.toLocaleString('vi-VN')} đ`);
          if (off > 0) parts.push(`đã đối trừ ${off.toLocaleString('vi-VN')} đ`);
          conflictNote = `Chuyến ${parts.join(', ')}.`;
        }
      }

      // Ô cước bị xóa trắng trên chuyến đang có cước: luôn hỏi, không tự đưa về 0.
      if (f === 'cuoc_goc' && toIntVnd(exVal) === 0 && toIntVnd(webVal) > 0) {
        forceConflict = true;
        conflictNote = conflictNote || 'Ô cước vào trong Excel đang trống hoặc bằng 0.';
      }

      let isConflict = forceConflict;
      let isAutoUpdate = false;

      if (!forceConflict) {
        if (baseVal === undefined && matchedTrip.source_type !== 'EXCEL' && !String(f).endsWith('_status') && (webVal === '' || webVal === 0)) {
          // Chuyến nhập tay, ô trên web chưa ai điền: lấy theo Excel.
          isAutoUpdate = true;
        } else if (baseVal === undefined) {
          isConflict = true;
          conflictNote = 'Chưa có mốc lần nhập trước nên không xác định được bên nào sửa mới hơn.';
        } else if (sameFieldValue(f, webVal, baseVal)) {
          // Web giống mốc lần nhập trước → Excel đã sửa → tự cập nhật theo Excel.
          isAutoUpdate = true;
        } else {
          // Cả 3 khác nhau → CONFLICT.
          isConflict = true;
          conflictNote = 'Cả web và Excel đều đã thay đổi so với lần nhập trước.';
        }
      }

      if (isAutoUpdate) {
        changes.push({ field: f, label, from: webVal, to: exVal, cell });
        updates[f] = exVal;
        continue;
      }

      if (isConflict) {
        const choice = rowChoice[f];
        if (choice === 'EXCEL') {
          changes.push({ field: f, label, from: webVal, to: exVal, cell });
          updates[f] = exVal;
        } else if (choice === 'WEB') {
          // Người dùng chọn giữ web → không ghi web, sẽ cập nhật excel_base để lần sau không hỏi lại.
        } else {
          unresolvedConflictFields.add(f);
          conflicts.push({ field: f, label, web: webVal, excel: exVal, cell, note: conflictNote });
        }
      }
    }

    // Quy tắc phụ khi cập nhật cước / thanh toán / cước ra
    const oldCuoc = toIntVnd(matchedTrip.cuoc_goc || 0);
    const oldReceived = toIntVnd(matchedTrip.received_amount || 0);
    const oldOffset = toIntVnd(matchedTrip.offset_amount || 0);
    const nextStatus = updates.customer_payment_status ?? webFieldValue(matchedTrip, 'customer_payment_status');

    if (switchesSettlement(matchedTrip.customer_payment_status, nextStatus)) {
      const amount = updates.cuoc_goc ?? oldCuoc;
      updates.received_amount = nextStatus === 'DOI_TRU' ? 0 : amount;
      updates.offset_amount = nextStatus === 'DOI_TRU' ? amount : 0;
    } else if (Object.hasOwn(updates, 'cuoc_goc') && (oldReceived > 0 || oldOffset > 0)) {
      const newCuoc = toIntVnd(updates.cuoc_goc);
      if (['CHUA_TT', 'X'].includes(nextStatus)) {
        // Giữa hai ký hiệu còn nợ, vẫn phải giữ phần đã thu và đối trừ.
        if (!SETTLED_STATUSES.has(matchedTrip.customer_payment_status) && oldReceived + oldOffset > newCuoc) {
          applyErrors.push(`Chuyến ${tripDisplayText(matchedTrip, matchedTrip.id)}: tiền đã thu và đối trừ vượt cước mới.`);
        }
      } else if (oldReceived >= oldCuoc && oldCuoc > 0 && oldOffset === 0 && ['DA_TT', 'TUOI'].includes(nextStatus)) {
        // Trước đó đã thu đủ và Excel vẫn ghi đã thu → tiền thu bằng cước mới.
        updates.received_amount = newCuoc;
      } else if (oldOffset >= oldCuoc && oldCuoc > 0 && oldReceived === 0 && nextStatus === 'DOI_TRU') {
        updates.offset_amount = newCuoc;
      } else {
        // Thu một phần: giữ nguyên số đã thu/đối trừ; vượt cước mới thì báo lỗi.
        if (oldReceived + oldOffset > newCuoc) {
          applyErrors.push(
            `Chuyến ${tripDisplayText(matchedTrip, matchedTrip.id)}: đã thu/đối trừ ${(oldReceived + oldOffset).toLocaleString('vi-VN')} đ, vượt quá cước mới ${newCuoc.toLocaleString('vi-VN')} đ.`
          );
        }
      }
    }

    // Không làm mất offset_amount đã có khi đổi trạng thái thanh toán từ chưa thu sang DA_TT/TUOI
    if (
      Object.hasOwn(updates, 'customer_payment_status') &&
      ['DA_TT', 'TUOI'].includes(updates.customer_payment_status) &&
      oldOffset > 0 &&
      !Object.hasOwn(updates, 'offset_amount')
    ) {
      const targetCuoc = Object.hasOwn(updates, 'cuoc_goc') ? toIntVnd(updates.cuoc_goc) : oldCuoc;
      updates.offset_amount = oldOffset;
      if (!Object.hasOwn(updates, 'received_amount')) {
        updates.received_amount = Math.max(0, targetCuoc - oldOffset);
      }
    }

    // cuoc_ra đổi mà nhà xe đã trả đủ thì sub_paid_amount = cước ra mới.
    if (Object.hasOwn(updates, 'cuoc_ra')) {
      const oldCuocRa = toIntVnd(matchedTrip.cuoc_ra || 0);
      const oldSubPaid = toIntVnd(matchedTrip.sub_paid_amount || 0);
      const newCuocRa = toIntVnd(updates.cuoc_ra);
      const nextSubStatus = updates.subcontractor_payment_status ?? webFieldValue(matchedTrip, 'subcontractor_payment_status');
      if (nextSubStatus === 'DA_TT' && (oldSubPaid >= oldCuocRa && (oldCuocRa > 0 || matchedTrip.subcontractor_payment_status === 'DA_TT'))) {
        updates.sub_paid_amount = newCuocRa;
      }
    }

    // Xử lý tiền phơi (phoi) cho chuyến đã có
    let phoiCreateSpec = null;
    if (excelVals.phoi !== undefined && !loiFields.has('phoi') && !columnMissing(parsed.col_map, 'phoi', excelVals.phoi)) {
      const exPhoi = Math.max(0, toIntVnd(excelVals.phoi || 0));
      const financialAdvances = (matchedTrip.phoi_advances || []).filter(
        a => !a.is_non_financial_note && toIntVnd(a.advance_amount) > 0
      );
      const webPhoiTotal = toIntVnd(matchedTrip.phoi_total_advance || 0);
      const hasWebPhoi = financialAdvances.length > 0 || webPhoiTotal > 0;
      const basePhoi = matchedTrip._base.phoi;
      const phoiCell = cellForField(parsed, row, 'phoi');

      if (!hasWebPhoi) {
        if (exPhoi > 0) {
          const alreadyKeptWeb = basePhoi !== undefined && toIntVnd(basePhoi) === exPhoi;
          if (!alreadyKeptWeb) {
            const phoiChoice = rowChoice.phoi;
            if (phoiChoice === 'EXCEL') {
              changes.push({ field: 'phoi', label: FIELD_LABELS.phoi, from: 0, to: exPhoi, cell: phoiCell });
              phoiCreateSpec = {
                trip_id: matchedTrip.id,
                customer_name: updates.customer_name || matchedTrip.customer_name,
                advance_amount: exPhoi,
                advance_date: updates.trip_date || matchedTrip.trip_date,
              };
            } else if (phoiChoice === 'WEB') {
              // Người dùng chọn giữ web → không tạo khoản phơi, lưu mốc excel_base.phoi.
            } else {
              unresolvedConflictFields.add('phoi');
              conflicts.push({
                field: 'phoi',
                label: FIELD_LABELS.phoi,
                web: 0,
                excel: exPhoi,
                cell: phoiCell,
                note: '',
              });
              phoiAsk.count += 1;
              phoiAsk.amount += exPhoi;
            }
          }
        }
      } else if (exPhoi !== webPhoiTotal) {
        // Chuyến đã có khoản phơi mà khác số thì chỉ NHAC.
        row.issues.push({
          level: 'NHAC',
          field: 'phoi',
          cell: phoiCell,
          header: 'PHƠI',
          value: exPhoi,
          message: `Tiền phơi trên Excel (${exPhoi.toLocaleString('vi-VN')} đ) khác web (${webPhoiTotal.toLocaleString('vi-VN')} đ); kiểm lại mục Tiền phơi trả hộ.`,
          suggest: null,
        });
      }
    }

    let kind = conflicts.length > 0 ? 'CONFLICT' : changes.length > 0 ? 'CHANGED' : 'SAME';
    if (tripLocked && kind !== 'SAME') {
      kind = 'LOCKED';
    }

    counts[kind.toLowerCase()]++;

    if (!tripLocked) {
      if (Object.keys(updates).length > 0) {
        tripsToUpdate.push({
          id: matchedTrip.id,
          values: updates,
          version: matchedTrip._version,
        });
      }
      if (phoiCreateSpec) {
        phoiToCreate.push(phoiCreateSpec);
      }

      // Tính mốc excel_base mới: giữ mốc cũ cho trường còn CONFLICT chưa chọn hoặc bị LOI.
      const nextBase = { ...(matchedTrip._base || {}) };
      for (const f of ALL_BASE_FIELDS) {
        if (excelVals[f] === undefined) continue;
        if (unresolvedConflictFields.has(f) || loiFields.has(f) || missingColFields.has(f)) continue;
        nextBase[f] = excelVals[f];
      }
      if (!sameBaseObject(matchedTrip._base, nextBase)) {
        baseUpdates.push({ tripId: matchedTrip.id, nextBase });
      }
    }

    // items bỏ qua dòng SAME không có issue.
    if (kind !== 'SAME' || row.issues.length > 0) {
      items.push({
        key,
        sheet,
        row: row.source_row,
        stt: row.stt_source ?? row.stt ?? null,
        kind,
        label: makeRowLabel(row, excelVals),
        issues: row.issues,
        changes,
        conflicts,
        suspect: null,
      });
    }
  }

  // 4. Chuyến web cùng sheet (chưa hủy) không ghép được → MISSING, chỉ báo.
  // Chuyến đang được hỏi "cũ hay mới" thì không báo thêm là mất khỏi file.
  const askedTripIds = new Set(items.map(i => i.suspect?.trip_id).filter(Boolean));
  for (const trip of sameSheetTrips) {
    if (trip.is_cancelled) continue;
    if (matchedTripIds.has(trip.id)) continue;
    addWebTotals(webTotals, trip);
    if (askedTripIds.has(trip.id)) continue;
    counts.missing++;
    items.push({
      key: `${sheet}#web:${trip.id}`,
      sheet,
      row: trip.source_row ?? null,
      stt: trip.stt_source ?? null,
      kind: 'MISSING',
      label: makeTripLabel(trip),
      issues: [],
      changes: [],
      conflicts: [],
      suspect: null,
    });
  }

  finalizeTotals(excelTotals);
  finalizeTotals(webTotals);

  // 5. Phanh xác nhận (needs_confirm)
  const webTripCount = sameSheetTrips.filter(t => !t.is_cancelled).length;
  const changedThreshold = Math.max(10, webTripCount * 0.2);
  const missingThreshold = Math.max(5, webTripCount * 0.2);
  const confirmReasons = [];
  if (counts.changed > changedThreshold) {
    confirmReasons.push(`Có ${counts.changed} chuyến thay đổi (vượt ngưỡng ${Math.round(changedThreshold)} chuyến)`);
  }
  if (counts.missing > missingThreshold) {
    confirmReasons.push(`Có ${counts.missing} chuyến trên web không thấy trong file (vượt ngưỡng ${Math.round(missingThreshold)} chuyến)`);
  }
  const needs_confirm = confirmReasons.length > 0;
  const confirm_reason = needs_confirm ? confirmReasons.join('; ') : null;

  // 6. Đối chiếu tổng cuối file (nếu phần A đọc được)
  let file_total = null;
  if (parsed.file_total && parsed.file_total.value !== undefined && parsed.file_total.value !== null) {
    const val = toIntVnd(parsed.file_total.value);
    file_total = {
      cell: parsed.file_total.cell || null,
      value: val,
      diff: excelTotals.cuoc_goc - val,
    };
  }

  const sheet_plan = {
    sheet,
    month,
    rows: rawRows.length,
    counts,
    totals: {
      excel: excelTotals,
      web: webTotals,
    },
    needs_confirm,
    confirm_reason,
    phoi_new: phoiNew,
    phoi_ask: phoiAsk,
    file_total,
    missing_columns: [...missingColumns].map(([label, ids]) => ({ label, count: ids.size })),
  };

  return {
    sheet_plan,
    items,
    versions,
    actions: {
      rowsToAdd,
      tripsToUpdate,
      phoiToCreate,
      baseUpdates,
      applyErrors,
    },
  };
}

// ============================================================
// 1. PREVIEW: ĐỌC MỌI SHEET THÁNG VÀ LẬP KẾ HOẠCH
// ============================================================

export async function previewSync({ buffer, filename, user }) {
  const workbook = await readUploadedWorkbook(buffer, filename, { sync: true });
  const { months = [], skipped = [] } = ExcelImportService.listMonthSheets(workbook);

  const parsedSheets = [];
  const bad_sheets = [];
  for (const m of months) {
    const parsed = ExcelImportService.parseSheetForSync({
      workbook,
      buffer,
      filename,
      sheetName: m.name,
    });
    const sheetTrimmed = normText(parsed.sheet || m.sheet || m.name);
    const thieu = Object.keys(REQUIRED_COLUMNS).filter(k => !parsed.col_map?.[k]).map(k => REQUIRED_COLUMNS[k]);
    if (thieu.length && parsed.rows?.length) {
      bad_sheets.push({ sheet: sheetTrimmed, missing: thieu });
      await yieldImmediate();
      continue;
    }
    parsedSheets.push({
      name: m.name,
      sheet: sheetTrimmed,
      month: parsed.month || m.month,
      parsed: {
        ...parsed,
        sheet: sheetTrimmed,
        month: parsed.month || m.month,
      },
    });
    // Nhả event loop sau mỗi sheet để máy chủ không bị treo.
    await yieldImmediate();
  }

  const webContext = loadWebContext();
  const fileCatalog = cloneFileCatalog(null);

  const sheets = [];
  const items = [];
  const source_only = [];
  const unknown = [];

  for (const entry of parsedSheets) {
    const planned = planSheet(entry.parsed, { webContext, fileCatalog });
    entry.versions = planned.versions;
    sheets.push(planned.sheet_plan);
    items.push(...planned.items);
    for (const s of entry.parsed.source_only || []) {
      source_only.push({ sheet: entry.sheet, ...s });
    }
    for (const u of entry.parsed.unknown || []) {
      unknown.push({ sheet: entry.sheet, ...u });
    }
  }

  const plan_id = storePlan({
    owner: user.username,
    filename,
    sheets: parsedSheets,
    skipped_sheets: skipped,
  });

  return {
    plan_id,
    filename,
    sheets,
    bad_sheets,
    items,
    source_only,
    unknown,
    skipped_sheets: skipped,
  };
}

// ============================================================
// 2. APPLY: GHI MỘT SHEET TRONG MỘT TRANSACTION + KIỂM SAU GHI
// ============================================================

function buildPriorFileCatalog(plan, targetSheetTrimmed) {
  const webContext = loadWebContext();
  const fileCatalog = cloneFileCatalog(null);
  for (const s of plan.sheets) {
    if (s.sheet === targetSheetTrimmed) break;
    for (const r of s.parsed.rows || []) {
      const c = canonicalizeTextEntity(r.customer_name, webContext.catalog.customers, fileCatalog.customers, 'customer_name', 'khách', s.parsed, r);
      const rt = canonicalizeTextEntity(r.route_name, webContext.catalog.routes, fileCatalog.routes, 'route_name', 'tuyến', s.parsed, r);
      void c;
      void rt;
    }
  }
  return { webContext, fileCatalog };
}

export function runBatches(owner, runId) {
  return db.prepare(`
    SELECT id AS batch_id, sheet_name AS sheet FROM import_batches
    WHERE status = 'ACTIVE' AND created_by = ?
      AND CASE WHEN json_valid(notes) THEN json_extract(notes, '$.sync.run_id') END = ?
    ORDER BY rowid
  `).all(owner, runId);
}

// Lưu phản hồi cùng giao dịch với đợt nhập. Gửi lại sau mất mạng có thể dùng khóa HTTP khác.
export function applySync(input) {
  const { user, plan_id, sheet, attempt_id } = input;
  const key = typeof attempt_id === 'string' && attempt_id
    ? JSON.stringify(['excel/sync', user.username, plan_id, normText(sheet), attempt_id]) : null;
  return db.transaction(() => {
    if (key) {
      const cached = db.prepare('SELECT response FROM write_requests WHERE id = ?').get(key);
      if (cached) {
        const result = JSON.parse(cached.response);
        return { ...result, run_batches: runBatches(user.username, result.run_id) };
      }
    }
    const result = applySheet(input);
    if (key) {
      db.prepare('INSERT INTO write_requests (id,body_hash,status,response,created_at) VALUES (?,?,?,?,?)')
        .run(key, 'excel/sync', 200, JSON.stringify(result), new Date().toISOString());
    }
    return result;
  })();
}

function applySheet({ plan_id, sheet, run_id, confirm = false, choices = {}, user, ipAddress = null }) {
  const plan = requirePlan(plan_id, user.username);
  const sheetTrimmed = normText(sheet);
  if (!sheetTrimmed) {
    const err = new Error('Thiếu tên sheet cần áp dụng.');
    err.status = 400;
    throw err;
  }

  const sheetEntry = plan.sheets.find(s => s.sheet === sheetTrimmed || normText(s.name) === sheetTrimmed);
  if (!sheetEntry) {
    const err = new Error(`Không tìm thấy sheet "${sheetTrimmed}" trong bản xem trước.`);
    err.status = 400;
    throw err;
  }

  const effectiveRunId = normText(run_id) || randomUUID();
  const { webContext, fileCatalog } = buildPriorFileCatalog(plan, sheetEntry.sheet);
  const planned = planSheet(sheetEntry.parsed, { choices, webContext, fileCatalog: cloneFileCatalog(fileCatalog) });

  const { rowsToAdd, tripsToUpdate, phoiToCreate, baseUpdates, applyErrors } = planned.actions;
  const writeIds = new Set([
    ...tripsToUpdate.map(t => t.id),
    ...phoiToCreate.map(p => p.trip_id),
    ...baseUpdates.map(b => b.tripId),
  ]);
  // Chỉ so những chuyến sắp ghi với bản cuối đã trả cho đúng tháng này.
  if ([...writeIds].some(id => sheetEntry.versions.get(id) !== planned.versions.get(id))) {
    const fresh = planSheet(sheetEntry.parsed, { webContext, fileCatalog: cloneFileCatalog(fileCatalog) });
    sheetEntry.versions = fresh.versions;
    throw Object.assign(new Error('Số trên web vừa đổi. Bạn xem lại rồi chọn lại.'), {
      status: 409, code: 'STALE', data: { sheet_plan: fresh.sheet_plan, items: fresh.items },
    });
  }

  if (planned.sheet_plan.needs_confirm && confirm !== true) {
    const err = new Error(planned.sheet_plan.confirm_reason || 'Thay đổi quá lớn, cần xác nhận trước khi ghi.');
    err.status = 409;
    err.code = 'NEED_CONFIRM';
    throw err;
  }

  if (applyErrors.length > 0) {
    const err = new Error(applyErrors[0]);
    err.status = 400;
    throw err;
  }

  const hasAnythingToWrite =
    rowsToAdd.length > 0 ||
    tripsToUpdate.length > 0 ||
    phoiToCreate.length > 0 ||
    baseUpdates.length > 0;

  const addedIds = [];
  let batchId = null;
  let added = 0;
  let updated = 0;

  if (hasAnythingToWrite) {
    db.transaction(() => {
      const historyIds = [];
      const advanceIds = [];
      const baseBefore = [];
      const tripBefore = [];
      const hasOverlay = db.prepare("SELECT 1 FROM director_records WHERE entity='trips' AND record_id=?");

      assertPeriodOpen(sheetEntry.month);
      for (const t of webContext.allTrips) {
        if (!writeIds.has(t.id)) continue;
        assertPeriodOpen(t._accountingMonth);
        assertPeriodOpen(t.trip_date);
        // Lần sửa đầu tiên có thể tạo lớp phủ, còn tạo phơi cũng đổi updated_at.
        if (t._dbTrip) {
          tripBefore.push([t.id, t._dbTrip.updated_at, t._dbTrip.eir_paid_status, !!hasOverlay.get(t.id)]);
        }
      }

      // 1. Thêm chuyến mới không có LOI
      if (rowsToAdd.length > 0) {
        const commitRes = ExcelImportService.commitImport({
          rows: rowsToAdd,
          filename: plan.filename,
          sheetName: sheetEntry.sheet,
          user,
          ipAddress,
          confirmDuplicates: true,
          skipFileCheck: true,
        });
        batchId = commitRes.batch_id || null;
        added = commitRes.inserted_count || 0;
        addedIds.push(...commitRes.trip_ids);
      }

      // 2. Cập nhật các chuyến đã có
      if (tripsToUpdate.length > 0) {
        const reason = `Nhập Excel ${plan.filename} ${sheetEntry.sheet}`;
        const saved = saveTripsBatch(tripsToUpdate, user, reason);
        for (const s of saved) historyIds.push(s.history_id);
      }

      // 3. Tạo khoản tiền phơi cho chuyến đã có khi người dùng chọn EXCEL
      for (const p of phoiToCreate) {
        const adv = createEirAdvance({
          trip_id: p.trip_id,
          customer_name: p.customer_name,
          advance_amount: p.advance_amount,
          advance_date: p.advance_date,
          payment_term_type: 'CHUA_DAT',
          notes: `Nhập Excel ${plan.filename} ${sheetEntry.sheet}`,
          actor: user?.username || 'SYSTEM',
        });
        advanceIds.push(adv.id);
      }

      // 4. Cập nhật raw_data.excel_base cho mọi chuyến đã ghép có mốc thay đổi (giữ nguyên batch_id và khóa khác)
      const selectRawStmt = db.prepare('SELECT raw_data FROM trips WHERE id = ?');
      const updateRawStmt = db.prepare('UPDATE trips SET raw_data = ? WHERE id = ?');
      for (const { tripId, nextBase } of baseUpdates) {
        const row = selectRawStmt.get(tripId);
        if (!row) continue;
        let rawObj = {};
        if (row.raw_data) {
          try {
            const parsedRaw = JSON.parse(row.raw_data);
            if (parsedRaw && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)) {
              rawObj = parsedRaw;
            }
          } catch (_) {}
        }
        const prevBase = Object.hasOwn(rawObj, 'excel_base') ? rawObj.excel_base : null;
        if (prevBase !== null && sameBaseObject(prevBase, nextBase)) continue;
        baseBefore.push([tripId, prevBase]);
        rawObj.excel_base = nextBase;
        updateRawStmt.run(JSON.stringify(rawObj), tripId);
      }

      const updatedTripIds = new Set([
        ...tripsToUpdate.map(x => x.id),
        ...phoiToCreate.map(x => x.trip_id),
      ]);
      updated = updatedTripIds.size;

      // Nếu thực tế không phát sinh ghi nào (vd: baseUpdates đều trùng) thì không tạo đợt.
      if (added === 0 && updated === 0 && advanceIds.length === 0 && baseBefore.length === 0) {
        batchId = null;
        return;
      }

      const syncMeta = {
        run_id: effectiveRunId,
        added,
        updated,
        history_ids: historyIds,
        advance_ids: advanceIds,
        base_before: baseBefore,
        trip_before: tripBefore,
      };

      // 5. Ghi thông tin đợt nhập trong import_batches
      if (batchId) {
        const batchRow = db.prepare('SELECT notes FROM import_batches WHERE id = ?').get(batchId);
        let notesObj = {};
        try {
          notesObj = batchRow?.notes ? JSON.parse(batchRow.notes) : {};
        } catch (_) {
          notesObj = {};
        }
        notesObj.sync = syncMeta;
        db.prepare('UPDATE import_batches SET notes = ? WHERE id = ?').run(JSON.stringify(notesObj), batchId);
      } else {
        batchId = randomUUID();
        const now = new Date().toISOString();
        db.prepare(`
          INSERT INTO import_batches (
            id, batch_name, file_name, sheet_name, total_rows, total_revenue, total_cost, created_by, status, notes, created_at
          ) VALUES (?, ?, ?, ?, 0, 0, 0, ?, 'ACTIVE', ?, ?)
        `).run(
          batchId,
          `Cập nhật Excel ${plan.filename || 'dữ liệu'} (${updated} cuốc)`,
          plan.filename || null,
          sheetEntry.sheet,
          user?.username || 'SYSTEM',
          JSON.stringify({ sync: syncMeta }),
          now
        );
      }
    })();

    invalidateExcelMonthCache();
    if (tripsToUpdate.length === 0 && rowsToAdd.length === 0 && phoiToCreate.length > 0) {
      try {
        broadcastPLUpdate('DIRECTOR_DATA_SAVED', `Cập nhật phơi Excel ${plan.filename} ${sheetEntry.sheet}`);
      } catch (_) {}
    }
  }

  // Kiểm sau ghi: planSheet lại với dữ liệu web mới nhất.
  const afterCtx = buildPriorFileCatalog(plan, sheetEntry.sheet);
  const afterPlan = planSheet(sheetEntry.parsed, {
    webContext: afterCtx.webContext,
    fileCatalog: cloneFileCatalog(afterCtx.fileCatalog),
  });

  const touched = new Set([...writeIds, ...addedIds]);
  const afterVersions = afterCtx.webContext.allTrips.filter(t => touched.has(t.id)).map(t => [t.id, t._version]);
  if (batchId) {
    db.prepare("UPDATE import_batches SET notes=json_set(notes,'$.sync.trip_versions',json(?)) WHERE id=?")
      .run(JSON.stringify(afterVersions), batchId);
  }
  sheetEntry.versions = afterPlan.versions;
  // Không lấy phiên bản đọc thầm của tháng khác. Chỉ chuyển tiếp chính các thay đổi của lần ghi này.
  for (const sibling of plan.sheets) {
    if (sibling === sheetEntry) continue;
    for (const [id, version] of afterVersions) sibling.versions.set(id, version);
  }

  const matched = afterPlan.sheet_plan.counts.new === 0 && afterPlan.sheet_plan.counts.changed === 0;
  const skipped = Math.max(0, planned.sheet_plan.rows - added - updated);

  return {
    run_id: effectiveRunId,
    run_batches: runBatches(user.username, effectiveRunId),
    batch_id: batchId,
    sheet: sheetEntry.sheet,
    added,
    updated,
    skipped,
    sheet_plan: afterPlan.sheet_plan,
    items: afterPlan.items,
    matched,
  };
}

// ============================================================
// 3. UNDO: HOÀN TÁC ĐỢT ĐỒNG BỘ TRONG MỘT TRANSACTION (YÊU CẦU 7)
// ============================================================

function findLaterSyncChanges(batchId, batchRowid) {
  const touched = new Set();
  const rolledBackHistory = new Set();
  const laterBatches = db.prepare(
    "SELECT status, notes FROM import_batches WHERE status IN ('ACTIVE','ROLLED_BACK') AND id != ? AND rowid > ?"
  ).all(batchId, batchRowid);
  for (const lb of laterBatches) {
    let notes = null;
    try { notes = lb.notes ? JSON.parse(lb.notes) : null; } catch (_) {}
    const sync = notes?.sync;
    if (!sync) continue;
    if (lb.status === 'ROLLED_BACK') {
      for (const id of sync.history_ids || []) rolledBackHistory.add(id);
      for (const id of sync.undo_history_ids || []) rolledBackHistory.add(id);
      continue;
    }
    for (const [id] of sync.trip_versions || []) touched.add(id);
    for (const entry of sync.base_before || []) {
      if (Array.isArray(entry) && entry[0]) touched.add(String(entry[0]));
    }
    for (const hid of sync.history_ids || []) {
      const h = db.prepare('SELECT record_id FROM director_history WHERE id = ?').get(hid);
      if (h?.record_id) touched.add(String(h.record_id));
    }
    for (const advId of sync.advance_ids || []) {
      const a = db.prepare('SELECT trip_id FROM eir_advances WHERE id = ?').get(advId);
      if (a?.trip_id) touched.add(String(a.trip_id));
    }
  }
  return { touched, rolledBackHistory };
}

function undoConflict(message) {
  throw Object.assign(new Error(message), { status: 409 });
}

// Dù đợt nhập cũ chưa lưu phiên bản, phải chứng minh được phơi còn nguyên từ lúc tạo.
function checkImportedAdvance(adv, trip, hasVersion, added) {
  const history = db.prepare('SELECT action,new_values FROM eir_advance_history WHERE advance_id=?').all(adv.id);
  const refunds = db.prepare('SELECT * FROM eir_refunds WHERE advance_id=?').all(adv.id);
  let initial;
  try { initial = JSON.parse(history[0]?.new_values); } catch (_) {}
  const autoRefund = added && initial?.payment_term_type === 'TUOI' && adv.advance_amount > 0;
  const intact = autoRefund
    ? refunds.length === 1 && refunds[0].is_tuoi && refunds[0].status === 'ACTIVE' &&
      refunds[0].refund_amount === adv.advance_amount && refunds[0].refund_date === adv.advance_date &&
      refunds[0].created_at === adv.created_at && adv.refunded_amount === adv.advance_amount
    : refunds.length === 0 && !adv.refunded_amount;
  if (!intact || history.length !== 1 || history[0].action !== 'CREATE_ADVANCE' ||
      initial?.advance_amount !== adv.advance_amount || initial.advance_date !== adv.advance_date ||
      initial.payment_term_type !== adv.payment_term_type || adv.updated_at !== adv.created_at) {
    undoConflict(`Phơi của chuyến ${trip.trip_code} đã thay đổi hoặc thiếu lịch sử đối chiếu.`);
  }
  if (!hasVersion && !added) {
    const later = db.prepare('SELECT 1 FROM director_history WHERE record_id=? AND created_at>? LIMIT 1')
      .get(trip.id, adv.created_at);
    if (trip.updated_at !== adv.created_at || later || adv.payment_term_type !== 'CHUA_DAT' ||
        adv.reference_code || adv.due_date || adv.is_non_financial_note) {
      undoConflict(`Không xác minh được trạng thái chuyến ${trip.trip_code} sau khi tạo phơi.`);
    }
  }
}

export function undoSync({ batchId, user }) {
  if (!batchId || typeof batchId !== 'string') {
    const err = new Error('Thiếu mã đợt nhập (batch_id).');
    err.status = 400;
    throw err;
  }

  let removed = 0;
  let restored = 0;

  try {
    db.transaction(() => {
      const batch = db.prepare('SELECT rowid AS _rowid, * FROM import_batches WHERE id = ?').get(batchId);
      if (!batch) {
        const err = new Error(`Không tìm thấy đợt nhập: ${batchId}`);
        err.status = 404;
        throw err;
      }
      if (batch.status === 'ROLLED_BACK') {
        const err = new Error(`Đợt nhập ${batchId} đã được hoàn tác trước đó.`);
        err.status = 409;
        throw err;
      }

      let batchNotes = {};
      try { batchNotes = batch.notes ? JSON.parse(batch.notes) : {}; } catch (_) { batchNotes = {}; }
      const syncMeta = batchNotes.sync || null;
      const historyIds = Array.isArray(syncMeta?.history_ids) ? syncMeta.history_ids : [];
      const advanceIds = Array.isArray(syncMeta?.advance_ids) ? syncMeta.advance_ids : [];
      const baseBefore = Array.isArray(syncMeta?.base_before) ? syncMeta.base_before : [];

      // 1. Kiểm khóa sổ tháng của đợt
      if (batch.sheet_name) {
        const sheetMonth = excelMonthService.getAccountingMonth({ source_sheet: batch.sheet_name });
        if (sheetMonth) assertPeriodOpen(sheetMonth);
      }

      const { touched: laterTouchedTripIds, rolledBackHistory } = findLaterSyncChanges(batchId, batch._rowid);
      const addedTrips = db.prepare('SELECT * FROM trips WHERE raw_data LIKE ?')
        .all(`%${batchId}%`)
        .filter(t => {
          try { return JSON.parse(t.raw_data)?.batch_id === batchId; } catch { return false; }
        });
      const versions = new Map(syncMeta?.trip_versions || []);
      const tripIds = new Set([...versions.keys(), ...addedTrips.map(t => t.id), ...baseBefore.map(b => b[0])]);
      for (const id of historyIds) {
        const h = db.prepare('SELECT record_id FROM director_history WHERE id=?').get(id);
        if (h) tripIds.add(h.record_id);
      }
      for (const id of advanceIds) {
        const adv = db.prepare('SELECT trip_id FROM eir_advances WHERE id=?').get(id);
        if (adv) tripIds.add(adv.trip_id);
      }
      // Ưu tiên 423, kể cả lần hoàn đã hủy ở tháng khác.
      for (const id of tripIds) {
        const trip = db.prepare('SELECT * FROM trips WHERE id=?').get(id);
        if (trip) {
          assertPeriodOpen(excelMonthService.getAccountingMonth(trip));
          assertTripDocumentsOpen(trip);
        }
      }
      if (versions.size) {
        invalidateExcelMonthCache();
        const live = new Map(listEntity('trips').map(t => [t.id, t._version]));
        for (const [id, version] of versions) {
          if (!version || live.get(id) !== version || laterTouchedTripIds.has(id)) {
            const trip = db.prepare('SELECT * FROM trips WHERE id=?').get(id);
            undoConflict(`Chuyến ${tripDisplayText(trip, id)} hoặc khoản phơi của chuyến đã được sửa sau đợt nhập.`);
          }
        }
      }
      for (const trip of addedTrips) {
        const advances = db.prepare('SELECT * FROM eir_advances WHERE trip_id=?').all(trip.id);
        if (!versions.has(trip.id)) {
          const raw = JSON.parse(trip.raw_data);
          const expected = raw.phoi_advance_amount || raw.phoi_raw_source_value ? 1 : 0;
          if (advances.length !== expected || (expected && advances[0].advance_amount !== raw.phoi_advance_amount)) {
            undoConflict(`Không đối chiếu được phơi của chuyến ${trip.trip_code} với dữ liệu gốc.`);
          }
        }
        for (const adv of advances) checkImportedAdvance(adv, trip, versions.has(trip.id), true);
      }

      // 2. Kiểm và xóa các khoản phơi do đợt này tạo (trước khi kiểm version chuyến để không lệch version nếu cùng chuyến vừa cập nhật vừa tạo phơi; mọi lỗi sau đó sẽ tự rollback).
      const deletedAdvanceTripIds = new Set();
      for (const advId of advanceIds) {
        const adv = db.prepare('SELECT * FROM eir_advances WHERE id = ?').get(advId);
        if (!adv) {
          const err = new Error(`Không thể hoàn tác: một khoản tiền phơi của đợt nhập đã bị sửa hoặc xóa trước đó.`);
          err.status = 409;
          throw err;
        }
        const tripRow = db.prepare('SELECT * FROM trips WHERE id = ?').get(adv.trip_id);
        if (!tripRow) undoConflict('Không còn chuyến gốc của khoản phơi.');
        checkImportedAdvance(adv, tripRow, versions.has(tripRow.id), false);
        db.prepare('DELETE FROM eir_advance_history WHERE advance_id = ?').run(advId);
        db.prepare('DELETE FROM eir_advances WHERE id = ?').run(advId);

        const remainingFinancial = db.prepare(
          'SELECT 1 FROM eir_advances WHERE trip_id = ? AND is_non_financial_note = 0 AND advance_amount > 0 LIMIT 1'
        ).get(adv.trip_id);
        if (!remainingFinancial) {
          db.prepare("UPDATE trips SET eir_paid_status = 'CHUA_TT' WHERE id = ?").run(adv.trip_id);
        }
        deletedAdvanceTripIds.add(String(adv.trip_id));
      }

      // 3. Kiểm mọi history cập nhật của đợt: chưa hoàn tác, không khóa sổ, version hiện tại đúng after_version.
      invalidateExcelMonthCache();
      const currentById = new Map(listEntity('trips').map(t => [t.id, t]));
      const allowedFields = new Set(entities.trips.fields.map(f => f.key));
      const restoreItems = [];

      for (const hid of historyIds) {
        const h = db.prepare('SELECT * FROM director_history WHERE id = ?').get(hid);
        if (!h) {
          const err = new Error(`Không tìm thấy lịch sử cập nhật [${hid}] của đợt nhập.`);
          err.status = 409;
          throw err;
        }
        const current = currentById.get(h.record_id);
        const dbTrip = db.prepare('SELECT * FROM trips WHERE id = ?').get(h.record_id);
        const label = tripDisplayText(current || dbTrip, h.record_id);

        if (h.is_undone) {
          const err = new Error(`Chuyến ${label} đã được hoàn tác trước đó.`);
          err.status = 409;
          throw err;
        }

        let payload = null;
        try { payload = JSON.parse(h.after_value || 'null'); } catch (_) {}
        if (!payload || payload.format !== COMPACT_HISTORY_FORMAT || payload.kind !== 'update') {
          const err = new Error(`Lịch sử cập nhật của chuyến ${label} không hợp lệ để hoàn tác.`);
          err.status = 400;
          throw err;
        }

        const entries = Object.entries(payload.changes || {});
        if (entries.some(([k, pair]) => !allowedFields.has(k) || !Array.isArray(pair) || pair.length !== 2)) {
          const err = new Error(`Dữ liệu lịch sử của chuyến ${label} không hợp lệ.`);
          err.status = 400;
          throw err;
        }
        const restoredValues = Object.fromEntries(entries.map(([k, pair]) => [k, pair[0]]));

        // Kiểm khóa sổ (423)
        if (dbTrip?.is_locked) {
          const err = new Error(`Chuyến ${label} đã bị khóa sổ; không thể hoàn tác.`);
          err.status = 423;
          throw err;
        }
        for (const d of [current?.trip_date, dbTrip?.trip_date, restoredValues.trip_date, payload.identity?.trip_date]) {
          if (d && isPeriodLocked(String(d).slice(0, 10))) {
            const err = new Error(`Kỳ kế toán tháng ${String(d).slice(0, 7)} đã bị khóa sổ; không thể hoàn tác chuyến ${label}.`);
            err.status = 423;
            throw err;
          }
        }

        if (!current) {
          const err = new Error(`Chuyến ${label} không còn tồn tại hoặc đã bị hủy sau đợt nhập này.`);
          err.status = 409;
          throw err;
        }
        if (!payload.after_version || current._version !== payload.after_version) {
          const err = new Error(`Chuyến ${label} đã bị sửa tay hoặc bị đợt nhập sau đè lên. Không thể hoàn tác đợt nhập này.`);
          err.status = 409;
          throw err;
        }

        // Đổi lại trạng thái sẽ tính lại tiền; số tiền không đổi trong đợt này thì gửi kèm để giữ nguyên.
        if (restoredValues.customer_payment_status !== undefined) {
          restoredValues.received_amount ??= current.received_amount ?? 0;
          restoredValues.offset_amount ??= current.offset_amount ?? 0;
        }
        if (restoredValues.subcontractor_payment_status !== undefined) {
          restoredValues.sub_paid_amount ??= current.sub_paid_amount ?? 0;
        }

        restoreItems.push({
          id: h.record_id,
          values: restoredValues,
          version: payload.after_version,
        });
      }

      // 4. Kiểm các chuyến do đợt này THÊM: không khóa sổ, chưa sửa tay, chưa có đợt sau đụng vào.
      for (const trip of addedTrips) {
        assertTripDocumentsOpen(trip);
        const label = tripDisplayText(trip, trip.id);

        const hasManualRefund = db.prepare(`
          SELECT 1 FROM eir_refunds r
          INNER JOIN eir_advances a ON r.advance_id = a.id
          WHERE a.trip_id = ? AND r.status = 'ACTIVE' AND r.is_tuoi = 0
          LIMIT 1
        `).get(trip.id);
        if (hasManualRefund) {
          const err = new Error(`Không thể hoàn tác: chuyến ${label} đã phát sinh giao dịch hoàn tiền phơi.`);
          err.status = 409;
          throw err;
        }

        // Đã so phiên bản và kiểm đợt còn hiệu lực ở bước 1. Chỉ bỏ qua đúng
        // các mã lịch sử của lần nhập đã gỡ và của chính thao tác gỡ đó.
        const verified = versions.has(trip.id);
        const hasHistory = db.prepare('SELECT id FROM director_history WHERE record_id=?').all(trip.id)
          .some(h => !verified || !rolledBackHistory.has(h.id));
        const legacyModified = !verified && (
          Object.hasOwn(JSON.parse(trip.raw_data), 'excel_base') || laterTouchedTripIds.has(trip.id) ||
          trip.updated_at !== trip.created_at ||
          db.prepare("SELECT 1 FROM director_records WHERE entity='trips' AND record_id=?").get(trip.id)
        );
        const hasTripAdvance = Boolean(db.prepare('SELECT 1 FROM trip_advances WHERE trip_id = ? LIMIT 1').get(trip.id));
        const hasEditedExpense = Boolean(db.prepare('SELECT 1 FROM expenses WHERE trip_id = ? AND (source_component IS NULL OR updated_at <> created_at) LIMIT 1').get(trip.id));

        if (legacyModified || hasHistory || hasTripAdvance || hasEditedExpense) {
          const err = new Error(`Không thể hoàn tác: chuyến ${label} (do đợt này thêm) đã bị sửa tay hoặc bị đợt nhập sau tác động.`);
          err.status = 409;
          throw err;
        }
      }

      // Kiểm khóa sổ và đụng độ đợt sau cho các chuyến chỉ đổi excel_base (vd: chọn WEB)
      for (const entry of baseBefore) {
        if (!Array.isArray(entry) || !entry[0]) continue;
        const tripId = String(entry[0]);
        const dbTrip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
        if (!dbTrip) continue;
        const label = tripDisplayText(dbTrip, tripId);
        if (dbTrip.is_locked || (dbTrip.trip_date && isPeriodLocked(dbTrip.trip_date))) {
          const err = new Error(`Kỳ kế toán hoặc chuyến ${label} đã bị khóa sổ; không thể hoàn tác.`);
          err.status = 423;
          throw err;
        }
        if (laterTouchedTripIds.has(tripId)) {
          const err = new Error(`Chuyến ${label} đã bị đợt nhập sau tác động; không thể hoàn tác đợt nhập này.`);
          err.status = 409;
          throw err;
        }
      }

      // 5. Trả giá trị cũ bằng saveTripsBatch và đánh dấu is_undone như undoCompactHistory
      const now = new Date().toISOString();
      if (restoreItems.length > 0) {
        const saved = saveTripsBatch(restoreItems, user, `Hoàn tác đợt nhập Excel ${batch.file_name || batchId}`);
        syncMeta.undo_history_ids = saved.map(s => s.history_id);
        const markUndone = db.prepare('UPDATE director_history SET is_undone = 1, undone_at = ?, undone_by = ? WHERE id = ?');
        for (const hid of historyIds) {
          markUndone.run(now, user?.username || 'DIRECTOR', hid);
        }
      }

      const deleteOverlay = db.prepare("DELETE FROM director_records WHERE entity='trips' AND record_id=?");
      const restoreStamp = db.prepare('UPDATE trips SET updated_at=?, eir_paid_status=? WHERE id=?');
      for (const [id, updatedAt, eirStatus, hadOverlay] of syncMeta?.trip_before || []) {
        if (!versions.has(id)) continue;
        if (!hadOverlay) deleteOverlay.run(id);
        restoreStamp.run(updatedAt, eirStatus, id);
      }

      // 6. Trả excel_base cũ trong raw_data
      const selectRawStmt = db.prepare('SELECT raw_data FROM trips WHERE id = ?');
      const updateRawStmt = db.prepare('UPDATE trips SET raw_data = ? WHERE id = ?');
      for (const entry of baseBefore) {
        if (!Array.isArray(entry) || !entry[0]) continue;
        const [tripId, prevBase] = entry;
        const row = selectRawStmt.get(tripId);
        if (!row) continue;
        let rawObj = {};
        try {
          const parsedRaw = row.raw_data ? JSON.parse(row.raw_data) : null;
          if (parsedRaw && typeof parsedRaw === 'object' && !Array.isArray(parsedRaw)) {
            rawObj = parsedRaw;
          }
        } catch (_) {}
        if (prevBase === null || prevBase === undefined) {
          delete rawObj.excel_base;
        } else {
          rawObj.excel_base = prevBase;
        }
        updateRawStmt.run(JSON.stringify(rawObj), tripId);
      }

      // 7. Chuyến đợt này thêm thì gọi rollbackBatch; đợt chỉ có cập nhật thì tự đổi status giống rollbackBatch.
      if (addedTrips.length > 0 || Number(batch.total_rows || 0) > 0) {
        // rollbackBatch dùng bộ chặn cũ (kể cả lịch sử đã gỡ) và không dọn director_records.
        // Chỉ thay bộ chặn đó khi toàn bộ chuyến thêm đã qua kiểm tra phiên bản và chứng từ.
        const verified = addedTrips.length > 0 && addedTrips.every(t => versions.has(t.id));
        for (const trip of addedTrips) deleteOverlay.run(trip.id);
        const rbRes = ExcelImportService.rollbackBatch({ batchId, user, force: verified });
        removed = rbRes.deleted_trips || 0;
        // Giữ lại khóa sync trong notes để /batches vẫn hiển thị đúng.
        if (syncMeta) {
          const afterRb = db.prepare('SELECT notes FROM import_batches WHERE id = ?').get(batchId);
          let notesObj = {};
          try { notesObj = afterRb?.notes ? JSON.parse(afterRb.notes) : {}; } catch (_) {}
          notesObj.sync = syncMeta;
          db.prepare('UPDATE import_batches SET notes = ? WHERE id = ?').run(JSON.stringify(notesObj), batchId);
        }
      } else {
        const nextNotes = {
          ...batchNotes,
          rolled_back_by: user?.username || 'DIRECTOR',
          rolled_back_at: now,
        };
        db.prepare("UPDATE import_batches SET status = 'ROLLED_BACK', notes = ? WHERE id = ?")
          .run(JSON.stringify(nextNotes), batchId);
      }

      restored = new Set([...restoreItems.map(x => x.id), ...deletedAdvanceTripIds]).size;
    })();
  } finally {
    invalidateExcelMonthCache();
  }

  try {
    broadcastPLUpdate('DIRECTOR_DATA_UNDONE', `Hoàn tác đợt nhập Excel [${batchId}]`);
  } catch (_) {}

  return { removed, restored };
}
