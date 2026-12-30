# Bàn giao PC 31/12/2026: gói đòi nợ

Nhánh `pc/2026-12-30`. **Chưa lên web thật**; `main` vẫn là `f8a1a5b`. Codex và Antigravity viết, build1 kiểm, MAIN duyệt và ghép.

**Làm gì:** màn Công nợ có nhóm nợ theo số ngày, hạn trả theo khách và theo chuyến, ngày khách hẹn trả, ngày khách trả tiền, lọc quá hạn và lỡ hẹn, sắp xếp nợ lâu nhất. Quy tắc ở `CHUAN_NGHIEP_VU_EXCEL.md`.

**File chính:** `server/src/services/customerTerms.service.js` (mới), `directorData.service.js`, `trip.service.js` (`batchPayTrips`), `excelMonthService.js` (`getDebtsData`), `business.routes.js` (`PUT /business/customer-terms`, `PUT /business/trip-due-date`); `client/src/utils/debtAging.js`, `DebtAgingPanel.jsx`, `CustomerTermsForm.jsx`, `TripDueDateCell.jsx`, `DirectorDebtsView.jsx`.

**Dữ liệu:** không thêm bảng hay cột. Chuyến có thêm `customer_paid_date`, `customer_due_date` trong `director_records`; khách dùng entity `customer_terms`. Chỉ Giám đốc và Kế toán thấy và sửa.

**Cần biết:**
- Quay về `f8a1a5b`: tiền không sai, nhưng chuyến nào bị sửa trong lúc chạy bản cũ sẽ mất ngày trả và hạn riêng của chuyến đó.
- Hạn của khách và ngày hẹn có kiểm phiên bản và nhật ký, nhưng không có nút hoàn tác và không chịu khóa sổ. Hạn riêng của chuyến thì có đủ.
- Thu gộp nay từ chối ngày trống, sai hoặc ở tương lai.

**Kết quả:** 30/30 file test và build đạt; đã bấm thử vai kế toán ở máy tính và 375px với dữ liệu giả; Thư ký, Quản lý khu không đọc hay sửa được. build1 đối chiếu 77 cuốc tháng 1: còn phải thu 163.400.000 ở cả bản cũ lẫn mới (dữ liệu thử đã đổi trạng thái).
**Chưa kiểm:** Node 22/Linux cho bản này, Supabase thật, iPhone thật.

**Bước tiếp:** lên web cần chủ dự án đồng ý. **Tóm tắt gửi Codex:** thêm trường ngày cho chuyến phải đi qua `saveEntity`; tính tuổi nợ chỉ ở `debtAging.js`.
