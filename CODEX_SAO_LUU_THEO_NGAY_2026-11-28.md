# Bàn giao Codex — Sao lưu theo ngày trên Supabase

Ngày: 28/11/2026. Thực hiện theo `GIAO_VIEC_CODEX_SAO_LUU_THEO_NGAY_2026-11-28.md`, `AGENTS.md`, `CLAUDE.md` và chuẩn nghiệp vụ.

**Trạng thái:** đã viết code, build và kiểm chứng 17 ca mới trong môi trường cách ly. **Chưa kiểm chứng online, chưa khởi động lại máy vận hành hoặc Render; chưa xác nhận đạt toàn bộ hồi quy.** Các bộ đọc Excel bị chặn ở dependency SheetJS (HTTP 403 từ nguồn tải).

## 1. Cơ sở và phạm vi

- Bắt đầu từ main `91f0966`; cập nhật thêm main `c0d476e` trong lúc làm. Hai commit mới chỉ bổ sung tài liệu kế hoạch băng thông; không tự triển khai phiếu giao việc ngày 29/11.
- File `CLAUDE_BAN_GIAO_2026-11-26.md` được tham chiếu nhưng không có trong checkout/lịch sử Git hiện có. Đã đọc phần ghi tăng dần trong `CLAUDE.md`, mã hiện tại và đối chiếu commit `d4750db`.
- Giữ nguyên định dạng `gz1:`, khóa mã hóa, cách khôi phục `main` + `delta:*`, cách gộp delta và lịch Telegram hiện có. Không đổi schema SQLite/Supabase, dependency hoặc lockfile; chỉ thêm script npm.
- Không đọc/ghi Supabase vận hành. Không thay đổi dữ liệu, công thức tài chính hoặc bí mật. Máy qua Cloudflare vẫn là nơi ghi duy nhất theo tài liệu; không bật lại Render.

## 2. Chức năng

- Snapshot đầy đủ dùng lại `captureState()` và `encryptJson()` hiện có; upsert một dòng `daily:YYYY-MM-DD` theo ngày Việt Nam. Lưu revision, SHA-256 của JSON, UUID write_id và timestamp.
- Chụp được xếp sau hàng đợi ghi để không lấy dữ liệu đang sửa nhưng chưa lưu/rollback. Chỉ chụp khi đã cấu hình, đã ready và không ở test. Sau khi lấy snapshot bất biến, nhả hàng đợi trước khi tải lên để không giữ người dùng chờ upload.
- Lịch riêng `DAILY_SNAPSHOT_CRON`, mặc định `59 23 * * *`, `Asia/Ho_Chi_Minh`. Không phụ thuộc `OFFSITE_BACKUP_ENABLED`; Telegram vẫn chạy riêng như trước.
- Sau ready 120 giây: chỉ tải metadata, chụp bù nếu chưa có bản nào hoặc timestamp bản mới nhất cũ hơn 24 giờ. Dừng timer và cron khi đóng máy chủ.
- **Giữ đúng 30 ngày lịch tính cả hôm nay**: hôm nay và 29 ngày trước; tùy chỉnh bằng `DAILY_SNAPSHOT_KEEP_DAYS`. Ví dụ ngày 28/11 giữ từ 30/10 đến 28/11. DELETE bắt buộc có `id=like.daily:*` cùng điều kiện ngày nhỏ hơn mốc. Không đụng `main` hoặc `delta:*`.
- Lỗi upload không kích hoạt xóa bản cũ. Lỗi dọn bản cũ được báo riêng, không đánh đồng với việc chụp thất bại.
- `GET /api/v1/backup/daily`: chỉ DIRECTOR; chỉ metadata, `private, no-store`. Bảng nhỏ trong khu sao lưu hiện có; không có nút khôi phục.

### Dung lượng trong danh sách

Không có cột dung lượng trong bảng Supabase hiện tại. Để giữ ràng buộc không đổi schema và không tải toàn bộ payload khi liệt kê, chỉ trả `sizeKB` chính xác cho bản đã chụp trong phiên máy chủ hiện tại. Bản cũ/sau restart trả `null`, giao diện hiện “—”. **Không giả lập dung lượng hoặc tải 30 payload chỉ để đo kích thước.** Log khi chụp luôn có dung lượng thực tế của payload mã hóa.

## 3. Xuất SQLite riêng

Tại bản clone đã cài đủ dependency, dùng cấu hình Supabase/ENCRYPTION_KEY đang có; không đưa khóa vào dòng lệnh hoặc chat:

```powershell
cd server
npm run durable:export-day -- 2026-11-27
# Hoặc chọn một đường dẫn CHƯA tồn tại:
npm run durable:export-day -- 2026-11-27 "D:\BanSao\hoachtoan_2026-11-27.db"
```

- Mặc định: `server/data/restore/hoachtoan_<ngày>.db` và `.db.allocations.json` đi kèm để bảo toàn phân bổ nhóm.
- Chỉ GET đúng dòng daily, xác thực giải mã/checksum rồi khôi phục trên kết nối SQLite ở tiến trình riêng. Không gọi `initializeDurableState`/compaction và không gửi POST/PATCH/DELETE.
- Từ chối DB_PATH, DB vận hành, file WAL/SHM/journal, phân bổ nhóm đang dùng và mọi file đích đã có. Worker chỉ mở file rỗng đã dành riêng trong thư mục tạm; không dùng worker trực tiếp.
- Kiểm tra `PRAGMA quick_check`; chỉ công bố file sau khi ghi xong. File tạo mới không ghi đè file xuất khác; trên Linux dùng quyền 0600, thư mục tạm 0700. Dọn file tạm khi lỗi.
- In số cuốc nghiệp vụ, tổng cước gốc, đã thu, đối trừ, còn phải thu từ chính bản DB vừa xuất. Các khoản phơi không nhập vào các số cước này.
- Bản xuất theo schema/migration của code đang dùng, tương tự `restoreState`. Nếu snapshot chứa bảng/cột mới chưa được code hiểu, từ chối xuất thay vì bỏ dữ liệu âm thầm.

## 4. File sửa/thêm

- `.gitignore`: bỏ qua thư mục xuất tạm `.daily-export-*`.
- `server/src/services/durableState.service.js`: chụp, liệt kê và đọc daily; dùng lại mã hóa, remote và hàng đợi hiện tại. Remote cho phép thêm Prefer cho upsert daily, không thay hành vi main/delta.
- `server/src/services/dailySnapshot.service.js`: lịch riêng, kiểm tra bù và metadata trạng thái.
- `server/src/services/dailySnapshotExport.service.js`: kiểm tra đường dẫn, tiến trình xuất riêng và công bố file mới.
- `server/src/scripts/exportDailySnapshot.js`, `exportDailySnapshot.worker.js`: CLI và kết nối SQLite riêng.
- `server/src/index.js`: khởi động lịch sau ready, dừng khi đóng máy chủ.
- `server/src/routes/backup.routes.js`: API metadata chỉ DIRECTOR.
- `client/src/services/api.js`, `components/OffsiteBackupCard.jsx`, `components/DailySnapshotCard.jsx`: bảng danh sách và nút làm mới.
- `server/package.json`: `durable:export-day`; gộp daily test vào `test:snapshot` và chuỗi `npm test`.
- `server/src/tests/dailySnapshot.test.mjs`, `helpers/mockSnapshotExcel.mjs`: fake PostgREST và adapter Excel, giữ thật SQLite/crypto/hàng đợi/API/tiến trình CLI.
- `CLAUDE.md` mục 2: dòng daily và cách xuất.
- File bàn giao này.

## 5. Kết quả kiểm tra

Runtime: Node **22.23.5** (cùng major Docker/CI). Không có `server/.env` và không có binding Supabase/ENCRYPTION_KEY vận hành trong cloud. Mỗi bộ test có DB/thư mục backup tạm riêng; biến Supabase thật được để rỗng, probe online của bộ 33 được trỏ localhost đóng.

| Lệnh / bộ kiểm tra | Kết quả thực tế |
| --- | --- |
| `node --experimental-test-module-mocks src/tests/dailySnapshot.test.mjs` | **17/17 PASS**: Supabase/adapter Excel giả lập; SQLite, mã hóa, durable queue, HTTP và subprocess thật |
| Build client bằng Node 22 + Vite | **PASS**, 1.689 modules; cảnh báo bundle lớn >500 KB đã có |
| Kiểm tra cú pháp JS/MJS thay đổi | **PASS** |
| `git -c core.whitespace=cr-at-eol diff --check` | **PASS**; giữ kiểu xuống dòng CRLF/LF của từng file |
| `npm test` | **Chưa đạt toàn bộ**: math **108/108 PASS**, sau đó snapshotCodec dừng vì thiếu `xlsx`; các bước sau chưa thực thi |
| `npm run test:snapshot` | Dừng tại snapshotCodec vì thiếu `xlsx`; daily test được chạy riêng như dòng đầu |
| `npm run test:fixes` | Dừng ở import `xlsx`; chưa chạy các ca |
| `npm run test:security` | Dừng ở import `xlsx`; chưa chạy các ca |
| `npm run test:auth` | Backend dừng ở import `xlsx`; client chạy riêng đạt **13/13** |
| `npm run test:collections` | Dừng ở import `xlsx`; không ghi là đạt |
| `node src/tests/codexVerification33Cases.test.mjs` | Dừng ở import `xlsx`; chưa chạy 33 ca |
| `node src/tests/excelImportDates.test.mjs` | Dừng ở import `xlsx`; chưa chạy các ca |
| `node src/tests/runtimeDiagnostics.test.mjs` | **PASS** |

Đã thử cài đầy đủ bằng manifest/lockfile nguyên bản ở thư mục tạm: `npm ci --ignore-scripts`, lỗi **E403** tại `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`. Không đổi xlsx, checksum hoặc TLS. Để chạy các kiểm tra độc lập, cài phần dependency còn lại từ bản sao lockfile chỉ bỏ xlsx ở thư mục tạm; manifest/lockfile repository không đổi dependency. Mock Excel chỉ nằm trong bộ daily test, không được dùng để giả lập các bộ hồi quy nghiệp vụ.

Các ca mới đã chứng minh: ngày VN qua ranh giới UTC; ghi đè cùng ngày; payload/hash/revision; metadata không có payload; 32 bản thành 30; lỗi upload/dọn cũ; khôi phục main+delta và gộp không xóa daily; ready=false; bù >24h và dừng timer; DIRECTOR/ACCOUNTANT/khách; chờ rollback; ngày/checksum sai; CLI xuất DB mở được, bảo toàn phân bổ, không đổi DB đang dùng/cloud; chặn ghi đè DB/WAL/file đã tồn tại.

## 6. Kiểm chứng vận hành còn thiếu

- Chưa có dòng daily được chụp trên Supabase thật trong phiên này; chưa đo dung lượng trên dữ liệu thật.
- Chưa khởi động lại máy chủ của chủ dự án, chưa chờ lịch 23:59 thật, chưa đăng nhập kiểm tra bảng sao lưu bằng trình duyệt thật.
- Mốc 1.065 cuốc, cước gốc 5.676.255.000, còn phải thu 1.254.790.000 là **mốc trong phiếu giao việc**, không phải số vừa đọc từ hệ thống đang chạy.
- Chủ dự án/Claude cần cài dependency đầy đủ trên máy đang vận hành, chạy lại các bộ trên rồi khởi động lại **đúng một nơi ghi** bằng code mới. Kiểm tra log lịch, API danh sách và số liệu sau khôi phục; nếu chưa có daily, sau ready khoảng 2 phút sẽ chụp bù.
- Chưa báo đã triển khai, không tự mở lại Render. Thay đổi chuẩn bị ở nhánh `codex/daily-snapshots-2026-11-28` để không kích hoạt auto-deploy main. Đối chiếu kết quả commit/push trong thông báo cuối.

## 7. Hướng dẫn khôi phục thủ công — chỉ khi chủ dự án quyết định

1. Xuất ngày cần lấy lại bằng CLI trên; mở bản xuất riêng, kiểm tra số cuốc và các tổng tiền. Giữ cả file `.db` và `.db.allocations.json` ở nơi riêng tư. Lưu ý tài khoản/quyền cũng nằm trong snapshot.
2. Trước khi thay dữ liệu chính, chủ dự án duyệt rõ ngày và số liệu cần phục hồi. Dừng máy đang chạy và Tunnel; Render vẫn phải tạm ngừng. Không để hai nơi ghi đồng thời.
3. Tạo bản bảo toàn trạng thái hiện tại: SQLite đã checkpoint cùng phân bổ nhóm, và bản lưu an toàn của `main` + **mọi delta liên quan**. Không coi dòng main cũ là toàn bộ dữ liệu hiện tại.
4. Quản trị viên có quyền Supabase thực hiện **một transaction có khóa bảng**: xác nhận dòng daily đã chọn tồn tại và checksum đã được CLI kiểm tra; chép `payload` và `payload_hash` của daily vào `main`; đặt revision mới lớn hơn revision hiện tại của main/mọi delta, write_id UUID mới và updated_at mới; xóa **chỉ các dòng `delta:*` cũ trong cùng transaction**. Nếu thiếu dòng daily/main hoặc không đối chiếu được số liệu thì rollback. Không xóa hay đổi các dòng daily. Đây là thao tác thay dữ liệu do người quản trị thực hiện có chủ đích; code của đợt này không tự làm.
5. Chạy lại duy nhất máy chủ được chọn bằng code hỗ trợ delta/gz1; cho nó khôi phục từ main mới. Không chỉ chép SQLite cũ lên máy trong khi vẫn giữ main/delta khác trên cloud, vì khởi động sẽ khôi phục lại dữ liệu cloud.
6. Đối chiếu health/readiness, quyền đăng nhập, số cuốc, cước gốc, tiền thu, đối trừ, còn phải thu và phân bổ nhóm với bản đã xuất. Chủ dự án chấp thuận rồi mới tiếp tục nhập liệu. Giữ bản bảo toàn trước khôi phục để có thể quay lại khi cần.

Không chạy lại code trước `d4750db`. Không đưa khóa, payload mã hóa hoặc DB thật vào Git/chat. Không chạy SQL phục hồi, reset hoặc seed chỉ để nghiệm thu tính năng sao lưu.
