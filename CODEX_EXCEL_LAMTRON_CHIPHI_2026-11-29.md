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

Test mới `server/src/tests/debtFareRounding.test.mjs`: **8 assertion PASS**. Ba cuốc 7đ: VAT từng cuốc 1đ → tổng 3đ (làm tròn trên tổng chỉ 2đ); khoản trừ tổng theo dòng 3đ (làm tròn trên tổng có VAT sẽ 4đ). Có kiểm tra ưu tiên API và số 0 thật.

`server/src/tests/baseFareDebts.integration.test.mjs`: bổ sung đủ 77 cuốc, VAT **27.056.000**, có VAT **365.256.000**, trừ 17% **62.093.520**, sau trừ **303.162.480** với helper `seedJanuaryIfMissing`; thêm ca cước lẻ/API tổng và nợ theo cước gốc. **Chưa chạy được integration này vì thiếu xlsx/file Excel nguồn**, không gọi số chuẩn đã được kiểm chứng trong phiên này. Build client PASS; không thay schema/DB vận hành.

## Việc 3 — tìm cuốc và phân loại chi phí

Việc 2 đã commit `f07d4df` trước khi bắt đầu việc 3.

**3a — tìm mọi cuốc trong phạm vi quyền:**

- `client/src/components/ExpenseEntryModal.jsx`: ô tìm mã, khách, số cont, biển số hoặc ngày; debounce 300 ms, hủy request cũ, giữ cuốc đang chọn/`targetTrip` trong danh sách. Chỉ cho lưu khi đã tải xong đúng cuốc; bỏ kết quả chi phí của cuốc cũ đến muộn.
- `client/src/services/api.js`: mở rộng `fetchTrips(limit, search, {signal})`; các lời gọi cũ vẫn giữ hành vi cũ.
- `server/src/routes/data.routes.js`, `server/src/utils/expenseTripSearch.js`: thêm tham số `search` vào `/data/trips`. Giữ lọc quyền SQL cũ, tìm trước khi giới hạn 100 kết quả; hỗ trợ không dấu/không phân biệt hoa thường tên tiếng Việt và ngày d/m/yyyy hoặc ISO. Không đưa toàn bộ danh sách qua mạng. Khi có tìm kiếm, server đọc tập cuốc trong quyền vào bộ nhớ rồi lọc Unicode; chưa tối ưu bằng chỉ mục cho hàng trăm nghìn cuốc. Không sửa cache hay nới quyền `/business`.

**3b — dùng chung phân loại, bảo toàn số cũ:**

- `server/src/services/expenseComponents.service.js` mới chứa **một bảng đổi chung** từ loại chi phí sang thành phần, hàm sync được chuyển nguyên logic từ director service rồi dùng chung whitelist/alias, kiểm tra khóa và bảo toàn số cũ.
- `server/src/services/expense.service.js`: create/update/delete đều có transaction; BOT mới → `toll_fee`, nâng/hạ → `lift_on_fee`/`lift_off_fee`, các loại theo đúng bảng đã có. Sửa/xóa đồng bộ lại thành phần chuyến và overlay; batch dùng cùng các hàm, không nhận id của cuốc khác. Chi phí thành phần không được chuyển sang cuốc khác (cùng quy tắc của màn quản lý). Loại không có bảng đổi như REPAIR vẫn `source_component=NULL`, vào phát sinh. Dòng cũ NULL giữ NULL khi sửa, không tự chuyển thành BOT.
- `server/src/services/directorData.service.js`: gọi bảng đổi/hàm sync chung, bảo toàn trước thêm/sửa/xóa chi phí; undo đổi thành phần sync cả mục trước và sau để không để lại số cũ ở mục đã chuyển đi. Giữ re-export `syncTripExpenseComponent` để không phá nơi đang import.

Trước khi thay đổi một thành phần, trong cùng transaction, tính **phần chưa có dòng chi tiết = số trên chuyến/overlay − tổng expense cùng source_component**. Nếu phần này >0, tạo đúng một dòng giữ phần chênh đó, ghi audit rõ là bảo toàn khoản có sẵn, rồi mới thêm/sửa/xóa dòng được yêu cầu và sync tổng. Ví dụ 100.000đ chưa có dòng + BOT 50.000đ → dòng nền 100.000 + dòng mới 50.000 → tiền đường 150.000; xóa dòng mới vẫn còn 100.000. Nếu đã có 60.000 trong số 100.000, chỉ giữ thêm 40.000. Lỗi bất kỳ phải rollback cả dòng nền và dòng mới. Nếu tổng chi tiết đã lớn hơn số trên chuyến thì trả **409** yêu cầu đối chiếu, không đoán cách sửa.

**Không có migration mới, không chạy chuyển dữ liệu cũ.** Chỉ khi người dùng thực hiện thao tác chi phí mới, khoản thiếu dòng mới được bảo toàn tại chuyến liên quan. Dòng nền có ghi chú/audit và xuất hiện trong chi tiết, nên người tiếp nhận phân biệt được với khoản vừa chi thêm. Những dòng BOT lịch sử đang ở phát sinh chưa được chuyển mục. Giữ kiểm tra khóa ở ngày cũ, ngày mới và chuyến cha; không dùng ngày chi tháng khác để vượt khóa tháng chuyến.

Test `server/src/tests/expenseComponents20261129.test.mjs`: **13 ca HTTP/SQL + 1 ca Chromium PASS** với parser Excel không dùng được cô lập rõ ràng. Có đủ BOT 150k→200k→xóa, giữ nền 100k, thiếu một phần, nâng cont, REPAIR và NULL lịch sử, đổi loại, batch/rollback, lỗi sau tạo nền, đường quản lý/undo, từ chối số liệu không khớp, khóa 423, tìm ngoài 50 cuốc, scope AREA_MANAGER. Chromium thực sự mở màn Chuyến xe → Nhập chi phí, tìm khách không dấu, chọn cuốc cũ, thêm BOT, đối chiếu đúng cuốc trong DB; không có lỗi JavaScript. Không dùng dữ liệu doanh nghiệp.

`server/package.json`: gộp ba test mới vào cuối `test:fixes` (suite tổng vẫn cần dependency đầy đủ). `server/src/tests/helpers/isolateUnusedExcelParser.mjs` và `unavailableExcelParser.mjs` chỉ là loader/stub kiểm thử bổ sung; không được nạp trong app vận hành. Stub ném lỗi nếu gọi parser, không giả lập workbook cho test nhập Excel.

## Kiểm thử chung và phần chưa kiểm chứng

Node **22.23.5**; DB/allocations/backup/history ở thư mục tạm, biến Supabase để trống hoặc mock. Clone không có `server/.env`. Test tạo dữ liệu chỉ trong SQLite tạm riêng, không reset/seed hay sửa hệ thống vận hành.

| Bộ/lệnh | Kết quả phiên này |
| --- | --- |
| `excelImportDateWarnings.test.mjs --logic-only` | **7/7 logic PASS**, không đọc workbook |
| `debtFareRounding.test.mjs` | **8 assertion PASS** |
| `expenseComponents20261129.test.mjs` với loader cô lập parser | **13/13 HTTP/SQL PASS** |
| Cùng test, thêm `EXPENSE_BROWSER_DEPS_DIR` | **14/14 PASS**, gồm Chromium form thật và ghi SQLite tạm thật |
| `npm run test:unit --prefix server` | **108/108 PASS** |
| `npm run build --prefix client` | **PASS**, còn cảnh báo kích thước bundle lớn của Vite |
| JS/MJS syntax, diff whitespace có xét CRLF | **PASS** |
| `npm test --prefix server` | Math 108/108, sau đó **bị chặn thiếu xlsx**; không coi toàn bộ PASS |
| `npm run test:fixes --prefix server` | **Bị chặn thiếu xlsx** |
| `npm run test:security --prefix server` | **Bị chặn thiếu xlsx** |
| `npm run test:auth --prefix server` nguyên bản | **Bị chặn thiếu xlsx** |
| `npm run test:collections --prefix server` | **Bị chặn thiếu xlsx**; gồm test tháng 1 dùng `seedJanuaryIfMissing` |
| `node server/src/tests/codexVerification33Cases.test.mjs` | **Bị chặn thiếu xlsx** |
| `node server/src/tests/excelImportDates.test.mjs` | **Bị chặn thiếu xlsx** |
| `node server/src/tests/excelImportDateWarnings.test.mjs` mặc định | Chạy xong logic, **bị chặn thiếu xlsx** khi tới workbook thật |
| `node server/src/tests/expenseComponents20261129.test.mjs` nguyên bản | **Bị chặn thiếu xlsx** do import app kéo theo module Excel |
| Auth bổ sung với loader cô lập parser không dùng | **17 server + 13 client PASS** |
| `bandwidth20261129.test.mjs` bổ sung với loader, chạy từ `server/` | **7/7 PASS**, có kiểm tra assets build (không bỏ qua) |

Bản gốc các suite trên đã được gọi riêng với DB tạm, không gộp kết quả bị chặn thành PASS. CDN SheetJS vẫn bị proxy CONNECT 403. Không thay phiên bản xlsx, checksum, TLS, lockfile hoặc dependency của ứng dụng. Kiểm thử SQL/HTTP dùng loader chỉ thay import parser không được sử dụng; mọi truy vấn, service, transaction, auth/RBAC và Express đều thật. Kết quả bổ sung này **không thay thế hồi quy Excel/tháng 1**.

Chưa kiểm chứng: workbook SheetJS thực tế qua `parseAndPreview`, import/rollback thật, toàn bộ số tháng 1 từ file nguồn (77 cuốc và bốn tổng chuẩn đã thêm assertion, chưa được chạy thành công ở cloud), quyền/vận hành qua Tunnel/Render. Không tuyên bố đã triển khai. Không đổi hai file `tripFinancials.js`, schema DB, công thức, protocol durable, cache, meter hay middleware phân quyền.

## Cách tiếp nhận trên máy Claude

1. Checkout nhánh này; giữ đúng một nơi ghi Supabase. Chưa gộp `main` trước khi hoàn thành các kiểm tra còn thiếu vì `main` tự deploy Render.
2. Dùng Node 22, `npm ci --prefix server`, `npm ci --prefix client` từ nguồn chính thức, giữ integrity/TLS. Có file Excel tháng 1 riêng trên máy thì dùng cho helper tháng 1; không commit Excel doanh nghiệp.
3. Cách ly `.env` có khóa thật trước khi chạy test; dùng DB/backup/allocations tạm. Chạy đủ các lệnh nguyên bản trong bảng trên, đặc biệt `test:fixes`, `test:collections`, `excelImportDates` và `excelImportDateWarnings` với SheetJS thật, rồi build client. Khôi phục đúng tên `.env` khi xong.
4. Nếu chỉ tái lập kiểm thử bổ sung không đọc Excel: `node --import ./server/src/tests/helpers/isolateUnusedExcelParser.mjs server/src/tests/expenseComponents20261129.test.mjs`. Loader cần Node có `registerHooks` (đã kiểm tra bằng 22.23.5). Có thể cài Playwright Core và Chromium riêng ngoài repo rồi đặt `EXPENSE_BROWSER_DEPS_DIR` vào thư mục chứa dependency để bật ca trình duyệt. Không dùng loader cho app vận hành hoặc kiểm tra parser.
5. Trước triển khai, xem form cảnh báo năm 2027, đối chiếu tổng VAT theo cuốc, thử chi phí trên môi trường DB thử riêng. Chỉ sau nghiệm thu mới gộp và khởi động lại nơi ghi duy nhất; không bật thêm Render khi máy local còn ghi.

## Tóm tắt gửi Claude/Codex

Việc 1 `f049c3c`: cảnh báo ngày sheet, chỉ cảnh báo và có hàng nguồn, hiện cả hàng cảnh báo ngoài 40 dòng đầu. Việc 2 `f07d4df`: bỏ VAT trên tổng, ưu tiên API/tổng từng cuốc, không sửa công thức chuẩn. Việc 3 là commit cuối nhánh: tìm cuốc trên toàn tập được phép; chung mapping chi phí, BOT vào tiền đường; bảo toàn phần cũ chưa có dòng trong cùng transaction, rollback/khóa sổ/undo đúng; không chuyển dữ liệu NULL lịch sử. Logic cảnh báo 7, làm tròn 8 assertion, chi phí 13 + Chromium 1, unit 108, auth bổ sung 17+13, băng thông bổ sung 7 và build đạt. Hồi quy gốc/SheetJS/tháng 1 chưa chạy đủ do CDN 403. Chưa triển khai online, không đẩy main.
