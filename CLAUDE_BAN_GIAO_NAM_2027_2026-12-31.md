# Bàn giao: chọn năm báo cáo (31/12/2026)

Đã lên web 31/12/2026 10:42 KST (PR 5, main = f05f919, GitHub verify đạt, health 200, chưa đăng nhập thì API trả 401). Không đổi công thức, schema hay dữ liệu.

- `client/src/utils/reportYear.js`, `useReportPeriod.js`: năm có dữ liệu, năm mặc định (mới nhất có chuyến, không vượt năm nay), khoảng ngày tháng/quý.
- Chuyến xe, Công nợ, Tổng quan, Báo cáo tài chính, báo cáo 12 tháng: có ô chọn năm; "Tất cả các năm" gồm mọi chuyến; dòng tổng năm chỉ cộng đúng năm đó.
- `GET /business/debts`: `period_stats` có thêm `year_month_trip_counts`; trường cũ giữ nguyên.
- Bảng lương: kỳ tự sinh từ 01/2026 tới tháng này, mặc định tháng này; phản hồi muộn không đè kỳ mới; bỏ nhãn dữ liệu mẫu.
- Giá dầu: nút Hôm nay / Hôm qua. Cẩm nang: sửa mục VAT theo quy tắc cước gốc. Báo cáo bỏ nhãn IFRS/VAS.

Kiểm tra: unit, collections, security, auth, fixes, snapshot, `npm test` đều đạt; build đạt; bấm thử dữ liệu giả với ngày giả 05/01/2027, máy tính và 375px. Chưa thử bản in và iPhone thật.

Còn để ý: trang tính không ghi năm (ví dụ `T1-`) vẫn được hiểu là 2026; file năm mới phải đặt tên dạng `T1-27` hoặc `T1-2027`.
Bước tiếp theo: phần làm gọn giao diện chưa làm.
