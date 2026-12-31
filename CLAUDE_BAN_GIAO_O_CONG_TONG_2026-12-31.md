# Bàn giao: giữ lại ô cộng tổng khi đưa Excel lên (31/12/2026)

Nhánh `pc/2026-12-30`. **Đã lên web 31/12/2026, 13:09 KST** (yêu cầu gộp số 9, `main` = `14faf5d`), chủ dự án đồng ý. Codex viết, build1 kiểm, MAIN rà và thêm ca thử hoàn tác.

- `server/src/utils/excelCheck.js`: nhận ra ô tiền/dầu trên dòng chuyến dùng SUM, SUBTOTAL, AGGREGATE cộng nhiều dòng. Phép tính thường (`=9000000+450000`, cộng trong cùng dòng) vẫn nhận.
- `excelImportService.js`, `excelSync.service.js`: ô đó là lỗi. Chuyến mới bị giữ lại; chuyến đã có thì ô đó không cập nhật, ô khác vẫn ghi. Dòng TỔNG vẫn bỏ qua như cũ. Dầu trên 1.000 lít vốn đã bị giữ lại, không đổi.
- `ExcelSyncModal.jsx`: mục "Ô ghi sai trong Excel" thêm ngày, khách, tuyến và báo khi web đang ghi đúng số sai đó.
- Không đổi công thức tiền, API, schema hay dữ liệu. Không tự sửa hai số sai đang có trên web.

- Lưu ý: chuyến dùng SUM nhiều dòng để ra cước thật (ví dụ ngày gộp) cũng bị giữ; người dùng gõ thẳng số.

Kiểm (Node 24): `excelSumRow20261231.test.mjs` (mới, build1: đọc cả sheet, dòng tổng, hoàn tác); `excelSumCell20261231.test.mjs` (mới); `excelSyncSua20261231.test.mjs` 73/73, thêm ca giữ ô tổng, xóa trắng rồi đưa lại, hoàn tác cả hai; unit, collections, security, auth, fixes, snapshot, `npm test` đều exit 0; build đạt. build1 đã thử với bản sao file thật và xem màn hình 1440, 375.

Sau khi lên web: GitHub `verify` đạt, health 200, chưa đăng nhập thì API trả 401. Chưa đưa file nào lên web thật để thử.
Bước tiếp: chủ dự án hoặc kế toán sửa T4 dòng 106 (tiền đường) và T10 dòng 69 (dầu) trong Excel rồi đưa lại cả file.
Tóm tắt gửi Codex: bản vá ghép nguyên vẹn, MAIN chỉ thêm ca thử.
