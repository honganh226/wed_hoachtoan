# Bàn giao lịch sử, phân quyền/EIR và chụp bù — 29/11/2026

Đã `git pull --ff-only origin main`, bắt đầu từ `d9a3811`. Nhánh `codex/lichsu-test-saoluu-2026-11-29`; chỉ thực hiện phiếu cùng ngày, theo thứ tự 6 → 5 → 4, mỗi việc một commit. Không dùng/gộp nhánh bandwidth cũ. Đã đọc AGENTS.md, CLAUDE.md và CHUAN_NGHIEP_VU_EXCEL.md. Không triển khai online hoặc sửa dữ liệu vận hành.

## Việc 6 — kiểm tra chụp bù định kỳ

- `server/src/services/dailySnapshot.service.js`: thêm timer 30 phút bên cạnh timer khởi động 2 phút; cả hai `unref`, `stop()` hủy cả hai và cron. Kiểm tra metadata, chụp khi mới nhất quá 24 giờ; giữ kiểm tra ready/configured/test. Chặn hai đợt kiểm tra chạy đồng thời; giữ `dailyInFlight` trong hàm chụp hiện có.
- `server/src/tests/dailySnapshot.test.mjs`: inject repeat/cancelRepeat; kiểm tra 25h chụp một lần, 2h không chụp, metadata mới không chụp tiếp, stop hủy timer và callback cũ không chạy.

Kiểm thử: **18/18 PASS** bằng Node 22.23.5 với SQLite/crypto/router/queue/CLI thật, Supabase và adapter Excel giả lập như suite hiện có. Không thay định dạng payload, schema hoặc cách lưu main/delta/daily. Không thể tái tạo dữ liệu lịch sử trong lúc máy đã ngủ; kiểm tra bù chụp trạng thái hiện tại dưới ngày Việt Nam hiện tại. Chưa kiểm chứng giấc ngủ thật/máy chủ đang vận hành.

## Việc 5 — test khu vực và ảnh EIR

Sẽ cập nhật sau khi hoàn thành và commit việc 6.

## Việc 4 — thu gọn lịch sử

Sẽ thực hiện sau việc 5; số đo và tương thích sẽ ghi trong commit việc 4.
