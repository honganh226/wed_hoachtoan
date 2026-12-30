# Bàn giao PC 31/12/2026: gói đòi nợ

Nhánh `pc/2026-12-30`. **Đã lên web thật 31/12/2026 khoảng 01:02 giờ Hàn**: `main` = `cad71e9`, yêu cầu gộp số 2, chủ dự án đồng ý. Codex và Antigravity viết, build1 kiểm, MAIN duyệt và ghép.

**Làm gì:** màn Công nợ có nhóm nợ theo số ngày, hạn trả theo khách và theo chuyến, ngày khách hẹn trả, ngày khách trả tiền, lọc quá hạn và lỡ hẹn, sắp xếp nợ lâu nhất. Quy tắc ở `CHUAN_NGHIEP_VU_EXCEL.md`.

**File chính:** `server/src/services/customerTerms.service.js` (mới), `directorData.service.js`, `trip.service.js` (`batchPayTrips`), `excelMonthService.js` (`getDebtsData`), `business.routes.js` (`PUT /business/customer-terms`, `PUT /business/trip-due-date`); `client/src/utils/debtAging.js`, `DebtAgingPanel.jsx`, `CustomerTermsForm.jsx`, `TripDueDateCell.jsx`, `DirectorDebtsView.jsx`.

**Dữ liệu:** không thêm bảng hay cột. Chuyến có thêm `customer_paid_date`, `customer_due_date` trong `director_records`; khách dùng entity `customer_terms`. Chỉ Giám đốc và Kế toán thấy và sửa.

**Cần biết:**
- Quay về `f8a1a5b`: tiền không sai, nhưng chuyến nào bị sửa trong lúc chạy bản cũ sẽ mất ngày trả và hạn riêng của chuyến đó.
- Hạn của khách và ngày hẹn có kiểm phiên bản và nhật ký, nhưng không có nút hoàn tác và không chịu khóa sổ. Hạn riêng của chuyến thì có đủ.
- Thu gộp nay từ chối ngày trống, sai hoặc ở tương lai.

**Kết quả:** 30/30 file test và build đạt; đã bấm thử vai kế toán ở máy tính và 375px với dữ liệu giả; Thư ký, Quản lý khu không đọc hay sửa được. build1 đối chiếu 77 cuốc tháng 1: còn phải thu 163.400.000 ở cả bản cũ lẫn mới (dữ liệu thử đã đổi trạng thái).
GitHub kiểm đạt trên Linux/Node 22; build1 diễn tập lên web với Supabase giả đạt.
Chủ dự án đã kiểm trên web thật, báo đều đúng: tổng còn phải thu, đặt hạn rồi tải lại, ảnh phơi lưu trước lần cập nhật vẫn mở được. iPhone thật và in ra giấy chưa thử.

**Tóm tắt gửi Codex:** thêm trường ngày cho chuyến phải đi qua `saveEntity`; tính tuổi nợ chỉ ở `debtAging.js`.

## Giao diện: 4 việc nhỏ (31/12/2026)

Antigravity viết, Claude duyệt và chỉnh. Chủ dự án duyệt danh sách. Chỉ sửa `ExcelSyncModal.jsx`, `TripsListView.jsx`, `TripDetailDrawer.jsx`; không đổi máy chủ, công thức, quyền, dữ liệu.

- Nhập Excel: mục "Đã vào nhưng nên xem lại" gom theo loại ô, bấm mới mở.
- Danh sách chuyến: nút Tất cả / Chưa thu / Thiếu số cont / Chưa có giá dầu kèm số đếm; ô chọn cảnh báo thêm "Thiếu số cont".
- Danh sách chuyến trên máy tính: STT, Ngày, Khách đứng yên khi cuộn ngang; dòng "Tổng kết quả đang lọc" dính đáy khi cuộn dọc.
- Ngăn chi tiết: nút Trước / Sau to hơn, có vị trí như 4/59.
- Kiểm: 32/32 file test, build đạt; xem bằng tài khoản kế toán, dữ liệu giả, 1440, 1024 và 375 px. Chưa thử iPhone thật, chưa xem bằng vai trò khác.

## Lên web 31/12/2026 04:47 KST: phần đưa Excel lên và 4 việc giao diện

- Chủ dự án duyệt "Đưa lên web". Yêu cầu gộp số 3, GitHub kiểm đạt (Linux, Node 22), `main` = `3e3561f`.
- Kiểm web thật không đăng nhập: bản mới đã chạy, health 200, các đường dữ liệu và nhập Excel đều trả 401 khi chưa đăng nhập. Tài khoản thư ký đã xem trên bản thử, số lãi vẫn che.
- Chưa kiểm: màn hình sau đăng nhập trên web thật, đưa file Excel thật lên, bộ nhớ Render lúc đó. Lần đầu nên làm lúc vắng người dùng và xem bộ nhớ trên Render.

## Sửa sau khi rà lại (31/12/2026, đã lên web)

- Phần nhập Excel: xem mục "Kiểm lại và sửa đợt 2" trong `BAN_GIAO_EXCEL_2026-12-31.md`.
- Danh sách chuyến: số trên nút xem nhanh tính theo xe và ô tìm kiếm; mở chi tiết bằng bàn phím; bấm Trước / Sau thì bảng nhảy đúng trang; bàn phím không rơi ra ngoài ngăn; trình đọc màn hình báo vị trí chuyến.
- Không đổi công thức tiền, quyền hay cấu trúc bảng.
- Chủ dự án duyệt "Đưa lên web". Yêu cầu gộp số 4, GitHub kiểm đạt, `main` = `fce286c`, web chạy bản mới lúc 06:12 KST.
- Kiểm web thật khi chưa đăng nhập: health 200, các đường dữ liệu và nhập Excel trả 401. Chưa kiểm màn hình sau đăng nhập và đưa file thật.
