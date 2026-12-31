/**
 * Pure Excel cell validation, money parsing/suggestion, status recognition,
 * and sync value extraction helpers. Does NOT import database.
 */

// SheetJS thay công thức XLSX thiếu <v> bằng số 0. Chỉ đánh dấu ô thật sự thiếu kết quả,
// không nhầm công thức có kết quả bằng 0. Không chuyển dữ liệu ZIP sang luồng chính.
export function markMissingFormulaResults(workbook) {
  const files = workbook.files;
  delete workbook.files;
  delete workbook.keys;
  delete workbook.cfb;
  const rels = files?.['xl/_rels/workbook.xml.rels']?.content?.toString('utf8');
  if (!rels) return;
  const targets = new Map();
  for (const [tag] of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId=["']([^"']+)["']/.exec(tag)?.[1];
    const target = /\bTarget=["']([^"']+)["']/.exec(tag)?.[1];
    if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : 'xl/' + target);
  }
  for (const meta of workbook.Workbook?.Sheets || []) {
    const sheet = workbook.Sheets[meta.name];
    const xml = files[targets.get(meta.id)]?.content?.toString('utf8');
    if (!sheet || !xml?.includes('<f')) continue;
    for (const [, address, content] of xml.matchAll(/<c\b[^>]*\br=["']([A-Z]+\d+)["'][^>]*>\s*(<f\b[\s\S]*?)<\/c>/g)) {
      if (/<v\b[^>]*>\s*[^<\s]/.test(content)) continue;
      const cell = sheet[address] ||= {};
      cell.f ||= /<f\b[^>]*>([^<]+)/.exec(content)?.[1] || '?';
      delete cell.v;
      delete cell.w;
    }
  }
}

const EXCEL_ERROR_CODES = {
  0: '#NULL!',
  7: '#DIV/0!',
  15: '#VALUE!',
  23: '#REF!',
  29: '#NAME?',
  36: '#NUM!',
  42: '#N/A',
};

export function foldVietnamese(text) {
  return String(text ?? '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/Đ/g, 'D')
    .replace(/\s+/g, ' ');
}

export function formatVnd(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? '');
  const sign = n < 0 ? '-' : '';
  const abs = Math.round(Math.abs(n));
  return sign + String(abs).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function excelErrorText(code) {
  if (typeof code === 'number' && code in EXCEL_ERROR_CODES) {
    return EXCEL_ERROR_CODES[code];
  }
  return String(code ?? '#ERROR!');
}

export function getVietnamTodayIso(referenceDate = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(referenceDate);
}

export function daysBetweenIso(fromIso, toIso) {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(fromIso || ''));
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(toIso || ''));
  if (!a || !b) return NaN;
  const t1 = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const t2 = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((t2 - t1) / 86400000);
}

/**
 * Parse a numeric Excel value (money or fuel liters).
 * Strips thousand grouping separators for money; treats comma as decimal for liters.
 * Preserves negative numbers so callers can flag them as LOI.
 */
export function parseExcelNumber(value, liters = false) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const text = String(value ?? '').trim();
  if (!text) return 0;
  if (liters) {
    const n = text.replace(/\s*(?:l|lít|lit)$/i, '');
    return /^-?\d+(?:[.,]\d+)?$/.test(n) ? Number(n.replace(',', '.')) : NaN;
  }
  const n = text.replace(/\s*(?:đ|₫|vnd|vnđ)$/i, '');
  if (/^-?\d{1,3}([.,\s])\d{3}(?:\1\d{3})*$/.test(n)) {
    return Number(n.replace(/[.,\s]/g, ''));
  }
  return /^-?\d+(?:\.\d+)?$/.test(n) ? Number(n) : NaN;
}

export function sumsOtherRows(formula, row) {
  if (!formula) return false;
  const source = formula.replace(/"[^"]*"|'(?:[^']|'')*'(?=\s*!)|[\w.]+(?=\s*!)/g, ' ');
  const tokens = /\b(?:SUM|SUBTOTAL|AGGREGATE)\s*\(|[()]|(!\s*)?(?<![\w.])\$?[A-Z]{1,3}\$?(\d*)(?:\s*:\s*\$?[A-Z]{1,3}\$?(\d*))?\b(?!\s*\()/gi;
  const stack = [];
  // Mỗi hàm tổng đếm ô riêng, kể cả khi có thêm ngoặc bên trong.
  for (const [token, sheet, first, last] of source.matchAll(tokens)) {
    if (token.endsWith('(')) {
      stack.push(token === '(' ? stack.at(-1) : { count: 0 });
    } else if (token === ')') {
      stack.pop();
    } else if (!sheet && stack.at(-1)) {
      if (last !== undefined) {
        if (!first || first !== last) return true;
      } else if (first && Number(first) !== row) {
        const sum = stack.at(-1);
        sum.count++;
        if (sum.count >= 2) return true;
      }
    }
  }
  return false;
}

/**
 * Read a SheetJS cell for money or fuel.
 * Detects formula errors (cell.t === 'e'), formulas without cached results,
 * negative values, and non-numeric text without turning #REF! into 23.
 */
export function readNumericCell(cell, { liters = false, row } = {}) {
  if (!cell) return { empty: true, value: 0, error: null, rawDisplay: '' };

  if (cell.t === 'e') {
    return {
      empty: false,
      value: 0,
      error: 'FORMULA_ERROR',
      rawDisplay: cell.w || excelErrorText(cell.v),
    };
  }

  if (cell.f && (cell.v === undefined || cell.v === null)) {
    return {
      empty: false,
      value: 0,
      error: 'FORMULA_NO_RESULT',
      rawDisplay: `=${cell.f}`,
    };
  }

  const rawVal = cell.v ?? cell.w;
  if (rawVal === undefined || rawVal === null || (typeof rawVal === 'string' && rawVal.trim() === '')) {
    return { empty: true, value: 0, error: null, rawDisplay: '' };
  }

  const parsed = parseExcelNumber(rawVal, liters);
  if (!Number.isFinite(parsed)) {
    return {
      empty: false,
      value: 0,
      error: 'TEXT',
      rawDisplay: String(rawVal).trim(),
    };
  }

  if (parsed < 0) {
    return {
      empty: false,
      value: 0,
      error: 'NEGATIVE',
      rawDisplay: String(cell.w ?? rawVal).trim(),
      rawNumber: parsed,
    };
  }

  if (row != null && parsed > 0 && sumsOtherRows(cell.f, row)) {
    return {
      empty: false,
      value: 0,
      error: 'SUM_ROWS',
      rawDisplay: '=' + cell.f.trim().replace(/^=/, ''),
      rawNumber: parsed,
    };
  }

  return {
    empty: false,
    value: liters ? parsed : Math.round(parsed),
    error: null,
    rawDisplay: String(cell.w ?? rawVal).trim(),
    rawNumber: parsed,
  };
}

/**
 * Recognize "ĐÃ TT" / "ĐÃ THANH TOÁN" tolerant of accent typos and spacing:
 * e.g. DÃ TT, ĐẪ TT, ĐA TT, ĐÃTT, extra spaces.
 */
export function isDaThanhToan(text) {
  const folded = foldVietnamese(text);
  if (!folded) return false;
  if (folded.includes('DA THANH TOAN')) return true;
  return /(?:^|[^A-Z])DA\s*TT(?:$|[^A-Z])/.test(folded);
}

export function isDoiTru(text) {
  const folded = foldVietnamese(text);
  return Boolean(folded && folded.includes('DOI TRU'));
}

/**
 * Classify the "ĐÃ TT" (customer_paid) column cell.
 * Recognizes ĐỐI TRỪ, ĐÃ TT variants, and a self-noted margin equal to cuocGoc - cuocRa.
 */
export function classifyCustomerPaidCell(cell, cuocGoc = 0, cuocRa = 0) {
  if (!cell) return { status: 'CHUA_TT', understood: true, isMarginDiff: false, rawDisplay: '' };

  if (cell.t === 'e') {
    return {
      status: 'CHUA_TT',
      understood: false,
      isMarginDiff: false,
      rawDisplay: cell.w || excelErrorText(cell.v),
    };
  }

  if (cell.f && (cell.v === undefined || cell.v === null)) {
    return {
      status: 'CHUA_TT',
      understood: false,
      isMarginDiff: false,
      rawDisplay: `=${cell.f}`,
    };
  }

  const rawVal = cell.v ?? cell.w;
  if (rawVal === undefined || rawVal === null || (typeof rawVal === 'string' && rawVal.trim() === '')) {
    return { status: 'CHUA_TT', understood: true, isMarginDiff: false, rawDisplay: '' };
  }

  const rawDisplay = String(rawVal).trim();
  if (isDoiTru(rawDisplay)) {
    return { status: 'DOI_TRU', understood: true, isMarginDiff: false, rawDisplay };
  }
  if (isDaThanhToan(rawDisplay)) {
    return { status: 'DA_TT', understood: true, isMarginDiff: false, rawDisplay };
  }

  const num = parseExcelNumber(rawVal, false);
  if (Number.isFinite(num) && Math.round(num) === Math.round(cuocGoc) - Math.round(cuocRa)) {
    return { status: 'CHUA_TT', understood: true, isMarginDiff: true, rawDisplay: String(cell.w ?? rawVal).trim() };
  }

  return {
    status: 'CHUA_TT',
    understood: false,
    isMarginDiff: false,
    rawDisplay: String(cell.w ?? rawVal).trim(),
  };
}

/**
 * Check whether the "TƯƠI" (payment_timing / hạn) column text is a known valid term:
 * empty, X, contains TƯƠI/TUOI, CN, CÔNG NỢ, CHƯA, SAU, or "<number> NGÀY".
 */
export function isValidPaymentTiming(text) {
  const folded = foldVietnamese(text);
  if (!folded) return true;
  if (folded === 'X') return true;
  if (folded.includes('TUOI')) return true;
  if (/(^|\s)(CN|CONG NO)(\s|$|\d)/.test(folded)) return true;
  if (folded.includes('CHUA')) return true;
  if (folded.includes('SAU')) return true;
  if (/\d+\s*NGAY/.test(folded)) return true;
  return false;
}

function cleanTextForMoneyScan(text) {
  let s = foldVietnamese(text);
  // Strip dates like 22/6, 22/06/2026, 22-6, 22.06.2026
  s = s.replace(/(?:^|[^A-Z0-9])\d{1,2}\s*[/\-]\s*\d{1,2}(?:\s*[/\-]\s*\d{2,4})?(?=$|[^A-Z0-9])/g, ' ');
  s = s.replace(/(?:^|[^A-Z0-9])\d{1,2}\.\d{1,2}\.(?:20\d{2}|\d{2})(?=$|[^A-Z0-9])/g, ' ');
  // Strip credit day terms like "CN 90 NGAY", "90 NGAY", "CN 90"
  s = s.replace(/(?:^|[^A-Z0-9])(?:CN\s*)?\d+\s*NGAY(?=$|[^A-Z0-9])/g, ' ');
  s = s.replace(/(?:^|[^A-Z0-9])CN\s*\d+(?=$|[^A-Z0-9])/g, ' ');
  // Strip non-money counts like "1 CA XE", "2 CA", "2 LH"
  s = s.replace(/(?:^|[^A-Z0-9])\d{1,2}\s*CA(?:\s+XE)?(?=$|[^A-Z0-9])/g, ' ');
  s = s.replace(/(?:^|[^A-Z0-9])\d+\s+LH(?=$|[^A-Z0-9])/g, ' ');
  // Strip container sizes, container codes, and vehicle plates
  s = s.replace(/(?:^|[^A-Z0-9])(?:20|40|45)\s*(?:DC|HC|HQ|RF|FR|FT|FEET|')(?=$|[^A-Z0-9])/g, ' ');
  s = s.replace(/(?:^|[^A-Z0-9])[A-Z]{4}\d{6,7}(?=$|[^A-Z0-9])/g, ' ');
  s = s.replace(/(?:^|[^A-Z0-9])\d{2}[A-Z]\s*-?\s*\d{4,6}(?=$|[^A-Z0-9])/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

function parseKUnitNumber(rawNum) {
  if (/^\d{1,3}[.,]\d{3}$/.test(rawNum)) {
    return Number(rawNum.replace(/[.,]/g, ''));
  }
  return Number(rawNum.replace(',', '.'));
}

function extractMoneyCandidates(text) {
  let s = cleanTextForMoneyScan(text);
  if (!s) return [];
  const candidates = [];

  // 1a. Shorthand millions: "1tr2", "1tr25", "1tr500"
  s = s.replace(/(^|[^A-Z0-9])(\d+)\s*(?:TR|TRIEU)\s*(\d+)(?=$|[^A-Z0-9])/g, (_, pre, intPart, fracPart) => {
    const amount = Math.round((Number(intPart) + Number(`0.${fracPart}`)) * 1_000_000);
    if (amount > 0) candidates.push({ amount, confident: true });
    return `${pre} `;
  });

  // 1b. Millions: "2TR", "2 TRIỆU", "1,5tr", "1.5 triệu"
  s = s.replace(/(^|[^A-Z0-9])(\d+(?:[.,]\d+)?)\s*(?:TR|TRIEU)(?=$|[^A-Z0-9])/g, (_, pre, numStr) => {
    const amount = Math.round(Number(numStr.replace(',', '.')) * 1_000_000);
    if (amount > 0) candidates.push({ amount, confident: true });
    return `${pre} `;
  });

  // 2a. LH + number + k/nghìn: "LH400K"
  s = s.replace(/(^|[^A-Z0-9])LH(\d+(?:[.,]\d+)?)\s*(?:K|NGHIN|NGAN)(?=$|[^A-Z0-9])/g, (_, pre, numStr) => {
    const amount = Math.round(parseKUnitNumber(numStr) * 1_000);
    if (amount > 0) candidates.push({ amount, confident: true });
    return `${pre} `;
  });

  // 2b. Thousands: "500K", "400 nghìn", "350k"
  s = s.replace(/(^|[^A-Z0-9])(\d+(?:[.,]\d+)?)\s*(?:K|NGHIN|NGAN)(?=$|[^A-Z0-9])/g, (_, pre, numStr) => {
    const amount = Math.round(parseKUnitNumber(numStr) * 1_000);
    if (amount > 0) candidates.push({ amount, confident: true });
    return `${pre} `;
  });

  // 3. "LH" immediately followed by digits: "LH400" -> 400000
  s = s.replace(/(^|[^A-Z0-9])LH(\d+)(?=$|[^A-Z0-9])/g, (_, pre, numStr) => {
    const n = Number(numStr);
    if (n > 0) {
      const amount = n < 10_000 ? n * 1_000 : n;
      candidates.push({ amount, confident: n >= 10 });
    }
    return `${pre} `;
  });

  // 4. Formatted thousands: "500.000", "1,200,000"
  s = s.replace(/(^|[^A-Z0-9])(\d{1,3}(?:[.,]\d{3})+)(?=$|[^A-Z0-9])/g, (_, pre, numStr) => {
    const amount = Number(numStr.replace(/[.,]/g, ''));
    if (amount >= 100) candidates.push({ amount, confident: amount >= 1_000 });
    return `${pre} `;
  });

  // 5. Standalone integers >= 100
  s.replace(/(^|[^A-Z0-9.,])(\d{3,})(?=$|[^A-Z0-9.,])/g, (_, _pre, numStr) => {
    const n = Number(numStr);
    if (n >= 100) candidates.push({ amount: n, confident: n >= 10_000 });
    return '';
  });

  return candidates;
}

/**
 * Detect whether text in PHÁT SINH contains an embedded money amount
 * (number with k/K/tr/triệu/nghìn, "LH" followed directly by digits, or standalone number >= 100).
 */
export function hasMoneyInPhatSinhText(text) {
  return extractMoneyCandidates(text).length > 0;
}

/**
 * Best-effort suggested VND amount from an unparseable text cell.
 * Returns integer VND only when unambiguous; otherwise null.
 * NEVER auto-applied — display suggestion only.
 */
export function suggestMoney(text) {
  const candidates = extractMoneyCandidates(text);
  if (candidates.length === 1 && candidates[0].confident && candidates[0].amount > 0) {
    return Math.round(candidates[0].amount);
  }
  return null;
}

export function isSttHeader(header) {
  const fh = foldVietnamese(header);
  return fh === 'STT' || fh.startsWith('STT ');
}

export function isSourceOnlyHeader(header) {
  const fh = foldVietnamese(header);
  return (
    fh === 'NGAY TT' ||
    fh.includes('NGAY TT') ||
    fh.includes('NGAY THANH TOAN') ||
    fh.includes('HOA DON') ||
    fh.includes('BKS NGOAI') ||
    fh.includes('BIEN SO NGOAI')
  );
}

function pickOwn(obj, keys) {
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] !== undefined) {
      return { found: true, value: obj[k] };
    }
  }
  return { found: false, value: undefined };
}

function normStr(found, value) {
  if (!found) return undefined;
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s === '' ? null : s;
}

function normMoney(found, value) {
  if (!found) return undefined;
  if (value === null || value === undefined || value === '') return 0;
  const n = parseExcelNumber(value, false);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function normLiters(found, value) {
  if (!found) return undefined;
  if (value === null || value === undefined || value === '') return 0;
  const n = parseExcelNumber(value, true);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/**
 * Extract the 21 entities.trips sync keys plus `phoi` from either a freshly parsed row
 * or a legacy raw_data object stored in trips.
 * Keys missing from the source object remain `undefined` (unknown), distinct from null/0.
 */
export function syncValues(parsedRow) {
  let obj = parsedRow;
  if (typeof obj === 'string') {
    try {
      obj = JSON.parse(obj);
    } catch {
      obj = null;
    }
  }
  if (!obj || typeof obj !== 'object') {
    return {
      trip_date: undefined,
      customer_name: undefined,
      route_name: undefined,
      vehicle_plate: undefined,
      container_number: undefined,
      container_size: undefined,
      is_subcontractor: undefined,
      subcontractor_name: undefined,
      lift_on_location: undefined,
      lift_on_fee: undefined,
      lift_off_location: undefined,
      lift_off_fee: undefined,
      dau_liters: undefined,
      tien_duong: undefined,
      other_costs: undefined,
      cuoc_ra: undefined,
      cuoc_goc: undefined,
      customer_payment_status: undefined,
      subcontractor_payment_status: undefined,
      payment_terms: undefined,
      notes_r: undefined,
      phoi: undefined,
    };
  }

  const tripDate = pickOwn(obj, ['trip_date']);
  const customerName = pickOwn(obj, ['customer_name']);
  const routeName = pickOwn(obj, ['route_name']);
  const vehiclePlate = pickOwn(obj, ['vehicle_plate']);
  const containerNumber = pickOwn(obj, ['container_number']);
  const containerSize = pickOwn(obj, ['container_size', 'container_type_raw']);
  const isSub = pickOwn(obj, ['is_subcontractor']);
  const subName = pickOwn(obj, ['subcontractor_name']);
  const liftOnLoc = pickOwn(obj, ['lift_on_location', 'pickup_location']);
  const liftOnFee = pickOwn(obj, ['lift_on_fee', 'phi_nang']);
  const liftOffLoc = pickOwn(obj, ['lift_off_location', 'dropoff_location']);
  const liftOffFee = pickOwn(obj, ['lift_off_fee', 'phi_ha']);
  const dauLiters = pickOwn(obj, ['dau_liters', 'fuel_liters']);
  const tienDuong = pickOwn(obj, ['tien_duong', 'toll_fee']);
  const otherCosts = pickOwn(obj, ['other_costs', 'phat_sinh']);
  const cuocRa = pickOwn(obj, ['cuoc_ra', 'subcontractor_cost']);
  const cuocGoc = pickOwn(obj, ['cuoc_goc', 'base_revenue', 'trip_revenue', 'cuoc_vao']);
  const custPayStatus = pickOwn(obj, ['customer_payment_status']);
  const subPayStatus = pickOwn(obj, ['subcontractor_payment_status']);
  const paymentTerms = pickOwn(obj, ['payment_terms']);
  const notesR = pickOwn(obj, ['notes_r', 'notes']);
  const phoi = pickOwn(obj, ['phoi', 'phoi_advance_amount', 'tien_phoi', 'phoi_raw_source_value']);

  return {
    trip_date: normStr(tripDate.found, tripDate.value),
    customer_name: normStr(customerName.found, customerName.value),
    route_name: normStr(routeName.found, routeName.value),
    vehicle_plate: normStr(vehiclePlate.found, vehiclePlate.value),
    container_number: normStr(containerNumber.found, containerNumber.value),
    container_size: normStr(containerSize.found, containerSize.value),
    is_subcontractor: isSub.found ? (isSub.value ? 1 : 0) : undefined,
    subcontractor_name: normStr(subName.found, subName.value),
    lift_on_location: normStr(liftOnLoc.found, liftOnLoc.value),
    lift_on_fee: normMoney(liftOnFee.found, liftOnFee.value),
    lift_off_location: normStr(liftOffLoc.found, liftOffLoc.value),
    lift_off_fee: normMoney(liftOffFee.found, liftOffFee.value),
    dau_liters: normLiters(dauLiters.found, dauLiters.value),
    tien_duong: normMoney(tienDuong.found, tienDuong.value),
    other_costs: normMoney(otherCosts.found, otherCosts.value),
    cuoc_ra: normMoney(cuocRa.found, cuocRa.value),
    cuoc_goc: normMoney(cuocGoc.found, cuocGoc.value),
    customer_payment_status: custPayStatus.found ? (normStr(true, custPayStatus.value) || 'CHUA_TT') : undefined,
    subcontractor_payment_status: subPayStatus.found ? (normStr(true, subPayStatus.value) || 'CHUA_TT') : undefined,
    payment_terms: normStr(paymentTerms.found, paymentTerms.value),
    notes_r: normStr(notesR.found, notesR.value),
    phoi: normMoney(phoi.found, phoi.value),
  };
}
