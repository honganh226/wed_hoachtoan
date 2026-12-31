# Bàn giao: đăng nhập và Tổng quan theo mẫu A (31/12/2026)

Nhánh `pc/2026-12-30`. **Đã lên web 31/12/2026, 11:21 KST** (yêu cầu gộp số 6, `main` = `a228faa`). Codex viết, Claude duyệt, sửa thêm và kiểm.

## Đã đổi (chỉ phần giao diện `client/`)
- `LoginModal.jsx`, `LoginIllustration.jsx` (mới): trang đăng nhập toàn màn hình có tranh cảng; hộp đổi tài khoản dùng chung biểu mẫu. Mã QR giữ nguyên.
- `App.jsx`: thanh đầu trang, menu theo vai trò, thanh dưới trên điện thoại (dưới 768px, mục thừa vào "Thêm"). Trợ lý chỉ còn ở đầu trang.
- `BusinessOverviewView.jsx`, `overview/YearChart.jsx`, `overview/HouseFleet.jsx` (mới): 4 ô số, "Cần xử lý", biểu đồ 12 tháng, công nợ, đội xe nhà.
- `utils/tripFilters.js` (mới): chuyển nguyên hàm lọc và ánh xạ chuyến từ `TripsListView.jsx`, để "Cần xử lý" đếm giống danh sách chuyến. Đã so từng ký tự phần mã, không đổi.
- `enterprise-ui.css`: kiểu cho các phần trên.

Không đổi công thức tiền, API, schema hay dữ liệu.

## Cần biết
- Hai báo cáo nhúng cuối Tổng quan đã bỏ; nút "Xem báo cáo đầy đủ" mở tab Báo cáo. Hộp in báo cáo tháng kiểu cũ (`MonthlyBusinessReportSection`) không còn đường mở từ Tổng quan; in từ tab Báo cáo.
- Lọc "Xe nhà"/"Thuê ngoài": khách nợ và phải trả nhà xe vẫn tính cho cả công ty (API không tách), màn hình có ghi chú; tiền phơi theo phạm vi.
- VAT 8%, sau trừ 17% và tiền dầu nằm trong ngăn chi tiết khi bấm ô số.

## Kiểm tra
- `test:unit`, `collections`, `security`, `auth`, `fixes`, `snapshot`, `npm test`: đều exit 0. Build đạt.
- Bản xem thử (24 chuyến giả): giám đốc, kế toán, thư ký, quản lý khu; lọc tháng/quý/ngày/phạm vi; mọi ô và nút "Xem"; đăng xuất, sai mật khẩu, đổi tài khoản, mã QR; cỡ 1280, 1024, 375px.
- Chưa kiểm: điện thoại thật, in, dữ liệu thật.

## Bước tiếp
- Đã lên web: GitHub `verify` đạt, health 200, chưa đăng nhập thì API trả 401, trang đăng nhập mới hiện đúng. Chưa xem web thật sau khi đăng nhập; chủ dự án mở kiểm giúp.
- Còn lại: đồng bộ các màn khác theo mẫu A nếu chủ dự án chọn.

## Tóm tắt gửi Codex
Mẫu A đã ghép. Claude sửa thêm: nút đầu trang bị cắt và vạch 0 của biểu đồ trên điện thoại, mã chuyến dài, ghi chú phạm vi công nợ, ngày dd/mm/yyyy.
