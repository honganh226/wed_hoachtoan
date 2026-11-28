# Giao việc cho Codex: sao lưu theo ngày (giữ 30 ngày) trên Supabase

Người giao: Claude, theo yêu cầu chủ dự án ngày 28/11/2026.
Repo: `honganh226/wed_hoachtoan`, nhánh `main` (bản mới nhất khi giao: `8898af3`).
Đọc trước khi làm: `AGENTS.md`, `CLAUDE.md` (mục 0, 2, 7) và `CLAUDE_BAN_GIAO_2026-11-26.md` (phần `d4750db` về ghi tăng dần).

## 1. Vấn đề cần giải quyết

Hiện chưa có bản sao lưu theo ngày ở nơi an toàn:
- Supabase (bảng `hoachtoan_state`) chỉ giữ **trạng thái mới nhất**: dòng `main` (bản đầy đủ) cộng các dòng `delta:<revision>`. Nếu ai nhập sai hoặc xóa nhầm hàng loạt, không có bản của hôm trước để lấy lại.
- Sao lưu "offsite" lúc 23:59 (`server/src/services/offsiteBackup.service.js`) chỉ chạy **giả lập**, vì môi trường vận hành không có `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`. File `.sqlite` lưu trên ổ máy chủ, mà trên Render ổ này mất mỗi khi khởi động lại.

## 2. Thiết kế đã chọn (không cần tạo bảng hay schema mới trên Supabase)

Lưu bản sao theo ngày **ngay trong bảng `hoachtoan_state`**, mỗi ngày một dòng với `id = 'daily:YYYY-MM-DD'` (ngày theo giờ Việt Nam, dùng `getVietnamTodayIso` trong `utils/tripFinancials.js`).
- `payload`: bản đầy đủ, mã hóa giống dòng `main`, tức `encryptJson(JSON.stringify(captureState()))`, tiền tố `gz1:`. Dùng lại hàm sẵn có trong `durableState.service.js`, không viết mã hóa mới.
- `revision`: revision hiện tại của dữ liệu lúc chụp, ghi để đối chiếu. `payload_hash`: sha256 của JSON. `write_id`: uuid. `updated_at`: giờ chụp.
- Dung lượng: khoảng 1,4 MB mỗi ngày × 30 ngày ≈ 45 MB (gói Free của Supabase có 500 MB). Băng thông Render tăng khoảng 1,4 MB mỗi ngày, không đáng kể.

Lý do chọn: không phải đợi chủ dự án chạy SQL trên Supabase, dùng lại khóa mã hóa và quyền `service_role` sẵn có.

**An toàn với cơ chế hiện tại (bắt buộc giữ):**
- Khôi phục khi khởi động chỉ đọc `id=eq.main` và `id=like.delta:*`. Dòng `daily:*` không được lọt vào hai truy vấn này.
- Lệnh gộp (`compactState`) chỉ xóa `id=like.delta:*&revision=lte.N`. Không được xóa nhầm `daily:*`.
- Không ghi đè `main` và không tạo `delta:*`. Việc chụp theo ngày **chỉ đọc DB trong bộ nhớ** rồi POST hoặc ghi đè dòng `daily:<ngày>`.
- Chỉ chạy khi `durabilityStatus().ready === true` (đã khôi phục xong từ Supabase). Không chạy khi chưa cấu hình Supabase, khi đang ở chế độ test, hoặc khi DB tạm chưa khôi phục.

## 3. Việc cần làm

1. **Chụp mỗi ngày**: thêm vào lịch 23:59 sẵn có (`initOffsiteBackupScheduler`) hoặc thành một lịch riêng, cấu hình bằng `DAILY_SNAPSHOT_CRON` (mặc định `59 23 * * *`, múi giờ `Asia/Ho_Chi_Minh`).
   - Mỗi ngày chỉ giữ 1 bản: chụp lại trong ngày thì ghi đè dòng `daily:<hôm nay>`, không tạo thêm dòng.
   - Không làm hỏng lịch Telegram cũ: Telegram vẫn là tùy chọn, có token thì gửi, không có thì bỏ qua như hiện nay.
2. **Bù khi máy chủ ngủ hoặc khởi động lại**: sau khi khôi phục xong, nếu bản `daily:*` mới nhất cũ hơn 24 giờ thì chụp ngay một bản (chờ khoảng 2 phút sau khi sẵn sàng, để không tranh tài nguyên lúc khởi động).
3. **Giữ 30 ngày**: sau mỗi lần chụp, xóa các dòng `daily:*` cũ hơn `DAILY_SNAPSHOT_KEEP_DAYS` (mặc định 30). Chỉ xóa theo `id=like.daily:*` và so ngày trong id.
4. **Xem danh sách**: mở rộng `GET /api/v1/backup/offsite/status`, hoặc thêm `GET /api/v1/backup/daily` (chỉ DIRECTOR), trả về danh sách ngày, revision, dung lượng KB và giờ chụp. Chỉ `select=id,revision,updated_at`, cộng độ dài payload nếu cần, không tải toàn bộ payload. Trên màn "Cẩm nang & Quản trị" hoặc khu sao lưu hiện có, thêm một bảng nhỏ "Bản sao lưu theo ngày" (ngày, giờ, dung lượng). Không cần nút khôi phục trên giao diện.
5. **Lấy lại dữ liệu một ngày (script, không đụng dữ liệu đang chạy)**: viết `server/src/scripts/exportDailySnapshot.js`.
   - Cách gọi: `npm run durable:export-day -- 2026-11-27 [đường_dẫn_ra.db]`.
   - Script tải dòng `daily:<ngày>`, giải mã, rồi ghi ra **một file SQLite mới** bằng logic giống `restoreState`, nhưng trên một kết nối DB riêng.
   - Mặc định ghi vào `server/data/restore/hoachtoan_<ngày>.db`.
   - Tuyệt đối không ghi vào `DB_PATH` đang chạy, không đụng `main`/`delta:*`.
   - In ra số cuốc, tổng cước gốc, đã thu, còn phải thu của file vừa xuất, để đối chiếu.
   - Việc đưa bản cũ trở lại làm dữ liệu chính là quyết định của chủ dự án. Không tự động hóa việc này, chỉ ghi hướng dẫn tay vào tài liệu.
6. **Ghi log rõ ràng**: ví dụ `[DAILY SNAPSHOT] daily:2026-11-28 r431 1430 KB (giữ 30 ngày, đã xóa 1 bản cũ)`. Không in giá trị khóa, token hay dữ liệu khách hàng.

## 4. Kiểm thử bắt buộc

Viết `server/src/tests/dailySnapshot.test.mjs` dùng Supabase giả lập trong bộ nhớ. Lấy mẫu từ `src/tests/durableDelta.test.mjs`, file này đã có `fetch` giả lập PostgREST với `eq`/`gt`/`lte`/`like`. Gộp test vào `npm run test:snapshot`. Cần chứng minh:
- Chụp tạo đúng `daily:<ngày VN>`; chụp lần 2 trong ngày ghi đè, không tạo thêm dòng.
- Giải mã `daily:*` ra đúng dữ liệu, so với `captureState()` theo cách không phụ thuộc thứ tự dòng.
- Sau khi có `daily:*`: khởi động lại (`initializeDurableState`) vẫn khôi phục đúng từ `main` + `delta:*`, không đọc nhầm `daily:*`. Gộp delta (`forceCompaction`) không xóa `daily:*`.
- Giữ 30 ngày: có 32 bản thì sau lần chụp còn đúng 30 (hoặc 31 nếu tính cả hôm nay, ghi rõ quy ước đã chọn).
- Không chạy khi `ready=false` hoặc khi chưa cấu hình Supabase.
- Bù khi khởi động: bản mới nhất cũ hơn 24 giờ thì chụp, mới hơn thì không.
- Script xuất ra file `.db` mới mở được, đúng số cuốc, không làm thay đổi DB đang dùng.

Chạy lại toàn bộ và ghi kết quả: `npm test`, `npm run test:fixes`, `test:security`, `test:auth`, `test:collections`, `node src/tests/codexVerification33Cases.test.mjs`, `node src/tests/excelImportDates.test.mjs`.

**Lưu ý khi chạy test trên bản clone:** nếu có `server/.env` (của bản chạy trên máy chủ dự án, chứa khóa Supabase thật), test sẽ nạp cấu hình thật và trả 503. Tạm đổi tên `.env` khi chạy test rồi trả lại tên cũ. Không để test nào gọi Supabase thật.

## 5. Ràng buộc (không được vi phạm)

- Không sửa hoặc xóa dữ liệu vận hành. Không reset hay seed DB production. Không tạo giao dịch thử trên production.
- Không đổi cách lưu `main`/`delta:*`, không đổi định dạng `gz1:`. Không rollback code về trước `d4750db`.
- Không in hay commit giá trị `.env`, khóa, token, dữ liệu khách hàng. Che token trong URL remote khi in ra.
- Hai nơi ghi: hiện bản chạy trên máy chủ dự án (qua Cloudflare Tunnel) là nơi ghi duy nhất, Render đang bị tạm ngừng. Không bật thêm nơi ghi thứ hai lên cùng Supabase khi đang thử.
- Commit: dùng `git -c core.autocrlf=false`, giữ kiểu xuống dòng của từng file. Không force-push. Không commit `server/.env`, `server/data/`, `server/backups/`.
- Không báo "đã triển khai" khi chưa xác minh thực tế. Render đang bị tạm ngừng, nên chỉ xác minh được trên bản chạy máy. Bản đó do chủ dự án hoặc Claude khởi động lại; nếu không có quyền thì ghi rõ "chưa kiểm chứng online".

## 6. Kết quả cần bàn giao

- Code, test và các script `npm` mới: `durable:export-day`, test gộp vào `test:snapshot`.
- Cập nhật `CLAUDE.md` mục 2 (lưu trữ online): thêm dòng `daily:*` và cách xuất một ngày.
- File bàn giao `CODEX_SAO_LUU_THEO_NGAY_<ngày>.md` ở thư mục gốc, ghi rõ:
  - file đã sửa;
  - quy ước giữ bản (30 hay 31);
  - kết quả từng bộ test;
  - đã kiểm chứng thực tế những gì;
  - hướng dẫn tay để khôi phục một ngày.

## 7. Tiêu chí hoàn thành

- [ ] Sau 23:59 (hoặc khi gọi thủ công), trên Supabase có dòng `daily:<hôm nay>` khoảng 1,4 MB. Dòng `main` và `delta:*` không bị ảnh hưởng.
- [ ] Khởi động lại máy chủ vẫn khôi phục đúng, số liệu khớp: 1.065 cuốc, cước gốc 5.676.255.000, còn phải thu 1.254.790.000, tại thời điểm giao việc.
- [ ] Chỉ giữ 30 ngày gần nhất.
- [ ] Xuất được dữ liệu một ngày ra file `.db` riêng và đối chiếu được số liệu.
- [ ] Toàn bộ test đạt, có file bàn giao.
