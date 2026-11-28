# Bàn giao lịch sử, phân quyền/EIR và chụp bù — 29/11/2026

Đã `git pull --ff-only origin main`, bắt đầu từ `d9a3811`. Nhánh `codex/lichsu-test-saoluu-2026-11-29`; chỉ thực hiện phiếu cùng ngày, theo thứ tự 6 → 5 → 4, mỗi việc một commit. Không dùng/gộp nhánh bandwidth cũ. Đã đọc AGENTS.md, CLAUDE.md và CHUAN_NGHIEP_VU_EXCEL.md. Không triển khai online hoặc sửa dữ liệu vận hành.

## Việc 6 — kiểm tra chụp bù định kỳ

- `server/src/services/dailySnapshot.service.js`: thêm timer 30 phút bên cạnh timer khởi động 2 phút; cả hai `unref`, `stop()` hủy cả hai và cron. Kiểm tra metadata, chụp khi mới nhất quá 24 giờ; giữ kiểm tra ready/configured/test. Chặn hai đợt kiểm tra chạy đồng thời; giữ `dailyInFlight` trong hàm chụp hiện có.
- `server/src/tests/dailySnapshot.test.mjs`: inject repeat/cancelRepeat; kiểm tra 25h chụp một lần, 2h không chụp, metadata mới không chụp tiếp, stop hủy timer và callback cũ không chạy.

Kiểm thử: **18/18 PASS** bằng Node 22.23.5 với SQLite/crypto/router/queue/CLI thật, Supabase và adapter Excel giả lập như suite hiện có. Không thay định dạng payload, schema hoặc cách lưu main/delta/daily. Không thể tái tạo dữ liệu lịch sử trong lúc máy đã ngủ; kiểm tra bù chụp trạng thái hiện tại dưới ngày Việt Nam hiện tại. Chưa kiểm chứng giấc ngủ thật/máy chủ đang vận hành.

## Việc 5 — test khu vực và ảnh EIR

Việc 6 đã commit `bf6d306` trước khi bắt đầu việc 5.

- Test mới `server/src/tests/areaManagerEir20261129.test.mjs`, gộp cuối `test:security`: DB, tài khoản/khu A/B và uploads tạm; kiểm tra danh sách/search/chi tiết, chi phí, tạm ứng, EIR, tài khoản chưa có khu, đường giám đốc, ảnh PNG/JPEG thật qua multipart/base64, xem/xóa file thật, lỗi/khóa sổ/no-store.
- Lỗi tái hiện trực tiếp trước sửa: quản lý A sửa `trip_id` của chi phí cũ NULL sang cuốc B nhận 200. Sửa `security.middleware.js`: kiểm tra cả bản ghi cũ và tham chiếu cuốc/tài xế đích trên các thao tác expense/advance, kể cả evaluate; thêm guard tạm ứng theo id. Không nới quyền business/manage.
- `index.js`: ảnh trực tiếp `/uploads/eir/...` bổ sung kiểm tra khu của cuốc sở hữu, chặn quản lý chưa gán khu. Giữ private/no-store kể cả lỗi đăng nhập. Ca JSON quá dung lượng phát hiện lỗi xảy ra trước protectApi thiếu no-store; handler lỗi toàn cục nay giữ no-store đúng chính sách hiện có.
- `trip.routes.js`: kiểm tra cuốc tồn tại và khóa sổ **trước** multer; tránh file rác khi upload vào cuốc thiếu/đã khóa. File giả bị xóa; catch lỗi dịch vụ dọn file vừa tải và trả đúng 4xx.
- `eir.service.js`: cuốc không tồn tại trả 404, ảnh sai trả 400 thay vì 500 ở route; tên ảnh base64 dùng UUID tránh trùng trong cùng mili giây. PNG/JPEG upload/xem/xóa đều qua app thật.
- `utils/uploadPaths.js`: dùng chung đường dẫn cho service, multer và static; env tùy chọn `UPLOADS_DIR` để test ở thư mục tạm, mặc định vẫn `server/uploads`. Không thêm schema/migration.

Kết quả: **8/8 nhóm kiểm thử PASS**, auth/RBAC/HTTP/SQLite và file ảnh thật; chỉ cô lập parser SheetJS không sử dụng bằng loader test hiện có (`node --import ./server/src/tests/helpers/isolateUnusedExcelParser.mjs server/src/tests/areaManagerEir20261129.test.mjs`). Suite nguyên bản không loader vẫn cần xlsx; chưa kiểm chứng hệ thống vận hành.

## Việc 4 — thu gọn lịch sử

Sẽ thực hiện sau việc 5; số đo và tương thích sẽ ghi trong commit việc 4.
