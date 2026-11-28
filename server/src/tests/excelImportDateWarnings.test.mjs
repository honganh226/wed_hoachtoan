import assert from 'node:assert/strict';
import { excelSheetDateWarning } from '../utils/excelSheetDateWarning.js';

const cases = [
  ['2027-07-22', 'T7-2026', /Năm 2027/],
  ['2026-07-31', 'T7-2026', null],
  ['2025-12-31', 'T1-26', null],
  ['2026-03-15', 'T1-26', /Tháng 3/],
  ['2027-11-15', 'T11-2026 ', /Năm 2027/],
  ['2027-07-22', 'Bảng kê', null],
  ['2027-01-01', 'T12-2026', null],
];
for (const [date, sheet, expected] of cases) {
  const result = excelSheetDateWarning(date, sheet);
  if (expected) assert.match(result, expected); else assert.equal(result, null);
}
console.log(`PASS sheet-date warning logic: ${cases.length} cases (no Excel parsing).`);

// Explicit limited mode for environments where the official SheetJS CDN is blocked.
// The normal invocation below requires the real locked SheetJS dependency.
if (!process.argv.includes('--logic-only')) {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { DatabaseSync } = await import('node:sqlite');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'excel-date-warnings-'));
  Object.assign(process.env, { NODE_ENV: 'test', IS_TEST: 'true',
    DB_PATH: path.join(temp, 'isolated.db'), GROUP_ALLOCATIONS_PATH: path.join(temp, 'groups.json'),
    EXCEL_PATH: path.join(temp, 'no-company-workbook.xlsx'),
    SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_SECRET_KEY: '' });
  new DatabaseSync(process.env.DB_PATH).close();
  const { default: XLSX } = await import('xlsx');
  const { ExcelImportService: service } = await import('../services/excelImportService.js');
  const { db } = await import('../db/database.js');
  try {
    function preview(sheetName, dates) {
      const wb = XLSX.utils.book_new();
      const rows = dates.map((date, index) => [index + 1, date, 'TEST CUSTOMER', 'TEST ROUTE', 1000000]);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
        ['STT', 'NGÀY CHẠY', 'CHỦ HÀNG', 'TUYẾN', 'CƯỚC VÀO'], ...rows,
      ]), sheetName);
      return service.parseAndPreview({ buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), filename: 'synthetic.xlsx', sheetName });
    }
    const july = preview('T7-2026', ['22/7/2027', '31/7/2026']);
    assert.match(july.rows[0].date_warning, /Năm 2027/);
    assert.equal(july.rows[0].trip_date, '2027-07-22', 'Warning never corrects the year.');
    assert.equal(july.rows[1].date_warning, null);
    assert.match(july.warnings.join('\n'), /1 dòng.*dòng 2/);
    assert.equal(july.new_count, 2, 'Warning must not remove a row from import.');
    const january = preview('T1-26', ['31/12/2025', '15/3/2026']);
    assert.equal(january.rows[0].date_warning, null);
    assert.match(january.rows[1].date_warning, /Tháng 3/);
    assert.match(preview('T11-2026 ', ['1/11/2027']).rows[0].date_warning, /Năm 2027/);
    assert.equal(preview('Bảng kê', ['22/7/2027']).rows[0].date_warning, null);
    console.log('PASS real SheetJS workbook previews: year, adjacent year/month, trimmed sheet, unknown sheet; rows stay importable.');
  } finally { db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
}
