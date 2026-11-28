// Adjacent calendar months are allowed, including December/January across years.
// This only describes a warning; it never changes the imported date.
export function excelSheetDateWarning(isoDate, sheetName) {
  const name = String(sheetName || '').trim();
  const sheet = /^T(0?[1-9]|1[0-2])[-_ ](\d{4}|\d{2})$/i.exec(name);
  const date = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(isoDate || ''));
  if (!sheet || !date) return null;
  const sheetMonth = Number(sheet[1]);
  const sheetYear = Number(sheet[2]) + (sheet[2].length === 2 ? 2000 : 0);
  const year = Number(date[1]), month = Number(date[2]);
  const distance = Math.abs((year - sheetYear) * 12 + month - sheetMonth);
  if (distance <= 1) return null;
  return year !== sheetYear
    ? `Năm ${year} khác năm của sheet ${name}`
    : `Tháng ${month} lệch quá 1 tháng so với sheet ${name}`;
}
