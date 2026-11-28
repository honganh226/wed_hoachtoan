# Bàn giao Excel, làm tròn và nhập chi phí — 29/11/2026

Nhánh `codex/excel-lamtron-chiphi-2026-11-29`, gốc `origin/main` tại `5072414`. Thực hiện lần lượt việc 1 → 2 → 3, mỗi việc một commit. Không đẩy main hoặc triển khai online.

Đã đọc AGENTS.md, CLAUDE.md, CHUAN_NGHIEP_VU_EXCEL.md và phiếu. `CHUAN_FILE_KE_HOACH_2026.md` không có trong checkout hoặc lịch sử các ref hiện có; bám quy tắc đã chốt và luồng nhập hiện tại, không sửa cấu trúc nguồn/ô gộp.

## Việc 1 — cảnh báo ngày so với sheet

- `server/src/utils/excelSheetDateWarning.js`: đọc T7-2026/T11-2026/T1-26 sau trim; khoảng cách tháng lịch cho phép ±1 tháng, kể cả qua giao năm (ngoại lệ được phiếu yêu cầu rõ). Khác năm ngoài khoảng này hoặc lệch trên một tháng sẽ cảnh báo.
- `server/src/services/excelImportService.js`: thêm `date_warning` cho từng dòng và tổng hợp số dòng/địa chỉ hàng Excel thật vào `warnings`. Không loại dòng, không chặn commit, không tự sửa ngày bởi tính năng cảnh báo.
- `client/src/components/ExcelImportModal.jsx`: hiển thị tổng cảnh báo, tô hàng và mô tả lỗi tại ô ngày. Hiển thị 40 hàng đầu **cộng mọi hàng cảnh báo** để hàng 78–94 cũng xuất hiện.
- `server/src/tests/excelImportDateWarnings.test.mjs`: 7 ca logic; chế độ mặc định còn tạo workbook bằng SheetJS và chạy preview thật cho các ca trong phiếu.

Lưu ý: quy tắc **đã có trước** sửa năm 2025 thành 2026 khi nhập mẫu tháng 1 vẫn giữ nguyên theo AGENTS.md. Cảnh báo đối chiếu ngày nguồn trước bước chuẩn hóa đó, để không báo nhầm ngày 31/12/2025 là cách tháng 1/2026 tới 11 tháng. Đây không phải thay đổi quy tắc sửa ngày lịch sử.

Kiểm tra việc 1: logic **7/7 PASS** bằng Node 22.23.5 (`node server/src/tests/excelImportDateWarnings.test.mjs --logic-only`); build frontend PASS; kiểm tra whitespace PASS. Chạy mặc định test workbook **bị chặn thiếu xlsx**. Kiểm tra lại CDN chính thức vẫn bị proxy CONNECT 403; không thay phiên bản/checksum/TLS để lách.

## Việc 2 — làm tròn theo cuốc

Việc 1 đã commit `f049c3c` trước khi bắt đầu việc 2.

Đã kiểm tra `/business/debts`: `excelMonthService.getDebtsData` cộng sẵn `vat_amount`, `cuoc_co_vat`, `khoan_tru_17`, `cuoc_sau_tru_17` theo dòng rồi cộng khách hàng; không cần đổi server/API.

Các chỗ đã đổi (dòng trước sửa thuộc main `5072414`; dòng sau có thể dịch khi thêm import):

| File, dòng trước | Trước | Sau |
| --- | --- | --- |
| `client/src/components/DirectorDebtsView.jsx:357` | VAT dự phòng = round(tổng cước khách × 0,08) | `customerFareTotals(c)`: ưu tiên tổng API; thiếu thì cộng VAT từ `calculateFareBreakdown` từng cuốc |
| Cùng file:358 | Có VAT dự phòng = round(tổng cước khách × 1,08) | Cộng có VAT từng cuốc bằng cùng helper |
| Cùng file:359 | Sau trừ thiếu API thì 0 | Helper cộng sau trừ từng cuốc, giữ ưu tiên API |
| Cùng file:542–546 | VAT dự phòng trên tổng phải thu; các tổng còn lại thiếu API thì 0 | `receivableFareTotals`: ưu tiên từng tổng API, còn thiếu thì cộng kết quả khách hàng đã tính theo dòng |
| Cùng file:1097 | Một cuốc: round(cước gốc × 1,08) | `calculateFareBreakdown(cuocGoc).cuoc_co_vat` (dùng hàm chung) |

File mới `client/src/utils/debtFareTotals.js` chỉ tổng hợp/đọc trường API, không sửa công thức chuẩn. Rà toàn bộ `client/src` các hệ số `0.08`, `1.08`, `0.17`, `0.83`, `0.8964`: không còn phép nhân trực tiếp ngoài file công thức chuẩn (giữ nguyên cả client/server).

Test mới `server/src/tests/debtFareRounding.test.mjs`: **7 assertion PASS**. Ba cuốc 7đ: VAT từng cuốc 1đ → tổng 3đ (làm tròn trên tổng chỉ 2đ); khoản trừ tổng theo dòng 3đ (làm tròn trên tổng có VAT sẽ 4đ). Có kiểm tra ưu tiên API và số 0 thật.

`server/src/tests/baseFareDebts.integration.test.mjs`: bổ sung đủ 77 cuốc, VAT **27.056.000**, có VAT **365.256.000**, trừ 17% **62.093.520**, sau trừ **303.162.480** với helper `seedJanuaryIfMissing`; thêm ca cước lẻ/API tổng và nợ theo cước gốc. **Chưa chạy được integration này vì thiếu xlsx/file Excel nguồn**, không gọi số chuẩn đã được kiểm chứng trong phiên này. Build client PASS; không thay schema/DB vận hành.

## Việc 3 — tìm cuốc và phân loại chi phí

Đang chờ hoàn tất việc 2; kết quả và cách bảo toàn chi phí nền sẽ cập nhật trong commit việc 3.
