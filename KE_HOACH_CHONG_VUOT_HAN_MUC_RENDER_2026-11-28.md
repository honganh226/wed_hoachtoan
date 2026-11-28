# Kế hoạch: chuyển về Render và không để hết hạn mức băng thông lần nữa

Lập ngày 28/11/2026 theo yêu cầu chủ dự án: **không phát sinh chi phí**, và không để Render bị ngừng vì hết băng thông như tháng 11.

## 1. Nguyên tắc

- **Không thêm thẻ thanh toán vào Render.** Khi không có thẻ, Render chỉ có thể *tạm ngừng* dịch vụ chứ không thể tính tiền. Vì vậy chi phí luôn bằng 0; việc cần chống là bị ngừng.
- Hạn mức gói Free: 5 GB băng thông gửi đi mỗi tháng. **Chỉ tiêu nội bộ: tối đa 3 GB/tháng** (60%), để dư chỗ cho tháng có nhập Excel hoặc sửa hàng loạt.
- **Chỉ một nơi ghi dữ liệu tại một thời điểm.** Hiện tại là máy chủ dự án (Cloudflare Tunnel). Khi Render chạy lại thì chỉ Render ghi. Không bao giờ để hai nơi cùng ghi lên Supabase, vì sẽ ghi đè lẫn nhau.

## 2. Tháng 11 hết hạn mức vì đâu, và đã sửa gì

| Nguồn | Tháng 11 | Hiện nay |
|---|---|---|
| Gửi dữ liệu lên Supabase mỗi lần lưu | 6,37 GB (khoảng 14 MB/lần trước 26/11, chưa nén) | 4–5 KB/lần (chỉ gửi phần thay đổi, `d4750db`), cộng 1,4 MB cho mỗi lần gộp (200 lần lưu mới gộp một lần) |
| Người dùng xem web | 1,06 GB (chưa nén) | Đã nén gzip: mở web khoảng 0,5 MB; một vòng 5 tab khoảng 2 MB |
| Sao lưu theo ngày (đã giao Codex) | chưa có | khoảng 43 MB/tháng |

Ước tính tháng 12 nếu **chưa làm mục 3**:
- Lưu dữ liệu: dưới 20 MB.
- Sao lưu theo ngày: khoảng 43 MB.
- Người dùng: khoảng 1,5–3 GB, nếu 25–50 lượt xem mỗi ngày.

**Người dùng xem web giờ là rủi ro chính.**

## 3. Việc sửa code trước khi bật lại Render

1. **Cho trình duyệt dùng lại dữ liệu chưa đổi.**
   - Hiện API trả `Cache-Control: no-store`, nên lần nào cũng tải lại toàn bộ (`/business/trips` 194 KB, `/business/debts` 136 KB, `/manage/trips` 239 KB), dù máy chủ đã có ETag và trả được 304.
   - Sửa: đổi thành `private, no-cache`, để trình duyệt hỏi lại và nhận 304 (vài trăm byte) khi dữ liệu không đổi.
   - Riêng các API tải file sao lưu, ảnh và SSE giữ `no-store`.
   - Ước giảm 70–90% lượt tải lặp.
2. **Bỏ tải trùng.** Mỗi lần chuyển tab gọi `/business/debts` hai lần. Mở web lúc đầu tải cả `/business/trips` lẫn `/manage/trips`.
3. **File giao diện** (`/assets/*`, tên có mã băm): đặt `Cache-Control: public, max-age=31536000, immutable`, để trình duyệt không phải hỏi lại.
4. **Đồng hồ băng thông trong web.**
   - Đếm số byte gửi đi mỗi tháng: phản hồi HTTP, cộng phần gửi lên Supabase. Lưu vào một bảng nhỏ trong DB, để vẫn còn sau khi khởi động lại.
   - Giám đốc xem được ở màn "Cẩm nang & Quản trị".
   - Ngưỡng:
     - **60%** (3 GB): hiện cảnh báo vàng cho giám đốc.
     - **80%** (4 GB): cảnh báo đỏ, và tự chuyển sang "chế độ tiết kiệm": tắt tự làm mới khi có sự kiện realtime (chỉ làm mới khi bấm nút), gộp delta thưa hơn.
     - **95%**: hiện thông báo cho mọi người "sắp hết hạn mức tháng, hạn chế mở báo cáo".
   - Số đếm trong web sẽ thấp hơn số Render tính một chút (Render tính cả phần mào đầu TLS và header), nên các ngưỡng trên đã chừa khoảng dư.

Kiểm thử: đo lại một vòng 5 tab, mục tiêu dưới 0,5 MB khi dữ liệu không đổi. Chạy lại toàn bộ test như các đợt trước.

## 4. Ngày Render chạy lại: các bước chuyển (theo đúng thứ tự)

Bổ sung Codex 29/11: trước bước 1, hợp nhất cả phiếu sao lưu và giảm băng thông sau khi đã cài dependency đầy đủ/chạy hồi quy tại máy hiện tại. Đối chiếu `CODEX_SAO_LUU_THEO_NGAY_2026-11-28.md` và `CODEX_GIAM_BANG_THONG_2026-11-29.md`. Nhánh `codex/bandwidth-2026-11-29` chứa các commit theo đúng thứ tự; chưa coi Git push là đã triển khai. Không bật Render khi bản máy/Tunnel vẫn còn ghi. Sau bước 5, kiểm tra thêm thẻ băng thông và lịch daily; bộ đếm mới không có số đã dùng trước khi cài, vẫn phải xem Render Usage.

1. Vào dashboard Render, kiểm tra dịch vụ `cong-ty-van-tai` không còn ghi "Suspended". Việc này chủ dự án làm, hoặc Claude làm qua trình duyệt sau khi chủ dự án đã đăng nhập.
2. **Tắt bản trên máy**: dừng tab terminal `web local 5055`, rồi dừng tab `cloudflare tunnel`.
3. Gộp dữ liệu về bản đầy đủ: `cd server; npm run durable:compact`. Kết quả phải ghi "Đã gộp" hoặc "Không cần gộp".
4. Render: **Manual Deploy → Deploy latest commit**. Commit phải từ `d4750db` trở về sau, nên là bản đã có mục 3. Không để Render chạy bản cũ trước `d4750db`, vì bản cũ không đọc được phần thay đổi (delta).
5. Chờ `/api/v1/health` trả 200. Đăng nhập rồi đối chiếu số liệu với lần kiểm tra cuối trên máy: số cuốc, cước gốc, đã thu, còn phải thu.
6. Gửi lại link Render cho giám đốc. Bỏ link Tunnel.
7. Không bật lại bản trên máy. Nếu sau này phải chuyển ngược về máy, làm theo đúng các bước trên với chiều ngược lại: tắt Render (Suspend), gộp dữ liệu, rồi mới bật máy.

## 5. Theo dõi hằng tháng

- **Thứ Hai hằng tuần**: xem Render → Workspace → Usage (Bandwidth), so với đồng hồ trong web.
- Nếu trong tuần đầu tháng đã dùng quá 1 GB, xem lại người dùng mở web nhiều bất thường ở đâu (ví dụ có máy để tab mở và tự làm mới liên tục).
- Phương án dự phòng không tốn tiền: nếu sắp chạm 5 GB, chuyển tạm về chạy trên máy + Tunnel (như cuối tháng 11) theo mục 4, chiều ngược lại. Đầu tháng sau chuyển về Render.

## 6. Ai làm gì

- Mục 3 (sửa code): Claude hoặc Codex, theo quyết định của chủ dự án. Cần xong trước ngày Render chạy lại (dự kiến 1/12/2026).
- Mục 4 (chuyển máy chủ): Claude làm cùng chủ dự án; bước đăng nhập Render do chủ dự án làm.
- Mục 5 (theo dõi): chủ dự án, hoặc nhờ Claude kiểm tra.
