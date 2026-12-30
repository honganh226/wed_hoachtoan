# Khuôn nhập Excel doanh nghiệp từ ngày 07/11/2026

Nguồn chuẩn cấu trúc mới là file KẾ HOẠCH 2026(M).xlsx do chủ dự án cung cấp ngày 07/11/2026. Các lần nhập sau cần hỗ trợ workbook cùng khuôn này. Quy tắc tài chính tiếp tục theo CHUAN_NGHIEP_VU_EXCEL.md và các xác nhận đã chốt.

## Cấu trúc và cách nhập

- Workbook có bảng tổng hợp năm, các bảng chuyến theo tháng và các bảng phụ.
- Bảng SỐ LIỆU NĂM không phải danh sách chuyến. Chỉ lấy các sheet tháng người dùng xác nhận. Không cộng bảng tổng hợp vào doanh thu chuyến.
- Đợt đầu được chủ dự án cho phép nhập đủ 11 sheet T1-26 đến T11-2026, kể cả tên sheet có khoảng trắng cuối.
- BẢNG KÊ CƯỚC, CẤP TIỀN ĐG và PHƠI không tự nhập chung với các sheet tháng. Các bảng này cần luồng đối chiếu riêng để tránh trùng hoặc nhầm loại dữ liệu.
- Header tháng 1 ở hàng 2, các tháng còn lại thường ở hàng 1. Nhận cột theo tên thay vì vị trí cố định vì thứ tự/cột thay đổi theo tháng.
- Các dòng chỉ có STT, chưa có dữ liệu chuyến, là dòng mẫu. Bỏ qua có cảnh báo. Dòng có khách/cước nhưng thiếu ngày phải báo lỗi vị trí.

## Cột và ý nghĩa cần giữ

- NGÀY/NGÀY THÁNG/NGÀY CHẠY là ngày chạy. NGÀY TT là thông tin thanh toán riêng và không được ghi đè ngày chạy.
- STT, chủ hàng, tuyến, container, số xe, nhà xe ngoài, cước vào/ra, tiền đường, dầu, nâng/hạ, phơi và ghi chú đều cần bảo toàn nguồn.
- LOẠI ở các tháng sau là cột loại container. Không đọc BKS NGOÀI thành loại container.
- Cột 40 và 20 ở các tháng trước có thể tách riêng. Giữ loại 40FR/40RF và giá trị chưa phân loại đúng nguồn.
- Ngày gộp nhiều dòng lấy từ ô đầu vùng gộp thực tế. Không tự lấy ngày dòng trên khi không có vùng gộp.
- Giá trị chi phí/lượng trong ô gộp tính đúng một lần. Mã nhóm có định danh file và sheet để không gộp chi phí hai tháng chỉ vì trùng số dòng.
- Theo xác nhận cũ, ngày năm 2025 trong bảng tháng 1/2026 là lỗi gõ. Áp dụng sửa năm cho đúng sheet T1-26/T1-2026, giữ ô nguồn để truy vết.

## Bảo toàn và các điểm cần đối chiếu tiếp

Sau đợt này, từng chuyến nhập mới giữ source_file, source_sheet, source_row, batch_id và source_cells trong raw_data. source_cells giữ giá trị gốc và công thức nếu có, bao gồm cột chưa được ánh xạ. Không tự bỏ dữ liệu nguồn khi chuẩn hóa.

- Một số tháng có cột NÂNG HẠ gộp và KHÁC, BKS NGOÀI, HÓA ĐƠN, NGÀY TT. Các giá trị ngoài trường đã chuẩn hóa được giữ trong nguồn để triển khai tiếp. Không tự suy NÂNG HẠ gộp là tiền phơi nếu chưa được xác nhận.
- Sheet PHƠI riêng có nhiều khối ngang và dọc, không phải bảng chuyến. Cần đối chiếu với tiền phơi trên các bảng tháng trước khi nhập để tránh ghi nợ hai lần.
- Ngày hẹn/công nợ CN 30/60/90 ngày và ghi chú thanh toán một phần cần đối chiếu riêng khi mở rộng tính năng. Không dựng ngày thu hoặc số tiền đã thu từ ghi chú mơ hồ.
- Giá dầu nhập theo ngày chạy. Chưa có giá dầu thì lãi là tạm tính. Lương và các khoản ngoài sổ chuyến chưa được tự động trừ.
- Bảng tổng hợp năm có thể theo một xe hoặc phạm vi riêng. Không dùng số ở đó thay cho tổng toàn công ty khi chưa xác nhận phạm vi.

## Nghiệm thu các file cùng khuôn

Kiểm tra lựa chọn sheet trước khi đọc, nhận header ở hàng 1/2, ngày số Excel, ô gộp, dòng mẫu, đổi vị trí cột, khoảng trắng tên sheet, cột LOẠI, bảo toàn ô nguồn, chống nhập trùng và nhóm chi phí riêng từng sheet. Đối chiếu số dòng/cước từng tháng với dữ liệu nguồn trước và sau lưu Supabase.

Không tự thay đổi công thức hoặc gán ý nghĩa tài chính mới cho cột chưa rõ. Mọi khoản chưa đủ cơ sở phải được ghi nhận là cần đối soát khi hoàn thiện báo cáo.
