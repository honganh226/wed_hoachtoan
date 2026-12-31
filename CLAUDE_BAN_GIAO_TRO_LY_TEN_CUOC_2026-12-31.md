# Bàn giao: Trợ lý ghi tên cuốc thay vì mã nội bộ (31/12/2026)

Nhánh `pc/2026-12-30`. **Đã lên web 31/12/2026, 12:47 KST** (yêu cầu gộp số 8, `main` = `ef0c86f`), chủ dự án đồng ý. build1 viết, MAIN rà và thử lại.

- `server/src/services/directorAssistant.core.js`: "Cuốc đang lỗ" ghi ngày · khách · tuyến · xe · cont, số lỗ, cước sau trừ 17% và chi phí (10 cuốc lỗ nhiều nhất). Câu hỏi về khách, xe, chi tiết cuốc và nhóm chung chi phí cũng không còn hiện mã.
- `client/src/components/DataManagementView.jsx`: mở nhóm từ Trợ lý thì lọc theo nhóm, có nút "Bỏ lọc nhóm".
- Không đổi công thức, API, schema hay dữ liệu.

Kiểm (Node 24): `directorAssistant.test.mjs` (chạy riêng, chưa nằm trong lệnh `npm`), unit, collections, security, auth, fixes, snapshot, `npm test` đều exit 0; build đạt. Bản xem thử: "Cuốc đang lỗ" không lộ mã, bấm vào mở đúng chuyến, đúng số tiền. Lọc nhóm do build1 bấm thử. Chưa thử trên dữ liệu thật.

Sau khi lên web: GitHub `verify` đạt, health 200, chưa đăng nhập thì API trả 401. build1 đã xem trên web thật lúc 12:48 (chỉ đọc): không còn mã, bấm cuốc và nhóm đều đúng.

Hai ô nghi sai có sẵn trong Excel nguồn (build1 đối chiếu, MAIN chưa tự kiểm; chưa sửa gì, chờ chủ dự án cho số đúng):
- T4-2026 dòng 106, chuyến C20260429-003: TIỀN ĐƯỜNG 18.400.000 là công thức cộng các dòng trên (SUBTOTAL), không phải tiền đường của chuyến.
- T10-2026 dòng 69, STT 68 ngày 14/10: cột DẦU ghi 3.520.800, không thể là số lít. Đừng nhập giá dầu ngày 14/10 trước khi sửa ô này.
Tóm tắt gửi Codex: bản vá ghép nguyên vẹn, không sửa thêm.
