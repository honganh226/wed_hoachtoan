# Bàn giao: Trợ lý ghi tên cuốc thay vì mã nội bộ (31/12/2026)

Nhánh `pc/2026-12-30`. **Đã lên web 31/12/2026, 12:47 KST** (yêu cầu gộp số 8, `main` = `ef0c86f`), chủ dự án đồng ý. build1 viết, MAIN rà và thử lại.

- `server/src/services/directorAssistant.core.js`: "Cuốc đang lỗ" ghi ngày · khách · tuyến · xe · cont, số lỗ, cước sau trừ 17% và chi phí (10 cuốc lỗ nhiều nhất). Câu hỏi về khách, xe, chi tiết cuốc và nhóm chung chi phí cũng không còn hiện mã.
- `client/src/components/DataManagementView.jsx`: mở nhóm từ Trợ lý thì lọc theo nhóm, có nút "Bỏ lọc nhóm".
- Không đổi công thức, API, schema hay dữ liệu.

Kiểm (Node 24): `directorAssistant.test.mjs` (chạy riêng, chưa nằm trong lệnh `npm`), unit, collections, security, auth, fixes, snapshot, `npm test` đều exit 0; build đạt. Bản xem thử: "Cuốc đang lỗ" không lộ mã, bấm vào mở đúng chuyến, đúng số tiền. Lọc nhóm do build1 bấm thử. Chưa thử trên dữ liệu thật.

Sau khi lên web: GitHub `verify` đạt, health 200, chưa đăng nhập thì API trả 401. Bước tiếp: build1 xem "Cuốc đang lỗ" trên web thật, chỉ đọc.
Tóm tắt gửi Codex: bản vá ghép nguyên vẹn, không sửa thêm.
