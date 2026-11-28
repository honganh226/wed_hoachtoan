# Giao việc cho Codex: cảnh báo ngày khi nhập Excel, thống nhất làm tròn VAT, cải thiện form "Nhập chi phí"

Người giao: Claude, theo yêu cầu chủ dự án ngày 29/11/2026 ("Viết phiếu 1-2-3").
Repo: `honganh226/wed_hoachtoan`, nhánh `main` (bản mới nhất khi giao: `fc4859b`).
Đọc trước: `AGENTS.md`, `CLAUDE.md` (mục 0 về quy tắc tiền, mục 2, 5), `CHUAN_NGHIEP_VU_EXCEL.md`, `CHUAN_FILE_KE_HOACH_2026.md`.

Ba việc độc lập. Làm theo thứ tự 1 → 2 → 3, **mỗi việc một commit**. Đẩy lên nhánh riêng `codex/excel-lamtron-chiphi-2026-11-29`, không đẩy thẳng `main`. Khi Render chạy lại, `main` tự deploy, nên Claude sẽ kiểm tra rồi mới gộp.

---

## Việc 1. Nhập Excel: cảnh báo ngày lệch năm/tháng so với tên sheet

**Vấn đề thật đã xảy ra:** sheet `T7-2026` của file `references/KẾ HOẠCH 2026(M).xlsx`, dòng 78–94, gõ ngày `22/7/2027`–`24/7/2027`. Web nhập đúng như file, nên 16 cuốc mang năm 2027 mà không ai biết. Ngày 28/11/2026 chủ dự án đã cho sửa tay về 2026.

**Cần làm** (`server/src/services/excelImportService.js`, hàm `parseAndPreview`; dòng có `raw_date`/`trip_date` khoảng dòng 560; mảng `warnings` khoảng dòng 628):
- Đọc tháng/năm từ tên sheet sau khi trim: `T7-2026`, `T11-2026 `, `T1-26`. Năm 2 số hiểu là 20xx. Không đọc được thì bỏ qua kiểm tra, không báo lỗi.
- Với mỗi dòng có `trip_date`:
  - **năm khác năm của sheet**: gắn cờ cảnh báo cho dòng (ví dụ `date_warning: 'Năm 2027 khác năm của sheet T7-2026'`);
  - **tháng lệch quá 1 tháng** so với tháng của sheet: cũng cảnh báo. Lệch đúng 1 tháng (cuốc đầu/cuối tháng ghi sang sheet bên cạnh) thì không cảnh báo.
- Thêm vào `warnings` một dòng tổng hợp, ví dụ: "16 dòng có ngày lệch năm/tháng so với tên sheet: dòng 78, 79, … — kiểm tra lại file trước khi nhập."
- **Chỉ cảnh báo, không chặn nhập, không tự sửa ngày.** Đổi ngày là quyết định của chủ dự án.
- Giao diện (`client/src/components/ExcelImportModal.jsx`, bảng xem trước): tô nổi các dòng có cảnh báo ngày và hiện cảnh báo tổng ở đầu bảng xem trước. Nút nhập vẫn bấm được.

**Test bắt buộc:**
- Tạo workbook bằng SheetJS trong test: sheet `T7-2026` có 1 dòng ngày 22/7/2027 và 1 dòng 31/7/2026 → chỉ dòng 2027 bị cảnh báo.
- Sheet `T1-26`: dòng 31/12/2025 không bị cảnh báo (lệch 1 tháng); dòng 15/3/2026 bị cảnh báo.
- Tên sheet có khoảng trắng cuối vẫn đọc được tháng/năm.
- Sheet không có tháng/năm trong tên: không cảnh báo.

---

## Việc 2. Thống nhất làm tròn VAT 8% và khoản trừ 17% ở giao diện

**Quy tắc đã chốt** (CLAUDE.md mục 0):
- Trên **mỗi cuốc**: `vat = round(cuoc_goc × 0,08)`, `khoan_tru_17 = round(cuoc_co_vat × 0,17)`.
- **Tổng kỳ = cộng các dòng đã làm tròn, không làm tròn trên tổng.**
- Khách trả **cước gốc** (không trả VAT): công nợ = max(0, cước gốc − đã thu − đối trừ).

**Chỗ đang sai** (client tự tính VAT trên tổng khi máy chủ thiếu trường):
- `client/src/components/DirectorDebtsView.jsx` dòng 357–358: `Math.round((c.total_revenue || 0) * 0.08)` và `* 1.08` trên **tổng của khách**.
- Cùng file dòng 544: `Math.round((receivables.total_receivable || 0) * 0.08)` trên **tổng phải thu**.
- Cùng file dòng 1097: `Math.round(cuocGoc * 1.08)` cho một cuốc. Cách này đúng vì chỉ tính một cuốc (round(g×1,08) = g + round(g×0,08) khi g là số nguyên), nhưng nên dùng chung hàm.

**Cần làm:**
- Rà **toàn bộ** `client/src` để tìm phép nhân trực tiếp `0.08`, `1.08`, `0.17`, `0.83`, `0.8964` trên tổng nhiều cuốc. Thay bằng:
  - số máy chủ đã trả (ưu tiên), hoặc
  - tổng các dòng tính bằng `calculateFareBreakdown`/`computeTripFinancials` trong `client/src/utils/tripFinancials.js`.
- Không sửa công thức trong `tripFinancials.js` (server và client). Nếu thấy cần sửa thì dừng lại và ghi vào file bàn giao, không tự sửa.
- Kiểm tra máy chủ (`/api/v1/business/debts`) đã trả sẵn các tổng VAT/có VAT đã cộng theo dòng chưa. Nếu chưa, thêm ở máy chủ (cộng theo dòng), để client không phải tự tính.
- Ghi vào file bàn giao danh sách mọi chỗ đã đổi: file, dòng, trước và sau.

**Test bắt buộc:**
- Test số liệu tháng 1/2026 (77 cuốc, dùng `src/tests/helpers/seedJanuary.mjs`): tổng VAT ở công nợ = **27.056.000**, có VAT **365.256.000**, trừ 17% **62.093.520**, sau trừ **303.162.480** (số chuẩn trong CLAUDE.md).
- Một ví dụ cho thấy làm tròn trên tổng khác cộng theo dòng: chọn 3 cuốc có cước lẻ, tổng VAT phải bằng cộng từng dòng.
- `cd client; npm run build` đạt.

---

## Việc 3. Form "Nhập chi phí" (màn Chuyến xe)

File `client/src/components/ExpenseEntryModal.jsx`, mở từ `client/src/App.jsx` (khoảng dòng 1309). Danh sách cuốc lấy bằng `fetchTrips(50)` (App.jsx khoảng dòng 216).

**3a. Chọn được mọi cuốc**
- Hiện chỉ chọn được 50 cuốc gần nhất theo ngày. Thêm ô tìm cuốc theo mã cuốc, khách, số cont, biển số hoặc ngày.
- Nguồn dữ liệu: dùng danh sách nghiệp vụ có sẵn (`fetchBusinessTripsApi`; đã có bộ nhớ tạm và trả 304 nên không tốn thêm băng thông), hoặc thêm tham số tìm kiếm ở máy chủ.
- Khi mở từ một cuốc cụ thể (`targetTrip`), vẫn chọn sẵn đúng cuốc đó như hiện nay.

**3b. Vé BOT vào đúng mục "tiền đường"**
- Hiện chi phí tạo qua `POST /api/v1/expenses` (`createExpense` trong `server/src/services/expense.service.js`) **không có `source_component`**, nên bị tính vào "phát sinh" (`additional_expenses`). Chênh lệch vẫn đúng, nhưng hiển thị sai dòng.
- Khi tạo qua bảng giám đốc (`/manage`, hàm `saveEntity` trong `directorData.service.js`), web đã có bảng đổi `expense_type` → `source_component` (`TOLL_BOT → toll_fee`, `LIFT_ON → lift_on_fee`, ...) rồi gọi `syncTripExpenseComponent`. Hãy dùng chung cách này cho `createExpense`/`updateExpense`/`deleteExpense`/`batchSaveTripExpenses`. Đưa bảng đổi ra một hàm dùng chung, không chép hai nơi.
- **Rủi ro phải xử lý:** `syncTripExpenseComponent` đặt cột của cuốc = TỔNG các dòng chi phí cùng `source_component`.
  - Nếu một cuốc có `toll_fee` hoặc `lift_on_fee` do nhập Excel hay form tạo cuốc mà **không có dòng chi phí tương ứng** trong bảng `expenses`, thì thêm một vé BOT sẽ **ghi đè mất** số cũ.
  - Phải kiểm tra trường hợp này. Nếu có, chuyển số cũ thành một dòng chi phí trước khi cộng, để tổng sau = số cũ + số mới. Hoặc chọn cách an toàn khác, ghi rõ trong bàn giao.
  - Dữ liệu tham khảo (ngày 28/11): 263 cuốc có `toll_fee > 0` và có 263 dòng `TOLL_BOT/toll_fee` trong `expenses`.
- **Không sửa dữ liệu đã có.** Không chạy migration chuyển chi phí cũ từ "phát sinh" sang "tiền đường". Chỉ áp cho lần nhập mới, và ghi trong bàn giao là dữ liệu cũ chưa đổi.
- Khóa sổ vẫn phải chặn như hiện nay (trả 423).

**Test bắt buộc** (thêm vào `server/src/tests/`, gộp vào `npm run test:fixes`):
- Vé BOT 150.000 qua `/expenses` → `tien_duong` của cuốc tăng 150.000; "phát sinh" không đổi; chênh lệch giảm đúng 150.000. Sửa thành 200.000 hoặc xóa → số trở về đúng.
- Cuốc có sẵn `toll_fee = 100.000` (không có dòng chi phí) → thêm BOT 50.000 → `tien_duong` = **150.000**, không phải 50.000.
- Loại chi phí không có trong bảng đổi (ví dụ `REPAIR`) vẫn vào "phát sinh" như cũ.
- Tháng đã khóa sổ → bị chặn.
- Màn hình: tìm được cuốc ngoài 50 cuốc gần nhất (test logic lọc, hoặc chạy thử tay rồi ghi lại).

---

## Kiểm thử chung

- Chạy lại toàn bộ: `npm test`, `npm run test:fixes`, `test:security`, `test:auth`, `test:collections`, `node src/tests/codexVerification33Cases.test.mjs`, `node src/tests/excelImportDates.test.mjs`; `cd client; npm run build`.
- **Biết trước:** môi trường của Codex lần trước không tải được `xlsx` (cdn.sheetjs.com trả 403), nên nhiều bộ test không chạy được. Không đổi phiên bản `xlsx`, checksum hay TLS để lách. Ghi rõ bộ nào chạy được, bộ nào không; Claude sẽ chạy lại đầy đủ trên máy chủ dự án.
- Nếu có `server/.env` thì tạm đổi tên khi chạy test, để test không gọi Supabase thật.

## Ràng buộc

- Không sửa dữ liệu vận hành, không reset hay seed. Không đổi công thức tiền đã chốt (VAT 8%, trừ 17%, công nợ theo cước gốc).
- Không đổi cách lưu `main`/`delta:*`/`daily:*`, không đổi cache API, đồng hồ băng thông hay phân quyền.
- Không in hay commit `.env`, khóa, dữ liệu khách hàng. Commit bằng `git -c core.autocrlf=false`, giữ kiểu xuống dòng của từng file (nhiều file client là CRLF). Không force-push.
- Không báo "đã triển khai". Claude kiểm tra rồi mới gộp vào `main`.

## Kết quả cần bàn giao

- Nhánh `codex/excel-lamtron-chiphi-2026-11-29`, 3 commit tương ứng 3 việc.
- File `CODEX_EXCEL_LAMTRON_CHIPHI_<ngày>.md` ở thư mục gốc, ghi:
  - file đã sửa;
  - danh sách chỗ làm tròn đã đổi (việc 2);
  - cách xử lý rủi ro ghi đè (việc 3b);
  - kết quả từng bộ test;
  - phần chưa kiểm chứng.

## Tiêu chí hoàn thành

- [ ] Xem trước file Excel có ngày 2027 trong sheet T7-2026 hiện cảnh báo, ghi rõ số dòng; vẫn nhập được.
- [ ] Không còn chỗ nào ở client làm tròn VAT/17% trên tổng nhiều cuốc; tháng 1 ra đúng 27.056.000 / 365.256.000 / 62.093.520 / 303.162.480.
- [ ] Form "Nhập chi phí" tìm được mọi cuốc; vé BOT vào "tiền đường", không ghi đè số cũ.
- [ ] Test mới đạt; có file bàn giao.
