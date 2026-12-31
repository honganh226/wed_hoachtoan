import { assertTripDocumentsOpen } from './periodLock.service.js';
/**
 * ============================================================
 * EXCEL IMPORT SERVICE - WED_HOACHTOAN
 * Chuẩn hóa luồng nhập bảng kê Excel theo chuẩn tháng 1.xlsx & mẫu mới
 * ============================================================
 * Nguyên tắc bất biến (AGENTS.md & CHUAN_NGHIEP_VU_EXCEL.md — Cập nhật 28/10/2026):
 * 1. Nhận diện linh hoạt theo tiêu đề cột (Header Detection) và cho phép ghép cột (Column Mapping).
 * 2. Hỗ trợ cả mẫu tháng 1.xlsx (18 cột A..R) và mẫu mới có thêm NÂNG, HẠ, PHƠI NÂNG HẠ, CÔNG NỢ, CN 30 NGÀY.
 * 3. Cước vào gốc là chưa VAT -> tính VAT 8%, Cước có VAT (x1,08), Khoản trừ 17% nội bộ, Cước sau trừ (x0,83).
 * 4. Cột NÂNG / HẠ: Nếu là chữ tên cảng/địa điểm -> lưu vào lift_on_location / lift_off_location; nếu là số tiền -> lưu vào lift_on_fee / lift_off_fee.
 * 5. Cột PHƠI NÂNG HẠ: Map vào tiền phơi trả hộ (eir_advances); giữ nguyên giá trị chữ như "K MẤT" làm ghi chú nguồn không tạo nợ.
 * 6. Cột cuối / CÔNG NỢ / TƯƠI: Nhận diện "TƯƠI", "X", "CN 30 NGÀY" mà không tự suy ngày thu giả.
 * 7. Bảo toàn loại cont 20DC, 40DC, 40HC, 40RF, 40FR, 45 và giá trị chưa rõ (VD: 15H00267).
 * ============================================================
 */
import XLSX from 'xlsx';
import fs from 'fs';
import { createHash } from 'node:crypto';
import { excelMonthService, invalidateExcelMonthCache } from './excelMonthService.js';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/database.js';
import { createTrip } from './trip.service.js';
import { broadcastPLUpdate } from './plEngine.service.js';
import {
  isValidCalendarDate, calculateFareBreakdown, calculateFuelCost, normalizeContainerType, toIntVnd } from '../utils/tripFinancials.js';
import { getFuelPriceMap } from './fuelPrice.service.js';
import { excelSheetDateWarning } from '../utils/excelSheetDateWarning.js';
import {
  classifyCustomerPaidCell,
  markMissingFormulaResults,
  daysBetweenIso,
  excelErrorText,
  foldVietnamese,
  formatVnd,
  getVietnamTodayIso,
  hasMoneyInPhatSinhText,
  isDaThanhToan,
  isSourceOnlyHeader,
  isSttHeader,
  isValidPaymentTiming,
  parseExcelNumber,
  readNumericCell,
  suggestMoney,
} from '../utils/excelCheck.js';

if(!db.prepare('PRAGMA table_info(import_batches)').all().some(c=>c.name==='file_hash'))db.exec('ALTER TABLE import_batches ADD COLUMN file_hash TEXT');

function cleanHeader(text) {
  return String(text || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

// Select the trip date explicitly. Payment/due dates must never overwrite it.
function tripDateHeaderScore(value) {
  const header = cleanHeader(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/Đ/g, 'D');
  if (/^NGAY (CHAY|VAN CHUYEN|CHUYEN|THUC HIEN)(\s|$)/.test(header)) return 3;
  if (/^NGAY(?: THANG)?(?: NAM)?$/.test(header) || header === 'DATE') return 2;
  return 0;
}

// Một ô có thể quyết định nhiều trường. Khi công thức lỗi, giữ cả các trường phụ thuộc.
const formulaFields = {
  stt: ['stt'], trip_date: ['trip_date'], customer_name: ['customer_name'], route_name: ['route_name'],
  vehicle_plate: ['vehicle_plate', 'is_subcontractor', 'subcontractor_name'], container_number: ['container_number'],
  container_type_col: ['container_size'], cont_40: ['container_size'], cont_20: ['container_size'],
  lift_on: ['lift_on_location'], lift_off: ['lift_off_location'],
  lift_on_fee_col: ['lift_on_fee'], lift_off_fee_col: ['lift_off_fee'], phoi_nang_ha: ['phoi'],
  fuel_liters: ['dau_liters'], toll_fee: ['tien_duong'], lach_huyen: ['notes_r'], notes: ['notes_r'],
  subcontractor_name: ['subcontractor_name', 'is_subcontractor', 'vehicle_plate'],
  other_costs: ['other_costs', 'subcontractor_payment_status'],
  subcontractor_cost: ['cuoc_ra', 'subcontractor_payment_status', 'is_subcontractor', 'subcontractor_name', 'vehicle_plate'],
  base_revenue: ['cuoc_goc'], customer_paid: ['customer_payment_status'],
  payment_timing: ['payment_terms', 'customer_payment_status'], extra_last_col: ['payment_terms', 'customer_payment_status'],
};

export class ExcelImportService {
  /**
   * Chữ ký dòng Excel: ổn định kể cả khi Giám đốc sửa chuyến sau khi nhập
   * (chữ ký lưu trong raw_data lúc nhập, không đổi theo chỉnh sửa).
   * Các dòng giống hệt nhau trong cùng file được đánh thứ tự để không gộp nhầm.
   */
  static assignRowSignatures(rows) {
    const seen = new Map();
    for (const r of rows) {
      const base = [r.trip_date, r.customer_name, r.container_number || '', r.route_name || '', r.cuoc_goc ?? r.base_revenue ?? 0, r.vehicle_plate || ''].join('|');
      const n = (seen.get(base) || 0) + 1;
      seen.set(base, n);
      r.row_signature = createHash('sha256').update(base + '#' + n).digest('hex');
    }
    return rows;
  }

  static loadImportedSignatures() {
    const sigs = new Set();
    for (const t of db.prepare("SELECT raw_data FROM trips WHERE source_type='EXCEL' AND raw_data IS NOT NULL").all()) {
      try {
        const sig = JSON.parse(t.raw_data)?.row_signature;
        if (sig) sigs.add(sig);
      } catch { /* bỏ qua raw_data không phải JSON */ }
    }
    return sigs;
  }

  /**
   * Tự động nhận diện vị trí các cột dựa trên dòng tiêu đề (thường là hàng 2 hoặc hàng 1)
   */
  static detectColumns(sheet) {
    const ref = XLSX.utils.decode_range(sheet['!ref'] || 'A1:Z100');
    const maxCol = Math.min(ref.e.c, 30);

    // Tìm hàng header (quét hàng 1..5 tìm chữ STT, NGÀY, CHỦ HÀNG, CƯỚC VÀO)
    let headerRow = 2;
    for (let r = 1; r <= Math.min(6, ref.e.r + 1); r++) {
      let score = 0;
      for (let c = 0; c <= maxCol; c++) {
        const colLetter = XLSX.utils.encode_col(c);
        const val = cleanHeader(sheet[`${colLetter}${r}`]?.v);
        if (val.includes('STT') || tripDateHeaderScore(val) > 0 || val.includes('CHỦ HÀNG') || val.includes('CƯỚC VÀO') || val.includes('TUYẾN')) {
          score++;
        }
      }
      if (score >= 3) {
        headerRow = r;
        break;
      }
    }

    const headers = {};
    for (let c = 0; c <= maxCol; c++) {
      const colLetter = XLSX.utils.encode_col(c);
      const val = cleanHeader(sheet[`${colLetter}${headerRow}`]?.v);
      if (val) headers[colLetter] = val;
    }

    const entries = Object.entries(headers);
    const hasDetectedHeaders = entries.length >= 4;

    const detected = hasDetectedHeaders
      ? {
          header_row: headerRow,
          data_start_row: headerRow + 1,
          stt: null,
          trip_date: null,
          customer_name: null,
          route_name: null,
          container_number: null,
          vehicle_plate: null,
          container_type_col: null,
          cont_40: null,
          cont_20: null,
          lift_on: null,
          lift_on_fee_col: null,
          lift_off: null,
          lift_off_fee_col: null,
          phoi_nang_ha: null,
          fuel_liters: null,
          toll_fee: null,
          lach_huyen: null,
          subcontractor_name: null,
          other_costs: null,
          subcontractor_cost: null,
          base_revenue: null,
          customer_paid: null,
          payment_timing: null,
          notes: null,
          extra_last_col: null,
        }
      : {
          header_row: headerRow,
          data_start_row: headerRow + 1,
          stt: 'A',
          trip_date: 'B',
          customer_name: 'C',
          route_name: 'D',
          container_number: 'E',
          vehicle_plate: 'F',
          container_type_col: null,
          cont_40: 'G',
          cont_20: 'H',
          lift_on: null,
          lift_on_fee_col: null,
          lift_off: null,
          lift_off_fee_col: null,
          phoi_nang_ha: null,
          fuel_liters: 'I',
          toll_fee: 'J',
          lach_huyen: 'K',
          subcontractor_name: 'L',
          other_costs: 'M',
          subcontractor_cost: 'N',
          base_revenue: 'O',
          customer_paid: 'P',
          payment_timing: 'Q',
          notes: 'R',
          extra_last_col: null,
        };

    if (hasDetectedHeaders) {
      let selectedDateScore = 0;
      let nangHaCol = null;
      for (const [col, rawHeader] of entries) {
        const h = rawHeader.toUpperCase().trim();
        if (h === 'STT' || h.startsWith('STT')) { if (!detected.stt) detected.stt = col; }
        else if (tripDateHeaderScore(h) > 0) {
          const score = tripDateHeaderScore(h);
          if (score > selectedDateScore) {
            detected.trip_date = col;
            selectedDateScore = score;
          }
        }
        else if (h.includes('CHỦ HÀNG') || h.includes('KHÁCH HÀNG')) detected.customer_name = col;
        else if (h.includes('TUYẾN')) detected.route_name = col;
        else if (h.includes('SỐ CONT') || h.includes('MÃ CONT') || h === 'CONT') detected.container_number = col;
        else if (h === 'BKS' || h.includes('BIỂN SỐ') || h.includes('SỐ XE')) detected.vehicle_plate = col;
        else if (h === 'LOẠI' || h.includes('LOẠI CONT') || h.includes('LOẠI CONTAINER') || h.includes('KIỂU CONT')) detected.container_type_col = col;
        else if (h === '40' || h === "40'") detected.cont_40 = col;
        else if (h === '20' || h === "20'") detected.cont_20 = col;
        else if (h.includes('PHƠI NÂNG HẠ') || h.includes('TIỀN PHƠI') || h.includes('PHƠI')) { if (!detected.phoi_nang_ha) detected.phoi_nang_ha = col; }
        else if (h === 'NÂNG HẠ') { if (!nangHaCol) nangHaCol = col; }
        else if (h.includes('PHÍ NÂNG') || h.includes('TIỀN NÂNG')) { if (!detected.lift_on_fee_col) detected.lift_on_fee_col = col; }
        else if (h.includes('PHÍ HẠ') || h.includes('TIỀN HẠ')) { if (!detected.lift_off_fee_col) detected.lift_off_fee_col = col; }
        else if (h === 'NÂNG' || h.includes('NƠI NÂNG') || h.includes('CẢNG NÂNG')) { if (!detected.lift_on) detected.lift_on = col; }
        else if (h === 'HẠ' || h.includes('NƠI HẠ') || h.includes('CẢNG HẠ')) { if (!detected.lift_off) detected.lift_off = col; }
        else if (h.includes('DẦU')) { if (!detected.fuel_liters) detected.fuel_liters = col; }
        else if (h.includes('TIỀN ĐƯỜNG') || h.includes('CẦU ĐƯỜNG') || h === 'BOT') { if (!detected.toll_fee) detected.toll_fee = col; }
        else if (h.includes('LẠCH HUYỆN')) detected.lach_huyen = col;
        else if (h.includes('NX NGOÀI') || h.includes('NHÀ XE') || h.includes('XE NGOÀI')) detected.subcontractor_name = col;
        else if (h.includes('PHÁT SINH')) { if (!detected.other_costs) detected.other_costs = col; }
        else if (h.includes('CƯỚC RA')) { if (!detected.subcontractor_cost) detected.subcontractor_cost = col; }
        else if (h.includes('CƯỚC VÀO') || h.includes('DOANH THU') || h.includes('CƯỚC GỐC')) { if (!detected.base_revenue) detected.base_revenue = col; }
        else if (h.includes('ĐÃ TT') || h.includes('THANH TOÁN')) detected.customer_paid = col;
        else if (h.includes('TƯƠI') || h.includes('CÔNG NỢ') || h.includes('HẠN TT')) detected.payment_timing = col;
        else if (h.includes('GHI CHÚ')) detected.notes = col;
      }
      if (!detected.phoi_nang_ha && nangHaCol) detected.phoi_nang_ha = nangHaCol;

      // Nếu không có cột LOẠI CONT riêng nhưng có cột 40 / 20 thì dùng cont_40 / cont_20
      // Nếu không nhận diện được cột 40 hay 20 mà cũng không có cột LOẠI CONT, chỉ gán fallback nếu cột G và H chưa được gán cho trường khác (như NÂNG/HẠ)
      if (!detected.container_type_col && !detected.cont_40 && !detected.cont_20) {
        const assignedValues = Object.values(detected);
        if (!assignedValues.includes('G') && !assignedValues.includes('H')) {
          detected.cont_40 = 'G';
          detected.cont_20 = 'H';
        }
      }

      // Kiểm tra cột ngay sau cột payment_timing nếu không có tiêu đề (như cột R ở tháng 1 hoặc cột cuối ở mẫu mới)
      if (detected.payment_timing) {
        const timingColIdx = XLSX.utils.decode_col(detected.payment_timing);
        const nextColLetter = XLSX.utils.encode_col(timingColIdx + 1);
        if (!headers[nextColLetter]) {
          detected.extra_last_col = nextColLetter;
        }
      }
    }

    return {
      headers,
      detected_mapping: detected,
    };
  }

  static listMonthSheets(workbook) {
    const months = [];
    const skipped = [];
    for (const name of workbook?.SheetNames || []) {
      const sheet = String(name || '').trim();
      const match = /^T(0?[1-9]|1[0-2])-(20\d{2}|\d{2})$/i.exec(sheet);
      if (match) {
        const mm = String(Number(match[1])).padStart(2, '0');
        const yyyy = match[2].length === 2 ? `20${match[2]}` : match[2];
        months.push({ name, sheet, month: `${yyyy}-${mm}` });
      } else {
        skipped.push({ name, reason: 'Tên sheet không đúng dạng tháng (T1-26 hoặc T2-2026)' });
      }
    }
    return { months, skipped };
  }

  static _parseSheetRows({ workbook, sheet, selectedSheetName, filename, colMap, headers, fileHash, isThang1Structure, throwOnBadDate = false }) {
    const merges = sheet['!merges'] || [];
    const fuelMap = getFuelPriceMap();
    const sheetMonth = excelMonthService.getAccountingMonth({ source_sheet: selectedSheetName });
    const sheetYear = Number(sheetMonth.slice(0, 4)) || 2026;
    const todayVnIso = getVietnamTodayIso();
    const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1:Z100');
    const maxCol = Math.min(range.e.c, 30);

    const sourceCellsByRow = new Map();
    for (const [address, cell] of Object.entries(sheet)) {
      if (!/^[A-Z]+\d+$/.test(address) || (cell.v == null && !cell.f)) continue;
      const rowNumber = XLSX.utils.decode_cell(address).r + 1;
      if (!sourceCellsByRow.has(rowNumber)) sourceCellsByRow.set(rowNumber, {});
      sourceCellsByRow.get(rowNumber)[address] = {
        value: cell.t === 'e' ? (cell.w || excelErrorText(cell.v)) : (cell.v ?? null),
        ...(cell.f ? { formula: cell.f } : {}),
      };
    }

    const rows = [];
    const skippedEmptyRows = [];
    let fileTotal = null;
    const startRow = colMap.data_start_row || 3;
    const maxRow = Math.min(10000, range.e.r + 1);

    const getCell = (colKey, rowNum) => {
      const colLetter = colMap[colKey];
      if (!colLetter) return undefined;
      return sheet[`${colLetter}${rowNum}`];
    };

    const defaultHeaders = {
      trip_date: 'NGÀY',
      customer_name: 'CHỦ HÀNG',
      vehicle_plate: 'BKS',
      container_size: 'LOẠI CONT',
      lift_on_fee: 'PHÍ NÂNG',
      lift_off_fee: 'PHÍ HẠ',
      phoi: 'PHƠI NÂNG HẠ',
      dau_liters: 'DẦU',
      tien_duong: 'TIỀN ĐƯỜNG',
      other_costs: 'PHÁT SINH',
      cuoc_ra: 'CƯỚC RA',
      cuoc_goc: 'CƯỚC VÀO',
      customer_payment_status: 'ĐÃ TT',
      payment_terms: 'TƯƠI',
    };

    for (let r = startRow; r <= maxRow; r++) {
      // Dòng tổng (công thức SUM, SUBTOTAL hoặc bắt đầu bằng TỔNG) ở dưới bảng: không phải chuyến; ô cước vào đưa vào file_total.
      const revCellForTotal = getCell('base_revenue', r);
      const contCellForTotal = getCell('container_number', r);
      const hasCont = Boolean(contCellForTotal?.v != null && String(contCellForTotal.v).trim() !== '');
      let hasSumFormula = false;
      if (!hasCont) {
        if (revCellForTotal?.f && /\b(?:SUM|SUBTOTAL)\s*\(/i.test(revCellForTotal.f)) {
          hasSumFormula = true;
        } else {
          for (let c = 0; c <= maxCol; c++) {
            const cell = sheet[`${XLSX.utils.encode_col(c)}${r}`];
            if (cell?.f && /\b(?:SUM|SUBTOTAL)\s*\(/i.test(cell.f)) {
              const isRangeSum = /\b(?:SUM|SUBTOTAL)\s*\([^)]*:/i.test(cell.f);
              const hasDateOrCust = Boolean(getCell('trip_date', r)?.v || getCell('customer_name', r)?.v);
              if (isRangeSum || !hasDateOrCust) {
                hasSumFormula = true;
                break;
              }
            }
          }
        }
      }
      const colAVal = String(sheet[`A${r}`]?.v || '').trim().toUpperCase();
      const colBVal = String(sheet[`B${r}`]?.v || '').trim().toUpperCase();
      const startsWithTong = !hasCont && (
        foldVietnamese(colAVal).startsWith('TONG') ||
        foldVietnamese(colBVal).startsWith('TONG') ||
        foldVietnamese(getCell('stt', r)?.v).startsWith('TONG') ||
        foldVietnamese(getCell('trip_date', r)?.v).startsWith('TONG') ||
        (!getCell('trip_date', r)?.v && !(parseInt(getCell('stt', r)?.v, 10) > 0) && (
          foldVietnamese(getCell('customer_name', r)?.v).startsWith('TONG') ||
          foldVietnamese(getCell('route_name', r)?.v).startsWith('TONG')
        ))
      );
      if ((throwOnBadDate && hasSumFormula) || startsWithTong) {
        // Chỉ đối chiếu số tổng gõ tay; công thức do Excel tự cộng, thường chỉ cộng một đoạn đang lọc.
        if (revCellForTotal && !revCellForTotal.f && revCellForTotal.t !== 'e' && colMap.base_revenue) {
          const totalNum = readNumericCell(revCellForTotal, { liters: false });
          if (!totalNum.empty && !totalNum.error) {
            fileTotal = { cell: `${colMap.base_revenue}${r}`, value: totalNum.value };
          }
        }
        continue;
      }

      const sttCell = getCell('stt', r);
      // Excel stores a merged date only in the top-left cell of its merge.
      let dateCell = getCell('trip_date', r);
      if (colMap.trip_date && (dateCell?.v == null || String(dateCell.v).trim() === '') && dateCell?.t !== 'e' && !dateCell?.f) {
        const dateCol = XLSX.utils.decode_col(colMap.trip_date);
        const mergedDate = merges.find(m => m.s.c === dateCol && m.e.c === dateCol && m.s.r <= r - 1 && m.e.r >= r - 1);
        if (mergedDate) dateCell = sheet[XLSX.utils.encode_cell(mergedDate.s)];
      }
      const hasRevOrCont = Boolean(
        hasCont ||
        revCellForTotal?.f ||
        (revCellForTotal?.v != null && String(revCellForTotal.v).trim() !== '')
      );
      if ((!sttCell || sttCell.v === undefined || sttCell.v === null || sttCell.v === '') && !dateCell && !hasRevOrCont) {
        continue;
      }

      // Monthly templates may pre-number otherwise completely empty rows.
      const hasRowData = Object.entries(colMap).some(([key, col]) => {
        if (key === 'stt' || typeof col !== 'string' || !/^[A-Z]+$/.test(col)) return false;
        const cell = sheet[`${col}${r}`];
        return cell?.f || (cell?.v != null && String(cell.v).trim() !== '');
      });
      if (!hasRowData) {
        if (sttCell?.v != null && String(sttCell.v).trim() !== '') {
          skippedEmptyRows.push(r);
        }
        continue;
      }

      if (colBVal.startsWith('THÁNG') && !hasCont) {
        continue;
      }

      let stt = parseInt(sttCell?.v, 10);
      const sttSource = sttCell?.v != null ? String(sttCell.v).trim() : null;
      if (isNaN(stt) || stt <= 0) {
        const hasCoreTripData = Boolean(
          getCell('customer_name', r)?.v ||
          hasCont ||
          revCellForTotal?.v ||
          revCellForTotal?.f
        );
        if (!hasCoreTripData) {
          continue;
        }
        stt = rows.length + 1;
      }

      const issues = [];
      const resolveCol = (colKeyOrLetter) => (
        colKeyOrLetter && colMap[colKeyOrLetter]
          ? colMap[colKeyOrLetter]
          : (typeof colKeyOrLetter === 'string' && /^[A-Z]+$/.test(colKeyOrLetter) ? colKeyOrLetter : null)
      );
      const cellLabel = (colKeyOrLetter, fallbackHeader) => {
        const colLetter = resolveCol(colKeyOrLetter);
        const cellRef = colLetter ? `${colLetter}${r}` : `dòng ${r}`;
        const header = (colLetter && headers[colLetter]) || fallbackHeader;
        return `Ô ${cellRef} (${header})`;
      };
      const pushIssue = (level, field, colKeyOrLetter, value, message, suggest = null) => {
        const colLetter = resolveCol(colKeyOrLetter);
        const cellRef = colLetter ? `${colLetter}${r}` : null;
        const header = (colLetter && headers[colLetter]) || defaultHeaders[field] || field;
        issues.push({ level, field, cell: cellRef, header, value, message, suggest });
      };
      const reportCellError = (res, colKey, field, fallbackHeader, { liters = false } = {}) => {
        const lbl = cellLabel(colKey, fallbackHeader);
        if (res.error === 'FORMULA_ERROR') {
          pushIssue('LOI', field, colKey, res.rawDisplay, `${lbl} bị lỗi công thức "${res.rawDisplay}", không đọc được thành số.`, null);
        } else if (res.error === 'FORMULA_NO_RESULT') {
          pushIssue('LOI', field, colKey, res.rawDisplay, `${lbl} có công thức "${res.rawDisplay}" nhưng không có kết quả.`, null);
        } else if (res.error === 'NEGATIVE') {
          pushIssue('LOI', field, colKey, res.rawNumber, `${lbl} ghi số âm (${res.rawDisplay}), không hợp lệ.`, null);
        } else if (res.error === 'SUM_ROWS') {
          pushIssue('LOI', field, colKey, res.rawNumber, `${lbl} là công thức cộng nhiều dòng (${res.rawDisplay}), ra ${formatVnd(res.rawNumber)}. Đây là số tổng, không phải số của chuyến này. Gõ thẳng số của chuyến vào ô, không có thì xóa trắng.`, null);
        } else if (res.error === 'TEXT') {
          const suggest = liters ? null : suggestMoney(res.rawDisplay);
          const unitText = liters ? 'lượng dầu' : 'số tiền';
          const hint = suggest != null ? ` Có phải ${formatVnd(suggest)}?` : '';
          pushIssue('LOI', field, colKey, res.rawDisplay, `${lbl} ghi "${res.rawDisplay}", không đọc được ${unitText}.${hint}`, suggest);
        }
      };

      // 1. Ngày tháng
      let rawDate = dateCell?.t === 'e' ? (dateCell.w || excelErrorText(dateCell.v)) : (dateCell?.v ?? dateCell?.w ?? '');
      let normalizedDate = null;
      let sourceDate = null;
      try {
        if (dateCell?.t === 'e') {
          throw new Error(`Ô ngày bị lỗi công thức ${rawDate}`);
        }
        if (dateCell?.f && (dateCell.v === undefined || dateCell.v === null)) {
          throw new Error(`Ô ngày có công thức "=${dateCell.f}" nhưng chưa có kết quả`);
        }
        if (typeof rawDate === 'number') {
          const date1904 = workbook.Workbook?.WBProps?.date1904;
          const d = XLSX.SSF.parse_date_code(rawDate, { date1904: date1904 === true || date1904 === 1 || date1904 === '1' });
          if (!d || d.y < 1990 || d.y > 2100) throw new Error('Giá trị ngày Excel không hợp lệ');
          rawDate = `${d.d}/${d.m}/${d.y}`;
        }
        sourceDate = this.normalizeDateString(rawDate, false, sheetYear);
        // Chỉ sửa 01/2025 gõ nhầm của bảng tháng 1/2026; ngày lệch khác giữ nguyên và cảnh báo.
        const isJanuary2026Sheet = /^T0?1[-_ ](?:20)?26$/i.test(selectedSheetName.trim());
        normalizedDate = this.normalizeDateString(rawDate, isThang1Structure || isJanuary2026Sheet || String(filename || '').toLowerCase().includes('tháng 1'), sheetYear);
      } catch (error) {
        if (throwOnBadDate) {
          throw new Error(`Sheet "${selectedSheetName}", dòng ${r}, ô ${colMap.trip_date}${r}: ${error.message}. Kiểm tra ngày chạy của dòng này; ngày gộp phải nằm trong ô gộp thực tế.`);
        }
        const isEmptyDate = rawDate === '' || rawDate === null || rawDate === undefined;
        const msg = isEmptyDate
          ? `${cellLabel('trip_date', 'NGÀY')} để trống ngày chạy.`
          : `${cellLabel('trip_date', 'NGÀY')} ghi "${rawDate}", không phải ngày hợp lệ.`;
        pushIssue('LOI', 'trip_date', 'trip_date', isEmptyDate ? '' : String(rawDate), msg, null);
      }

      // SUM cũng có thể là công thức tính cước của một chuyến, kể cả ngày gộp.
      if (hasSumFormula && !(normalizedDate && isValidCalendarDate(normalizedDate) &&
          [getCell('customer_name', r), getCell('vehicle_plate', r)].some(c => c?.t !== 'e' && String(c?.v ?? '').trim()))) {
        if (revCellForTotal && !revCellForTotal.f) {
          const total = readNumericCell(revCellForTotal);
          if (!total.empty && !total.error) fileTotal = { cell: `${colMap.base_revenue}${r}`, value: total.value };
        }
        continue;
      }

      const dateWarning = normalizedDate ? excelSheetDateWarning(sourceDate, selectedSheetName) : null;
      if (normalizedDate) {
        const ngayVn = iso => String(iso).slice(0, 10).split('-').reverse().join('/');
        const dateShown = typeof rawDate === 'number' ? ngayVn(sourceDate || normalizedDate) : String(rawDate);
        const sheetYear = /-(\d{4}|\d{2})$/.exec(String(selectedSheetName || '').trim())?.[1];
        const guess = sheetYear ? `${sheetYear.length === 2 ? '20' + sheetYear : sheetYear}${normalizedDate.slice(4)}` : null;
        if (daysBetweenIso(todayVnIso, normalizedDate) > 7) {
          const suggest = guess && guess !== normalizedDate && isValidCalendarDate(guess) ? guess : null;
          pushIssue('LOI', 'trip_date', 'trip_date', dateShown, `${cellLabel('trip_date', 'NGÀY')} ghi "${dateShown}", muộn hơn hôm nay quá 7 ngày.${suggest ? ` Có phải ${ngayVn(suggest)}?` : ''}`, suggest);
        } else if (dateWarning) {
          pushIssue('NHAC', 'trip_date', 'trip_date', dateShown, `${cellLabel('trip_date', 'NGÀY')} ghi "${dateShown}": ${dateWarning}.`, null);
        } else {
          const thangSheet = /^T(0?[1-9]|1[0-2])[-_ ]/i.exec(String(selectedSheetName || '').trim())?.[1];
          if (thangSheet && Number(thangSheet) !== Number(normalizedDate.slice(5, 7))) {
            pushIssue('NHAC', 'trip_date', 'trip_date', dateShown, `${cellLabel('trip_date', 'NGÀY')} ghi "${dateShown}", không thuộc tháng ${Number(thangSheet)} của sheet.`, null);
          }
        }
      }

      // 2. Chủ hàng & Tuyến & Cont & BKS
      const customer = String(getCell('customer_name', r)?.v || '').trim().toUpperCase();
      const route = String(getCell('route_name', r)?.v || '').trim();
      const cont = String(getCell('container_number', r)?.v || '').trim().toUpperCase();
      const bksRaw = String(getCell('vehicle_plate', r)?.v || '').trim().toUpperCase();
      if (colMap.vehicle_plate && !bksRaw) {
        pushIssue('NHAC', 'vehicle_plate', 'vehicle_plate', '', `${cellLabel('vehicle_plate', 'BKS')} để trống biển kiểm soát.`, null);
      }

      const contGon = cont.replace(/[\s.-]/g, '');
      if (colMap.container_number && !contGon) {
        pushIssue('NHAC', 'container_number', 'container_number', '', `${cellLabel('container_number', 'SỐ CONT')} để trống số cont.`, null);
      } else if (contGon && !/[A-Z]{4}\d{7}(?!\d)/.test(contGon)) {
        pushIssue('NHAC', 'container_number', 'container_number', cont, `${cellLabel('container_number', 'SỐ CONT')} ghi "${cont}", không đủ 4 chữ và 7 số.`, null);
      }

      // 3. Loại cont (Bảo toàn 40FR, 40RF, 45, 20DC, 40DC, 40HC, và giá trị lạ như 15H00267)
      let rawContCombined = '';
      let defaultHint = '';
      let contColKey = 'container_type_col';
      if (colMap.container_type_col) {
        rawContCombined = String(getCell('container_type_col', r)?.v || '').trim();
        defaultHint = rawContCombined;
      } else {
        const gVal = colMap.cont_40 ? String(getCell('cont_40', r)?.v || '').trim() : '';
        const hVal = colMap.cont_20 ? String(getCell('cont_20', r)?.v || '').trim() : '';
        rawContCombined = gVal || hVal || '';
        defaultHint = gVal ? '40' : hVal ? '20' : '';
        contColKey = gVal ? 'cont_40' : 'cont_20';
      }
      const contNorm = rawContCombined
        ? normalizeContainerType(rawContCombined, defaultHint || '40DC')
        : { container_code: '', raw_container_type: '', needs_classification: false };
      const contSize = contNorm.container_code || (rawContCombined ? '40DC' : '');
      if (contNorm.needs_classification) {
        pushIssue('NHAC', 'container_size', contColKey, rawContCombined, `${cellLabel(contColKey, 'LOẠI CONT')} ghi "${rawContCombined}", không phải loại container chuẩn.`, null);
      }

      // 4. NÂNG & HẠ: 4 ô độc lập (nơi nâng, phí nâng, nơi hạ, phí hạ).
      const parseLift = (placeKey, feeKey, feeField, placeFallback, feeFallback) => {
        let location = null;
        let fee = 0;
        const placeRes = readNumericCell(getCell(placeKey, r), { row: r });
        if (!placeRes.empty) {
          if (placeRes.error === 'TEXT') {
            location = placeRes.rawDisplay;
          } else if (placeRes.error) {
            reportCellError(placeRes, placeKey, feeField, placeFallback);
          } else {
            fee = placeRes.value;
          }
        }
        const feeRes = readNumericCell(getCell(feeKey, r), { row: r });
        if (!feeRes.empty) {
          if (feeRes.error) {
            reportCellError(feeRes, feeKey, feeField, feeFallback);
          } else {
            fee = feeRes.value;
          }
        }
        return { location, fee, numeric: !placeRes.empty && !placeRes.error };
      };
      const { location: liftOnLocation, fee: liftOnFee, numeric: numericLiftOn } = parseLift('lift_on', 'lift_on_fee_col', 'lift_on_fee', 'NÂNG', 'PHÍ NÂNG');
      const { location: liftOffLocation, fee: liftOffFee, numeric: numericLiftOff } = parseLift('lift_off', 'lift_off_fee_col', 'lift_off_fee', 'HẠ', 'PHÍ HẠ');

      // 5. PHƠI NÂNG HẠ (Tiền phơi trả hộ chủ hàng; giữ nguyên chữ "K MẤT" làm ghi chú nguồn)
      let phoiAdvanceAmount = 0;
      let phoiRawSource = '';
      let phoiIsNonFinancial = false;
      const phoiRes = readNumericCell(getCell('phoi_nang_ha', r), { row: r });
      if (!phoiRes.empty) {
        if (phoiRes.error === 'TEXT') {
          phoiRawSource = phoiRes.rawDisplay;
          phoiIsNonFinancial = true; // Ví dụ: "K MẤT" -> không tạo nợ
          // "1tr2" là tiền gõ bằng chữ, không phải ghi chú: báo lỗi thay vì lặng lẽ bỏ qua (31/12/2026)
          // Số phiếu như "PNH-0701" không phải tiền: chỉ tính khi có tr/k/nghìn, dấu ngăn nghìn hoặc số tròn nghìn.
          const coDonViTien = /\d\s*(?:TR|TRIEU|K|NGHIN|NGAN)(?![A-Z])|\d[.,]\d{3}(?!\d)|\d{2}000(?!\d)/.test(foldVietnamese(phoiRes.rawDisplay));
          if (coDonViTien && hasMoneyInPhatSinhText(phoiRes.rawDisplay)) reportCellError(phoiRes, 'phoi_nang_ha', 'phoi', 'PHƠI NÂNG HẠ');
        } else if (phoiRes.error) {
          reportCellError(phoiRes, 'phoi_nang_ha', 'phoi', 'PHƠI NÂNG HẠ');
        } else {
          phoiAdvanceAmount = phoiRes.value;
        }
      }

      if (!phoiRes.error && phoiAdvanceAmount > 0 && liftOnFee > 0 && liftOffFee > 0 && phoiAdvanceAmount !== liftOnFee + liftOffFee) {
        pushIssue('NHAC', 'phoi', 'phoi_nang_ha', phoiAdvanceAmount, `${cellLabel('phoi_nang_ha', 'PHƠI NÂNG HẠ')} ghi ${formatVnd(phoiAdvanceAmount)}, khác phí nâng cộng phí hạ (${formatVnd(liftOnFee + liftOffFee)}).`, null);
      }

      // 6. DẦU (Lít) & Tiền dầu theo ngày chạy
      const fuelRes = readNumericCell(getCell('fuel_liters', r), { liters: true, row: r });
      if (fuelRes.error) reportCellError(fuelRes, 'fuel_liters', 'dau_liters', 'DẦU', { liters: true });
      // Một chuyến không thể đổ hơn 1.000 lít: thường là gõ tiền vào cột DẦU (31/12/2026)
      if (!fuelRes.error && fuelRes.value > 1000) {
        fuelRes.error = 'TOO_MANY_LITERS';
        pushIssue('LOI', 'dau_liters', 'fuel_liters', fuelRes.value, `${cellLabel('fuel_liters', 'DẦU')} ghi ${formatVnd(fuelRes.value)}, quá lớn cho số lít dầu của một chuyến. Có phải là số tiền gõ nhầm cột?`, null);
        fuelRes.value = 0;
      }
      const fuelLiters = fuelRes.value;
      const dailyFuelPrice = normalizedDate ? (fuelMap.get(normalizedDate) ?? null) : null;
      const fuelCalc = calculateFuelCost(fuelLiters, dailyFuelPrice);

      // 7. TIỀN ĐƯỜNG (BOT)
      const tollRes = readNumericCell(getCell('toll_fee', r), { row: r });
      if (tollRes.error) reportCellError(tollRes, 'toll_fee', 'tien_duong', 'TIỀN ĐƯỜNG');
      const tollFee = tollRes.value;

      // 8. LẠCH HUYỆN & NX NGOÀI & PHÁT SINH & CƯỚC RA
      const lachHuyen = String(getCell('lach_huyen', r)?.v || '').trim();
      const nxNgoai = String(getCell('subcontractor_name', r)?.v || '').trim().toUpperCase();

      const phatSinhRes = readNumericCell(getCell('other_costs', r), { row: r });
      let phatSinhTien = 0;
      let nxPaidNote = '';
      if (!phatSinhRes.empty) {
        if (phatSinhRes.error === 'TEXT') {
          if (isDaThanhToan(phatSinhRes.rawDisplay)) nxPaidNote = 'ĐÃ TT';
          if (hasMoneyInPhatSinhText(phatSinhRes.rawDisplay)) {
            const suggest = suggestMoney(phatSinhRes.rawDisplay);
            const hint = suggest != null ? ` Có phải ${formatVnd(suggest)}?` : '';
            pushIssue('LOI', 'other_costs', 'other_costs', phatSinhRes.rawDisplay, `${cellLabel('other_costs', 'PHÁT SINH')} ghi "${phatSinhRes.rawDisplay}", có chữ kèm số tiền nên web không cộng được.${hint}`, suggest);
          } else if (!isDaThanhToan(phatSinhRes.rawDisplay)) {
            pushIssue('NHAC', 'other_costs', 'other_costs', phatSinhRes.rawDisplay, `${cellLabel('other_costs', 'PHÁT SINH')} ghi "${phatSinhRes.rawDisplay}", chỉ có chữ nên web không cộng tiền nào.`, null);
          }
        } else if (phatSinhRes.error) {
          reportCellError(phatSinhRes, 'other_costs', 'other_costs', 'PHÁT SINH');
        } else {
          phatSinhTien = phatSinhRes.value;
        }
      }

      const cuocRaRes = readNumericCell(getCell('subcontractor_cost', r), { row: r });
      let cuocRa = 0;
      let cuocRaDaTt = false;
      if (!cuocRaRes.empty) {
        if (cuocRaRes.error === 'TEXT' && isDaThanhToan(cuocRaRes.rawDisplay) &&
            (throwOnBadDate || !/\d/.test(cuocRaRes.rawDisplay))) {
          cuocRa = 0;
          cuocRaDaTt = true;
          pushIssue('NHAC', 'cuoc_ra', 'subcontractor_cost', cuocRaRes.rawDisplay, `${cellLabel('subcontractor_cost', 'CƯỚC RA')} ghi "${cuocRaRes.rawDisplay}", hiểu là nhà xe đã trả (cước ra = 0).`, null);
        } else if (cuocRaRes.error) {
          reportCellError(cuocRaRes, 'subcontractor_cost', 'cuoc_ra', 'CƯỚC RA');
        } else {
          cuocRa = cuocRaRes.value;
        }
      }

      // 9. CƯỚC VÀO GỐC (Chưa VAT -> +8% VAT -> -17% nội bộ)
      const cuocVaoRes = readNumericCell(getCell('base_revenue', r), { row: r });
      if (cuocVaoRes.empty) {
        pushIssue('NHAC', 'cuoc_goc', 'base_revenue', '', `${cellLabel('base_revenue', 'CƯỚC VÀO')} để trống cước vào.`, null);
      } else if (cuocVaoRes.error) {
        reportCellError(cuocVaoRes, 'base_revenue', 'cuoc_goc', 'CƯỚC VÀO');
      }
      const cuocGoc = cuocVaoRes.value;
      if (!cuocVaoRes.error && cuocGoc > 0 && cuocGoc < 100000) {
        pushIssue('LOI', 'cuoc_goc', 'base_revenue', cuocGoc, `${cellLabel('base_revenue', 'CƯỚC VÀO')} ghi ${formatVnd(cuocGoc)}, nhỏ hơn 100.000đ (thường do gõ thiếu số 0).`, null);
      } else if (!cuocVaoRes.error && cuocGoc > 50000000) {
        pushIssue('NHAC', 'cuoc_goc', 'base_revenue', cuocGoc, `${cellLabel('base_revenue', 'CƯỚC VÀO')} ghi ${formatVnd(cuocGoc)}, vượt 50.000.000đ. Kiểm tra lại số tiền.`, null);
      } else if (!cuocVaoRes.error && cuocGoc > 0 && cuocGoc < 1000000) {
        pushIssue('NHAC', 'cuoc_goc', 'base_revenue', cuocGoc, `${cellLabel('base_revenue', 'CƯỚC VÀO')} ghi ${formatVnd(cuocGoc)}, thấp hơn 1.000.000đ. Có gõ thiếu số 0 không?`, null);
      }
      if (cuocGoc > 0 && cuocRa > cuocGoc) {
        pushIssue('NHAC', 'cuoc_ra', 'subcontractor_cost', cuocRa, `${cellLabel('subcontractor_cost', 'CƯỚC RA')} ghi ${formatVnd(cuocRa)}, cao hơn cước vào ${formatVnd(cuocGoc)}. Có gõ ngược hai cột không?`, null);
      }
      const fareCalc = calculateFareBreakdown(cuocGoc);

      if (!customer && (cuocGoc > 0 || Boolean(cont))) {
        pushIssue('LOI', 'customer_name', 'customer_name', '', `${cellLabel('customer_name', 'CHỦ HÀNG')} để trống dù dòng có cước vào hoặc số container.`, null);
      }

      // 10. ĐÃ TT & CỘT CUỐI (TƯƠI / X / CN 30 NGÀY)
      const pClassified = classifyCustomerPaidCell(getCell('customer_paid', r), cuocGoc, cuocRa);
      let customerPaymentStatus = pClassified.status;
      if (!pClassified.understood) {
        pushIssue('NHAC', 'customer_payment_status', 'customer_paid', pClassified.rawDisplay, `${cellLabel('customer_paid', 'ĐÃ TT')} ghi "${pClassified.rawDisplay}", không rõ trạng thái thanh toán.`, null);
      } else if (pClassified.status === 'DA_TT' && !/^ĐÃ\s*(?:TT|THANH TOÁN)/.test(pClassified.rawDisplay.normalize('NFC').toUpperCase())) {
        pushIssue('NHAC', 'customer_payment_status', 'customer_paid', pClassified.rawDisplay, `${cellLabel('customer_paid', 'ĐÃ TT')} ghi "${pClassified.rawDisplay}", web hiểu là ĐÃ TT (khách đã trả). Sai thì sửa lại ô này.`, null);
      }

      const qRaw = String(getCell('payment_timing', r)?.v ?? '').trim();
      const qVal = qRaw.toUpperCase();
      const extraLastRaw = colMap.extra_last_col ? String(sheet[`${colMap.extra_last_col}${r}`]?.v ?? '').trim() : '';
      const extraLastVal = extraLastRaw.toUpperCase();

      // Cột TƯƠI (thời điểm thanh toán) — chủ dự án xác nhận 25/11/2026:
      //   TƯƠI hoặc ĐỂ TRỐNG  = khách đã thanh toán (cước; tiền phơi hoàn ngay)
      //   CN 30/60/90 NGÀY, X, "CHƯA", "... SAU ..." = khách trả sau -> còn nợ, cần nhắc khi đến hạn
      // Cột ĐÃ TT ghi đã thanh toán / đối trừ vẫn được ưu tiên.
      let paymentTerms = null;
      let phoiTermType = 'CHUA_DAT';
      const hasTimingCol = Boolean(colMap.payment_timing);
      const timing = qVal || extraLastVal;
      const timingRaw = qRaw || extraLastRaw;
      const timingColKey = qVal ? 'payment_timing' : 'extra_last_col';
      const foldedTiming = foldVietnamese(timing);
      const isCreditTerm = /(^|\s)(CN|CONG NO)(\s|$|\d)/.test(foldedTiming) || /\d+\s*NGAY/.test(foldedTiming);
      const isLater = foldedTiming === 'X' || foldedTiming.includes('CHUA') || foldedTiming.includes('SAU') || isCreditTerm;
      const isTuoi = !isLater && foldedTiming.includes('TUOI');
      const isBlankPaid = hasTimingCol && !timing;
      if (isCreditTerm) {
        paymentTerms = timing.slice(0, 60);
        if (/30/.test(timing)) phoiTermType = 'CN_30_NGAY';
      }
      if (customerPaymentStatus === 'CHUA_TT' && isDaThanhToan(timing)) customerPaymentStatus = 'DA_TT';
      if (isTuoi || isBlankPaid) {
        if (customerPaymentStatus === 'CHUA_TT') customerPaymentStatus = 'TUOI';
        phoiTermType = 'TUOI';
      } else if (isLater && customerPaymentStatus === 'CHUA_TT' && (foldedTiming === 'X' || foldedTiming.includes('CHUA'))) {
        // X / "chưa" = trả sau, CHƯA thu. Không ghi đè cột ĐÃ TT đã ghi thanh toán hoặc "ĐỐI TRỪ" (P22/Q22 tháng 1).
        customerPaymentStatus = 'X';
      }
      if (pClassified.status === 'DA_TT' && foldedTiming.includes('CHUA')) {
        pushIssue('NHAC', 'payment_terms', timingColKey, timingRaw, `${cellLabel(timingColKey, 'TƯƠI')} ghi "${timingRaw}" nhưng cột ĐÃ TT ghi khách đã trả. Web đang lấy là đã trả.`, null);
      }
      if (timing && !isValidPaymentTiming(timingRaw)) {
        pushIssue('NHAC', 'payment_terms', timingColKey, timingRaw, `${cellLabel(timingColKey, 'TƯƠI')} ghi "${timingRaw}", không thuộc giá trị hạn thanh toán chuẩn.`, null);
      }

      const notes = String(getCell('notes', r)?.v || getCell('notes', r)?.w || '').trim();

      // Nhận diện xe nhà hay xe thuê ngoài
      let isSub = 0;
      let vehiclePlate = '';
      let subName = '';
      if (nxNgoai || cuocRa > 0 || cuocRaDaTt || isDaThanhToan(bksRaw) || bksRaw.includes('NGOÀI') || bksRaw.includes('ANH') || bksRaw.includes('EM')) {
        isSub = 1;
        subName = nxNgoai || bksRaw || 'NHÀ XE NGOÀI';
        vehiclePlate = bksRaw.includes('15C') || bksRaw.includes('15H') ? bksRaw : 'XE NGOÀI';
      } else {
        vehiclePlate = bksRaw;
      }

      let rowMergedGroup = null;
      for (const m of merges) {
        if (r - 1 >= m.s.r && r - 1 <= m.e.r && m.s.r !== m.e.r) {
          rowMergedGroup = `GROUP-${fileHash.slice(0, 12)}-${encodeURIComponent(selectedSheetName)}-${m.s.r + 1}-${m.e.r + 1}`;
          break;
        }
      }

      const invalidFields = new Set();
      if (!throwOnBadDate) {
        for (const [key, fields] of Object.entries(formulaFields)) {
          const cell = key === 'trip_date' ? dateCell : getCell(key, r);
          if (!cell || (cell.t !== 'e' && !(cell.f && (cell.v == null || cell.v === '')))) continue;
          for (const field of fields) invalidFields.add(field);
          const ref = `${colMap[key]}${r}`;
          // Bỏ lời nhắc suy ra từ mã lỗi (ví dụ #REF! có giá trị số 23).
          for (let i = issues.length - 1; i >= 0; i--) {
            if (issues[i].cell === ref) issues.splice(i, 1);
          }
          const value = cell.v == null && cell.f ? '=' + cell.f : cell.w || excelErrorText(cell.v);
          pushIssue('LOI', fields[0], key, value, `${cellLabel(key, key)} lỗi công thức hoặc thiếu kết quả (${value}).`);
        }
        if (cuocRaRes.error && !cuocRaDaTt) {
          for (const field of formulaFields.subcontractor_cost) invalidFields.add(field);
        }
      }

      const numberErrors = issues.filter(i => i.level === 'LOI' && i.field !== 'trip_date').map(i => i.message);
      rows.push({
        source_cells: sourceCellsByRow.get(r) || {},
        ...(invalidFields.size ? { invalid_fields: [...invalidFields] } : {}),
        ...(!throwOnBadDate && numericLiftOn ? { numeric_lift_on: true } : {}),
        ...(!throwOnBadDate && numericLiftOff ? { numeric_lift_off: true } : {}),
        source_row: r,
        stt,
        stt_source: sttSource || stt,
        raw_date: rawDate,
        trip_date: normalizedDate,
        date_warning: dateWarning,
        issues,
        ...(numberErrors.length ? { number_errors: numberErrors } : {}),
        customer_name: customer,
        route_name: route,
        container_number: cont,
        container_size: contSize,
        container_type_raw: rawContCombined || contSize,
        container_needs_classification: contNorm.needs_classification,
        lift_on_location: liftOnLocation,
        lift_on_fee: liftOnFee,
        lift_off_location: liftOffLocation,
        lift_off_fee: liftOffFee,
        phoi_advance_amount: phoiAdvanceAmount,
        phoi_raw_source_value: phoiRawSource,
        phoi_is_non_financial_note: phoiIsNonFinancial,
        phoi_payment_term_type: phoiTermType,
        is_subcontractor: isSub,
        vehicle_plate: vehiclePlate,
        subcontractor_name: subName,
        fuel_liters: fuelLiters,
        fuel_unit_price: fuelCalc.fuel_unit_price,
        fuel_cost: fuelCalc.fuel_cost,
        is_fuel_price_missing: fuelCalc.is_fuel_price_missing,
        toll_fee: tollFee,
        other_costs: phatSinhTien,
        subcontractor_cost: cuocRa,
        base_revenue: fareCalc.cuoc_goc,
        cuoc_goc: fareCalc.cuoc_goc,
        trip_revenue: fareCalc.cuoc_goc,
        vat_amount: fareCalc.vat_amount,
        cuoc_co_vat: fareCalc.cuoc_co_vat,
        khoan_tru_17: fareCalc.khoan_tru_17,
        cuoc_sau_tru_17: fareCalc.cuoc_sau_tru_17,
        customer_payment_status: customerPaymentStatus,
        subcontractor_payment_status: (nxPaidNote || cuocRaDaTt) ? 'DA_TT' : 'CHUA_TT',
        payment_terms: paymentTerms,
        notes: notes ? `${notes}${lachHuyen ? ' | ' + lachHuyen : ''}` : lachHuyen,
        group_id: rowMergedGroup,
      });
    }

    // Nhắc hai dòng trong cùng sheet giống hệt ngày, khách, cont, tuyến, cước, xe
    const seenRowKeys = new Map();
    for (const row of rows) {
      const dupKey = [
        row.trip_date || '',
        row.customer_name || '',
        row.container_number || '',
        row.route_name || '',
        row.cuoc_goc ?? 0,
        row.vehicle_plate || '',
      ].join('|');
      if (seenRowKeys.has(dupKey)) {
        const firstRow = seenRowKeys.get(dupKey);
        const colLetter = colMap.stt || colMap.trip_date || 'A';
        row.issues.push({
          level: 'NHAC',
          field: 'duplicate',
          cell: `${colLetter}${row.source_row}`,
          header: 'TRÙNG DÒNG',
          value: `Dòng ${firstRow}`,
          message: `Dòng ${row.source_row} giống hệt dòng ${firstRow} (ngày, chủ hàng, số cont, tuyến, cước vào, xe). Kiểm tra có bị trùng không.`,
          suggest: null,
        });
      } else {
        seenRowKeys.set(dupKey, row.source_row);
      }
    }

    // Phân loại cột có tiêu đề mà web không dùng -> source_only / unknown (+ NHAC trên từng dòng có số)
    const mappedCols = new Set(
      Object.values(colMap).filter(v => typeof v === 'string' && /^[A-Z]+$/.test(v))
    );
    const source_only = [];
    const unknown = [];
    for (const [col, header] of Object.entries(headers)) {
      if (mappedCols.has(col) || isSttHeader(header)) continue;
      if (isSourceOnlyHeader(header)) {
        let count = 0;
        for (const row of rows) {
          const c = sheet[`${col}${row.source_row}`];
          if (c && (c.f || (c.v !== undefined && c.v !== null && String(c.v).trim() !== ''))) count++;
        }
        source_only.push({ header, count });
        continue;
      }
      let numbers = 0;
      let texts = 0;
      const numericRows = [];
      for (const row of rows) {
        const c = sheet[`${col}${row.source_row}`];
        if (!c) continue;
        if (c.t === 'e') { texts++; continue; }
        const rawV = c.v ?? c.w;
        if (rawV === undefined || rawV === null || (typeof rawV === 'string' && rawV.trim() === '')) continue;
        const parsed = parseExcelNumber(rawV, false);
        if (Number.isFinite(parsed)) {
          numbers++;
          numericRows.push({ row, value: parsed });
        } else {
          texts++;
        }
      }
      if (numbers > 0) {
        unknown.push({ col, header, numbers, texts });
        for (const { row, value } of numericRows) {
          row.issues.push({
            level: 'NHAC',
            field: `unknown_${col}`,
            cell: `${col}${row.source_row}`,
            header,
            value,
            message: `Ô ${col}${row.source_row} (${header}) có số ${formatVnd(value)} nhưng web chưa dùng cột này.`,
            suggest: null,
          });
        }
      }
    }

    return { rows, skippedEmptyRows, source_only, unknown, file_total: fileTotal };
  }

  static parseSheetForSync({ workbook: uploadedWorkbook = null, buffer = null, filename = '', sheetName = null }) {
    const workbook = uploadedWorkbook || XLSX.read(buffer, { type: 'buffer', cellFormula: true, cellStyles: true, bookFiles: true });
    if (!uploadedWorkbook) markMissingFormulaResults(workbook);
    const availableSheets = workbook.SheetNames || [];
    if (sheetName && !availableSheets.includes(sheetName)) {
      const trimmedMatch = availableSheets.find(n => String(n).trim() === String(sheetName).trim());
      if (trimmedMatch) sheetName = trimmedMatch;
    }
    const selectedSheetName = sheetName || availableSheets[0];
    const sheet = workbook.Sheets[selectedSheetName];
    if (!sheet) throw new Error('Không tìm thấy sheet dữ liệu hợp lệ: ' + selectedSheetName);

    const trimmedSheet = String(selectedSheetName || '').trim();
    const mMatch = /^T(0?[1-9]|1[0-2])-(20\d{2}|\d{2})$/i.exec(trimmedSheet);
    const month = mMatch
      ? `${mMatch[2].length === 2 ? '20' + mMatch[2] : mMatch[2]}-${String(Number(mMatch[1])).padStart(2, '0')}`
      : (excelMonthService.getAccountingMonth({ source_sheet: selectedSheetName }) || null);

    const { headers, detected_mapping: colMap } = this.detectColumns(sheet);
    const fileHash = buffer
      ? createHash('sha256').update(buffer).digest('hex')
      : createHash('sha256').update(String(filename || trimmedSheet)).digest('hex');
    let baselineHash = null;
    if (buffer) {
      try {
        baselineHash = createHash('sha256')
          .update(fs.readFileSync(excelMonthService.excelPath || process.env.EXCEL_PATH || new URL('../../../tháng 1.xlsx', import.meta.url)))
          .digest('hex');
      } catch (_) { baselineHash = null; }
    }
    const isThang1Structure = baselineHash !== null && fileHash === baselineHash;

    const { rows, source_only, unknown, file_total } = this._parseSheetRows({
      workbook,
      sheet,
      selectedSheetName,
      filename,
      colMap,
      headers,
      fileHash,
      isThang1Structure,
      throwOnBadDate: false,
    });

    this.assignRowSignatures(rows);
    return {
      sheet: trimmedSheet,
      month,
      rows,
      col_map: colMap,
      combined_lift: headers[colMap.phoi_nang_ha] === 'NÂNG HẠ',
      source_only,
      unknown,
      file_total,
    };
  }

  /**
   * Phân tích tệp Excel và trả về báo cáo xem trước (Preview)
   */
  static parseAndPreview({ buffer, filename, mapping = null, sheetName = null, workbook: uploadedWorkbook = null }) {
    const workbook = uploadedWorkbook || XLSX.read(buffer, { type: 'buffer', cellFormula: true, cellStyles: true });
    const availableSheets = workbook.SheetNames || [];
    // Tên sheet trong file có thể có khoảng trắng cuối ("T11-2026 "); nhận cả tên đã trim (28/11/2026)
    if (sheetName && !availableSheets.includes(sheetName)) {
      const trimmedMatch = availableSheets.find(n => String(n).trim() === String(sheetName).trim());
      if (trimmedMatch) sheetName = trimmedMatch;
    }
    if (sheetName && !availableSheets.includes(sheetName)) {
      throw new Error('Không tìm thấy sheet đã chọn trong file Excel. Vui lòng chọn lại sheet.');
    }
    const sheetOptions = availableSheets.map(name => {
      const { headers, detected_mapping: columns } = this.detectColumns(workbook.Sheets[name]);
      const hasSequenceHeader = Object.values(headers).some(header => /^STT/.test(header));
      return { name, can_import: Boolean(hasSequenceHeader && columns.stt && columns.trip_date && columns.customer_name && columns.base_revenue) };
    });
    // A cover/annual summary is not a trip table. Let the user select a month
    // before parsing rows instead of trapping them behind a preview error.
    if (!sheetName && availableSheets.length > 1 && !sheetOptions[0].can_import) {
      return {
        filename,
        available_sheets: availableSheets,
        sheet_options: sheetOptions,
        requires_sheet_selection: true,
        sheet_name: null,
        rows: [],
        total_rows: 0,
      };
    }
    const selectedSheetName = sheetName || availableSheets[0];
    const sheet = workbook.Sheets[selectedSheetName];
    if (!sheet) throw new Error('File Excel không có sheet dữ liệu hợp lệ: ' + selectedSheetName);

    const { headers, detected_mapping } = this.detectColumns(sheet);
    const colMap = { ...detected_mapping };

    if (mapping && typeof mapping === 'object') {
      for (const [k, v] of Object.entries(mapping)) {
        if (!v) continue;
        const cleanCol = String(v).trim().toUpperCase();
        if (!/^[A-Z]{1,3}$/.test(cleanCol)) {
          throw new Error('Ghép cột phải dùng ký hiệu A, B, C…');
        }
        // Hỗ trợ cả hai kiểu truyền mapping: { base_revenue: 'O' } hoặc { O: 'R' } (kiểu cũ A..R)
        if (/^[A-R]$/.test(k)) {
          const legacyFieldByLetter = {
            A: 'stt',
            B: 'trip_date',
            C: 'customer_name',
            D: 'route_name',
            E: 'container_number',
            F: 'vehicle_plate',
            G: 'cont_40',
            H: 'cont_20',
            I: 'fuel_liters',
            J: 'toll_fee',
            K: 'lach_huyen',
            L: 'subcontractor_name',
            M: 'other_costs',
            N: 'subcontractor_cost',
            O: 'base_revenue',
            P: 'customer_paid',
            Q: 'payment_timing',
            R: 'notes',
          }[k];
          if (legacyFieldByLetter) colMap[legacyFieldByLetter] = cleanCol;
        } else {
          colMap[k] = cleanCol;
        }
      }
    }

    if (!colMap.trip_date) {
      throw new Error(`Sheet "${selectedSheetName}": không nhận diện được cột ngày chạy. Dùng tiêu đề "NGÀY CHẠY", "NGÀY" hoặc ghép đúng cột ngày chạy.`);
    }

    const fileHash = buffer
      ? createHash('sha256').update(buffer).digest('hex')
      : createHash('sha256').update(String(filename || selectedSheetName)).digest('hex');
    // Thiếu file mẫu tháng 1 thì coi như không phải mẫu tháng 1, không làm hỏng việc xem trước (29/11/2026)
    let baselineHash = null;
    if (buffer) {
      try {
        baselineHash = createHash('sha256')
          .update(fs.readFileSync(excelMonthService.excelPath || process.env.EXCEL_PATH || new URL('../../../tháng 1.xlsx', import.meta.url)))
          .digest('hex');
      } catch (_) { baselineHash = null; }
    }
    const isThang1Structure = baselineHash !== null && fileHash === baselineHash;

    const { rows, skippedEmptyRows } = this._parseSheetRows({
      workbook,
      sheet,
      selectedSheetName,
      filename,
      colMap,
      headers,
      fileHash,
      isThang1Structure,
      throwOnBadDate: true,
    });

    // ĐỐI CHIẾU CHỐNG TRÙNG VỚI CƠ SỞ DỮ LIỆU HIỆN CÓ (Trùng số cont khác ngày/cuốc KHÔNG bị xóa)
    const duplicates = [];
    const newTrips = [];
    const knownRows = excelMonthService.getData().rows;
    this.assignRowSignatures(rows);
    const importedSigs = this.loadImportedSignatures();

    for (const r of rows) {
      const candidates = knownRows.filter(
        (t) =>
          t.trip_date === r.trip_date &&
          t.customer_name.trim().toUpperCase() === r.customer_name &&
          String(t.container_number || '') === String(r.container_number || '') &&
          t.route_name === r.route_name
      );
      r.duplicate_candidate = candidates.length > 0 || importedSigs.has(r.row_signature);
      if (r.duplicate_candidate) {
        duplicates.push({ row: r, matched_trip: candidates[0] ? (candidates[0].trip_code || candidates[0].id) : 'ĐÃ NHẬP TỪ ĐỢT TRƯỚC (khớp chữ ký dòng)' });
      } else {
        newTrips.push(r);
      }
    }
    // Chỉ đánh dấu trùng lặp nếu thực sự có chuyến tương ứng đã tồn tại trong database
    const warnings = rows.flatMap(row => row.number_errors || []);
    const dateWarningRows = rows.filter(row => row.date_warning).map(row => row.source_row);
    if (dateWarningRows.length) warnings.push(`${dateWarningRows.length} dòng có ngày lệch năm/tháng so với tên sheet: dòng ${dateWarningRows.join(', ')} — kiểm tra lại file trước khi nhập.`);
    if (skippedEmptyRows.length) warnings.push(`Bỏ qua ${skippedEmptyRows.length} dòng mẫu chỉ có STT, không có dữ liệu chuyến xe.`);

    // TỔNG HỢP CÁC CHỈ TIÊU BẢNG KÊ (Ô GỘP CHỈ TÍNH 1 LẦN)
    let totalCuocGoc = 0;
    let totalVat8 = 0;
    let totalCuocCoVat = 0;
    let totalKhoanTru17 = 0;
    let totalCuocSauTru17 = 0;
    let totalCuocRa = 0;
    let totalTienDuong = 0;
    let totalLiftOn = 0;
    let totalLiftOff = 0;
    let totalPhatSinh = 0;
    let totalDauLit = 0;
    let totalFuelCost = 0;
    let totalPhoiAdvance = 0;
    let fuelMissingRows = 0;
    let fuelMissingLiters = 0;

    for (const r of rows) {
      if (r.is_fuel_price_missing && Number(r.fuel_liters) > 0) {
        fuelMissingRows += 1;
        fuelMissingLiters += Number(r.fuel_liters) || 0;
      }
      totalCuocGoc += r.cuoc_goc;
      totalVat8 += r.vat_amount;
      totalCuocCoVat += r.cuoc_co_vat;
      totalKhoanTru17 += r.khoan_tru_17;
      totalCuocSauTru17 += r.cuoc_sau_tru_17;
      totalTienDuong += r.toll_fee;
      totalCuocRa += r.subcontractor_cost;
      totalLiftOn += r.lift_on_fee;
      totalLiftOff += r.lift_off_fee;
      totalDauLit += r.fuel_liters;
      totalFuelCost += r.fuel_cost;
      totalPhatSinh += r.other_costs;
      totalPhoiAdvance += r.phoi_advance_amount;
    }

    const totalDirectCostBeforeFuel = totalCuocRa + totalTienDuong + totalLiftOn + totalLiftOff + totalPhatSinh;
    const totalCompanyCost = totalDirectCostBeforeFuel + totalFuelCost;
    const tempProfitBeforeDeduction = totalCuocGoc - totalDirectCostBeforeFuel;
    const marginAfterDeduction17 = totalCuocSauTru17 - totalCompanyCost;

    // Trích xuất và nhận diện danh mục phát sinh (khách hàng, xe, tuyến, nhà xe)
    const detectedCustomers = Array.from(new Set(rows.map(r => r.customer_name).filter(Boolean)));
    const detectedVehicles = Array.from(new Set(rows.map(r => r.vehicle_plate).filter(p => p && p !== 'XE NGOÀI')));
    const detectedRoutes = Array.from(new Set(rows.map(r => r.route_name).filter(Boolean)));
    const detectedSubs = Array.from(new Set(rows.map(r => r.subcontractor_name).filter(Boolean)));

    const existingCustomers = new Set(db.prepare('SELECT UPPER(name) as name FROM customers').all().map(c => c.name));
    const existingVehicles = new Set(db.prepare('SELECT UPPER(plate_number) as plate FROM vehicles').all().map(v => v.plate));
    const existingRoutes = new Set(db.prepare('SELECT UPPER(route_name) as name FROM routes').all().map(r => r.name));
    const existingSubs = new Set(db.prepare('SELECT UPPER(name) as name FROM subcontractors').all().map(s => s.name));

    const masterData = {
      customers: {
        total: detectedCustomers.length,
        new: detectedCustomers.filter(c => !existingCustomers.has(c.toUpperCase())),
        existing: detectedCustomers.filter(c => existingCustomers.has(c.toUpperCase()))
      },
      vehicles: {
        total: detectedVehicles.length,
        new: detectedVehicles.filter(v => !existingVehicles.has(v.toUpperCase())),
        existing: detectedVehicles.filter(v => existingVehicles.has(v.toUpperCase()))
      },
      routes: {
        total: detectedRoutes.length,
        new: detectedRoutes.filter(r => !existingRoutes.has(r.toUpperCase())),
        existing: detectedRoutes.filter(r => existingRoutes.has(r.toUpperCase()))
      },
      subcontractors: {
        total: detectedSubs.length,
        new: detectedSubs.filter(s => !existingSubs.has(s.toUpperCase())),
        existing: detectedSubs.filter(s => existingSubs.has(s.toUpperCase()))
      }
    };

    return {
      filename,
      file_hash: fileHash,
      baseline_file: isThang1Structure,
      available_sheets: availableSheets,
      sheet_options: sheetOptions,
      sheet_name: selectedSheetName,
      detected_headers: headers,
      applied_mapping: colMap,
      total_rows: rows.length,
      new_count: newTrips.length,
      duplicate_count: duplicates.length,
      master_data: masterData,
      warnings,
      summary: {
        total_cuoc_goc: totalCuocGoc,
        total_cuoc_vao: totalCuocGoc, // tương thích ngược
        total_vat_8: totalVat8,
        total_cuoc_co_vat: totalCuocCoVat,
        total_khoan_tru_17: totalKhoanTru17,
        total_cuoc_sau_tru_17: totalCuocSauTru17,
        total_cuoc_ra: totalCuocRa,
        total_tien_duong: totalTienDuong,
        total_lift_on_fee: totalLiftOn,
        total_lift_off_fee: totalLiftOff,
        total_phat_sinh: totalPhatSinh,
        total_dau_lit: totalDauLit,
        total_fuel_cost: totalFuelCost,
        total_phoi_advance: totalPhoiAdvance,
        total_direct_cost: totalDirectCostBeforeFuel,
        total_company_cost: totalCompanyCost,
        // Hợp đồng dữ liệu thống nhất với trip.service/overview: temp_profit = chênh lệch sau khoản trừ 17% và chi phí công ty (chưa trừ lương).
        temp_profit: marginAfterDeduction17,
        margin_after_deduction_17: marginAfterDeduction17,
        // Chỉ để đối chiếu: cước gốc trừ chi phí trực tiếp trước tiền dầu (chỉ tiêu cũ).
        profit_before_deduction: tempProfitBeforeDeduction,
        fuel_missing_rows: fuelMissingRows,
        fuel_missing_liters: fuelMissingLiters,
        is_provisional: fuelMissingRows > 0,
        provisional_note: fuelMissingRows > 0
          ? `Tạm tính: ${fuelMissingRows} cuốc (${fuelMissingLiters} lít dầu) chưa có giá dầu ngày chạy nên tiền dầu chưa được tính vào chi phí.`
          : null,
      },
      duplicates,
      rows,
    };
  }

  /**
   * Chuẩn hóa chuỗi ngày Excel sang YYYY-MM-DD
   */
  static normalizeDateString(rawVal, isThang1 = false, defaultYear = 2026) {
    if (!rawVal) throw Error('Thiếu ngày chạy trong Excel');
    const str = rawVal.toString().trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      if (isThang1 && str.startsWith('2025-01-')) return '2026-' + str.slice(5);
      return str;
    }

    const parts = str.split(/[/.-]/);
    if (parts.length >= 2) {
      const d = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10);
      let y = parts[2] ? parseInt(parts[2], 10) : defaultYear;

      if (y < 100) y += 2000;
      if (isThang1 && m === 1 && y === 2025) y = 2026;

      const date = new Date(Date.UTC(y, m - 1, d));
      if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
        throw Error('Ngày Excel không hợp lệ: ' + str);
      }
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }

    throw Error('Không đọc được ngày Excel: ' + str);
  }

  /**
   * Thực hiện nạp toàn bộ danh sách dòng đã duyệt vào cơ sở dữ liệu
   */
  static commitImport({ rows, filename, sheetName, fileHash = null, user, ipAddress = null, confirmDuplicates = false, skipFileCheck = false }) {
    // Tên sheet trong file có thể có khoảng trắng cuối ("T11-2026 "); chỉ lưu bản đã trim.
    const storedSheetName = String(sheetName || '').trim() || null;
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error('Không có dòng dữ liệu nào để nhập');
    }

    const invalid = rows.find(row => row.number_errors?.length);
    if (invalid) throw Error(invalid.number_errors[0]);

    const signature = fileHash || createHash('sha256').update(JSON.stringify(rows)).digest('hex');
    if (!skipFileCheck) {
      const previous = db.prepare("SELECT id,total_rows FROM import_batches WHERE file_hash=? AND status='ACTIVE'").get(signature);
      if (previous) return { batch_id: previous.id, inserted_count: 0, already_imported: true };
    }
    const batchId = uuidv4();
    const now = new Date().toISOString();

    let totalRev = 0;
    let totalCost = 0;
    const insertedTrips = [];

    const MASTER_TABLES = ['customers', 'vehicles', 'routes', 'subcontractors', 'ports'];
    const masterBefore = {};
    for (const t of MASTER_TABLES) masterBefore[t] = new Set(db.prepare(`SELECT id FROM ${t}`).all().map((x) => x.id));
    let skippedDuplicates = 0;
    const emptyResult = db.transaction(() => {
      this.assignRowSignatures(rows.filter((r) => !r.row_signature));
      const liveSigs = this.loadImportedSignatures();
      for (const r of rows) {
        if (!confirmDuplicates && r.row_signature && liveSigs.has(r.row_signature)) {
          skippedDuplicates += 1;
          continue;
        }
        if (r.row_signature) liveSigs.add(r.row_signature);
        const baseRev = Number(r.base_revenue ?? r.cuoc_goc ?? r.trip_revenue ?? 0);
        totalRev += baseRev;
        totalCost +=
          (Number(r.subcontractor_cost) || 0) +
          (Number(r.toll_fee) || 0) +
          (Number(r.lift_on_fee) || 0) +
          (Number(r.lift_off_fee) || 0) +
          (Number(r.other_costs) || 0);

        const created = createTrip({
          tripData: {
            trip_date: r.trip_date,
            stt_source: r.stt_source || r.stt || null,
            is_subcontractor: r.is_subcontractor ? 1 : 0,
            vehicle_plate: r.vehicle_plate || 'XE NGOÀI',
            subcontractor_name: r.subcontractor_name || null,
            customer_name: r.customer_name,
            route_name: r.route_name || null,
            container_number: r.container_number || null,
            // Ô loại cont trống trong Excel: giữ trống, không tự gán 40DC (CHUAN_NGHIEP_VU_EXCEL.md mục 6). Sửa 25/11/2026.
            container_size: r.container_size || '',
            container_type_raw: r.container_type_raw || r.container_size || '',
            lift_on_location: r.lift_on_location || null,
            lift_on_fee: r.lift_on_fee || 0,
            lift_off_location: r.lift_off_location || null,
            lift_off_fee: r.lift_off_fee || 0,
            phoi_advance_amount: r.phoi_advance_amount || 0,
            phoi_raw_source_value: r.phoi_raw_source_value || '',
            phoi_is_non_financial_note: Boolean(r.phoi_is_non_financial_note),
            phoi_payment_term_type: r.phoi_payment_term_type || 'CHUA_DAT',
            base_revenue: baseRev,
            trip_revenue: baseRev,
            subcontractor_cost: r.subcontractor_cost || 0,
            toll_fee: r.toll_fee || 0,
            fuel_liters: r.fuel_liters || 0,
            other_costs: r.other_costs || 0,
            customer_payment_status: r.customer_payment_status || 'CHUA_TT',
            subcontractor_payment_status: r.subcontractor_payment_status || 'CHUA_TT',
            payment_terms: r.payment_terms || null,
            group_id: r.group_id || null,
            source_type: 'EXCEL',
            notes: r.notes || null,
          },
          user,
          ipAddress,
        });

        const { issues: _omitIssues, ...rawRow } = r;
        db.prepare(`
          UPDATE trips 
          SET source_file = ?, source_sheet = ?, source_row = ?, raw_data = ?, updated_at = created_at
          WHERE id = ?
        `).run(filename || null, storedSheetName, r.source_row || null, JSON.stringify({ batch_id: batchId, ...rawRow }), created.id);

        insertedTrips.push(created);

        // Tự động tạo danh mục tương ứng nếu chưa tồn tại
        if (r.customer_name) {
          db.prepare('INSERT OR IGNORE INTO customers (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
            uuidv4(), r.customer_name, now, now
          );
        }
        if (r.vehicle_plate && r.vehicle_plate !== 'XE NGOÀI' && (r.vehicle_plate.startsWith('15C') || r.vehicle_plate.startsWith('15H'))) {
          db.prepare("INSERT OR IGNORE INTO vehicles (id, plate_number, vehicle_type, status, created_at, updated_at) VALUES (?, ?, 'TRACTOR', 'ACTIVE', ?, ?)").run(
            uuidv4(), r.vehicle_plate, now, now
          );
        }
        if (r.route_name) {
          db.prepare('INSERT OR IGNORE INTO routes (id, route_name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
            uuidv4(), r.route_name, now, now
          );
        }
        if (r.is_subcontractor && r.subcontractor_name) {
          db.prepare('INSERT OR IGNORE INTO subcontractors (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
            uuidv4(), r.subcontractor_name, now, now
          );
        }
      }

      if (insertedTrips.length === 0) {
        return { batch_id: null, inserted_count: 0, skipped_duplicates: skippedDuplicates, already_imported: true };
      }

      db.prepare(`
        INSERT INTO import_batches (
          id, batch_name, file_name, sheet_name, total_rows, total_revenue, total_cost, created_by, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
      `).run(
        batchId,
        `Nhập Excel ${filename || 'dữ liệu'} (${insertedTrips.length} cuốc)`,
        filename || null,
        storedSheetName,
        insertedTrips.length,
        totalRev,
        totalCost,
        user?.username || 'SYSTEM',
        now
      );

      const createdMaster = {};
      for (const t of MASTER_TABLES) {
        createdMaster[t] = db.prepare(`SELECT id FROM ${t}`).all().map((x) => x.id).filter((id) => !masterBefore[t].has(id));
      }
      db.prepare('UPDATE import_batches SET file_hash=?, notes=? WHERE id=?').run(signature, JSON.stringify({ created_master: createdMaster }), batchId);
      return null;
    })();
    if (emptyResult) return emptyResult;

    broadcastPLUpdate('TRIP_CREATED', {
      trigger: 'EXCEL_IMPORTED',
      reason: `Đã nạp thành công đợt nhập ${filename}: ${insertedTrips.length} cuốc xe`,
    });

    return {
      batch_id: batchId,
      inserted_count: insertedTrips.length,
      skipped_duplicates: skippedDuplicates,
      trip_ids: insertedTrips.map((t) => t.id),
      total_revenue: totalRev,
      total_cost: totalCost,
    };
  }

  /**
   * Hoàn tác toàn bộ các cuốc xe thuộc một đợt nhập Excel
   */
  static rollbackBatch({ batchId, user, force = false }) {
    if (!batchId) throw new Error('Mã đợt nhập (batchId) là bắt buộc');

    const batch = db.prepare('SELECT * FROM import_batches WHERE id = ?').get(batchId);
    if (!batch) throw new Error(`Không tìm thấy đợt nhập: ${batchId}`);
    if (batch.status === 'ROLLED_BACK') throw new Error(`Đợt nhập ${batchId} đã được hoàn tác trước đó.`);

    let createdMaster = {};
    try { createdMaster = JSON.parse(batch.notes || '{}').created_master || {}; } catch { createdMaster = {}; }
    const masterCleanup = { deleted: {}, kept_in_use: {} };
    let deletedCount = 0;
    db.transaction(() => {
      const trips = db
        .prepare('SELECT * FROM trips WHERE raw_data LIKE ?')
        .all(`%${batchId}%`)
        .filter((t) => {
          try {
            return JSON.parse(t.raw_data).batch_id === batchId;
          } catch {
            return false;
          }
        });
      for (const trip of trips) assertTripDocumentsOpen(trip);
      for (const trip of trips) {
        // Chặn hoàn tác nếu đã phát sinh giao dịch hoàn tiền phơi thực tế (Task T30)
        const hasActiveManualRefund = db.prepare(`
          SELECT 1 FROM eir_refunds r
          INNER JOIN eir_advances a ON r.advance_id = a.id
          WHERE a.trip_id = ? AND r.status = 'ACTIVE' AND r.is_tuoi = 0
          LIMIT 1
        `).get(trip.id);
        if (hasActiveManualRefund) {
          throw new Error(`Không thể hoàn tác: cuốc xe ${trip.trip_code} đã phát sinh giao dịch thu hoàn tiền phơi thực tế.`);
        }

        const isModifiedManually = trip.updated_at !== trip.created_at;
        if (
          !force &&
          (isModifiedManually ||
            db.prepare('SELECT 1 FROM trip_advances WHERE trip_id=? LIMIT 1').get(trip.id) ||
            db.prepare('SELECT 1 FROM expenses WHERE trip_id=? AND (source_component IS NULL OR updated_at<>created_at) LIMIT 1').get(trip.id) ||
            db.prepare('SELECT 1 FROM director_history WHERE record_id=? LIMIT 1').get(trip.id))
        ) {
          throw Error('Không thể hoàn tác: cuốc đã được chỉnh sửa, khóa hoặc có giao dịch liên quan.');
        }
      }
      for (const trip of trips) {
        db.prepare('DELETE FROM eir_refunds WHERE trip_id=?').run(trip.id);
        db.prepare('DELETE FROM eir_advance_history WHERE trip_id=?').run(trip.id);
        db.prepare('DELETE FROM eir_advances WHERE trip_id=?').run(trip.id);
        db.prepare('DELETE FROM expenses WHERE trip_id=?').run(trip.id);
        db.prepare('DELETE FROM containers WHERE trip_id=?').run(trip.id);
        db.prepare('DELETE FROM trip_advances WHERE trip_id=?').run(trip.id);
        db.prepare('DELETE FROM director_history WHERE record_id=?').run(trip.id);
        db.prepare('DELETE FROM trips WHERE id=?').run(trip.id);
        deletedCount++;
      }
      // Chỉ xóa danh mục do chính đợt nhập này tạo và không còn dữ liệu nào tham chiếu.
      const refQueries = {
        customers: (row) => db.prepare('SELECT 1 FROM trips WHERE customer_name=? UNION ALL SELECT 1 FROM eir_advances WHERE customer_name=? LIMIT 1').get(row.name, row.name),
        vehicles: (row) => db.prepare('SELECT 1 FROM trips WHERE vehicle_plate=? LIMIT 1').get(row.plate_number),
        routes: (row) => db.prepare('SELECT 1 FROM trips WHERE route_name=? LIMIT 1').get(row.route_name),
        subcontractors: (row) => db.prepare('SELECT 1 FROM trips WHERE subcontractor_name=? LIMIT 1').get(row.name),
        ports: (row) => db.prepare('SELECT 1 FROM trips WHERE lift_on_location=? OR lift_off_location=? UNION ALL SELECT 1 FROM containers WHERE pickup_yard=? OR dropoff_yard=? LIMIT 1').get(row.name, row.name, row.name, row.name),
      };
      for (const [table, ids] of Object.entries(createdMaster)) {
        if (!refQueries[table]) continue;
        masterCleanup.deleted[table] = 0;
        masterCleanup.kept_in_use[table] = 0;
        for (const id of ids) {
          const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
          if (!row) continue;
          if (refQueries[table](row)) {
            masterCleanup.kept_in_use[table] += 1;
          } else {
            db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
            masterCleanup.deleted[table] += 1;
          }
        }
      }
      db.prepare(`
        UPDATE import_batches 
        SET status = 'ROLLED_BACK', notes = ? 
        WHERE id = ?
      `).run(JSON.stringify({
        rolled_back_by: user?.username || 'SYSTEM',
        rolled_back_at: new Date().toISOString(),
        created_master: createdMaster,
        master_cleanup: masterCleanup,
      }), batchId);
    })();
    invalidateExcelMonthCache();

    return {
      success: true,
      batch_id: batchId,
      deleted_trips: deletedCount,
      master_cleanup: masterCleanup,
    };
  }
}
