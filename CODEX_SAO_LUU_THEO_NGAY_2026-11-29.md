# Chốt phiếu 1 trước khi làm phiếu giảm băng thông

Ngày 29/11/2026. Code sao lưu theo ngày đã commit ở `02e40f5`, dựa trên main `c0d476e`, và đã push nhánh `codex/daily-snapshots-2026-11-28`.

Đã đọc lại phiếu giao việc, AGENTS.md và CLAUDE.md. Chạy lại bộ `dailySnapshot.test.mjs` bằng Node 22.23.5: **17/17 PASS** (Supabase và adapter Excel giả lập; SQLite, mã hóa, durable queue, router và tiến trình xuất thật). Không thay code của phiếu 1 trong bước này.

Chi tiết file sửa, quy ước giữ đúng 30 ngày tính cả hôm nay, cách xuất SQLite riêng và hướng dẫn khôi phục có kiểm soát ở `CODEX_SAO_LUU_THEO_NGAY_2026-11-28.md`.

Giới hạn vẫn còn: cloud trả HTTP 403 cho nguồn SheetJS nên các bộ hồi quy phụ thuộc xlsx chưa chạy đầy đủ; chưa kiểm chứng Supabase/máy đang chạy thực tế. Không báo nghiệm thu production hoặc toàn bộ test đã đạt. Không bật Render hoặc nơi ghi thứ hai. Phiếu 2 sẽ tiếp nối commit này; chỉ hợp nhất/triển khai tại nơi ghi duy nhất sau khi hoàn thành các kiểm tra còn thiếu.
