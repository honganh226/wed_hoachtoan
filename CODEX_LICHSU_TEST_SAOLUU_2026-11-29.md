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

Việc 5 đã commit `1956920` trước khi bắt đầu việc 4.

### Định dạng và đường hoàn tác

- `server/src/utils/directorHistory.js` mới: envelope `format: changes1`, `kind: update|create`, `identity` (id/entity/mã cuốc/ngày/khách/nguồn nếu có), `changes: {field:[old,new]}`, `after_version`. Chỉ xét `fields` nhập tay của entity; không lưu trường tính sẵn. Hai alias cước gốc/cuoc_vao chỉ lưu trường chuẩn cuoc_goc; boolean false/0 được so theo cùng nghĩa để không tạo thay đổi giả.
- `server/src/services/directorData.service.js`: sửa mới lưu envelope vào `after_value`, `before_value` là chuỗi JSON `null`; không thêm cột/bảng. Tính lại dữ liệu trước lấy phiên bản sau sửa, tránh hash nhầm cache trước ghi. Khi lỗi giao dịch, xóa cache để không phục vụ số liệu của lần ghi đã rollback.
- Undo mới kiểm tra phiên bản trong transaction, chỉ khôi phục trường đã đổi qua **saveEntity**, cùng kiểm tra tiền/khóa sổ/đồng bộ SQLite, overlay và lịch sử chuẩn. Ghi một dòng lịch sử cho thao tác hoàn tác và đánh dấu dòng gốc. Tạo mới vẫn không tự undo bằng nút xóa (trả 400 như trước).
- Dòng đầy đủ cũ vẫn dùng đường undo cũ; giữ nguyên chuỗi before/after cũ, không viết lại/migration. History API thêm `history_format`, giữ các trường cũ. `bulk_fix` loại cont và định dạng lịch sử batch đổi trạng thái thu giữ nguyên (batch gọi chế độ legacy nội bộ).
- Xóa cứng vẫn giữ `_raw_trip`, `_raw_containers`, `_raw_expenses`, `_raw_overlay`. Hủy cuốc không chép cả DTO tính sẵn vào overlay; giữ snapshot gốc để phục hồi. Test phát hiện cuốc EXCEL có UUID từng bị xóa cứng nhưng undo lại nhận nhầm là hủy: nay cuốc EXCEL mới được hủy, còn lịch sử xóa cứng cũ có `_raw_trip` vẫn phục hồi toàn bộ. Hủy/undo giữ đúng trạng thái và overlay cũ, không tự đổi sang PLANNED khi thiếu trường DTO.
- `client/src/components/DataManagementView.jsx`, `client/src/utils/historyPresentation.js`: hiển thị tên trường + giá trị cũ → mới cho cả compact và full snapshot. Phân biệt 0/null/ô trống, bỏ trường tính sẵn ở dòng cũ, giữ nút undo và xử lý lỗi hiện có.
- `server/src/tests/directorHistoryCompact20261129.test.mjs`, `historyPresentation.test.mjs` mới; gộp vào `test:fixes`. `CLAUDE.md` cập nhật lịch 30 phút và định dạng lịch sử.

### Số đo trước/sau

Cùng một cuốc **tổng hợp trong SQLite tạm**, sửa riêng cước gốc 1.000.000 → 1.200.000. Baseline mô phỏng đúng định dạng full before/after trên cùng dữ liệu; không đọc DB doanh nghiệp.

| Dữ liệu JSON chưa nén | Định dạng cũ | changes1 |
| --- | ---: | ---: |
| Cả dòng SQLite trả về (bao gồm id, actor, reason, thời gian và các chuỗi before/after) | 5.818 byte | **669 byte** |

Giảm khoảng **88,5%** trên ca này; chỉ có `cuoc_goc: [1000000,1200000]` trong changes. Đây không phải số đo hàng loạt production hay dung lượng file SQLite. Sửa nhiều trường hoặc giá trị ghi chú rất dài vẫn cần giữ giá trị đủ để hoàn tác, nên không cam kết mọi dòng luôn <1 KB. Dòng xóa/khôi phục chủ động giữ raw đầy đủ và có thể lớn hơn 1 KB.

### Kiểm thử việc 4

**10/10 ca server PASS**, cộng **1 ca Chromium PASS** (11 ca khi bật browser). Có đủ: sửa một/nhiều trường và tiền thu tự đồng bộ; hoàn tác số tài chính/công nợ; chặn sửa mới hơn 409; rollback không để cache sai; legacy full undo không sửa byte lịch sử; xóa cứng phục hồi raw container/chi phí/overlay; hủy EXCEL giữ dữ liệu; phục hồi EXCEL đã xóa cứng theo lịch sử cũ; khóa 423; giữ bulk và hành vi tạo mới. Chromium mở màn Dữ liệu & chỉnh sửa → Lịch sử thay đổi và thấy giá trị trước/sau của cả định dạng mới/cũ; không có lỗi JavaScript. UI helper **7 assertion PASS**.

## Kiểm thử chung

Node **22.23.5**; clone không có `server/.env`. Các suite dùng DB/allocations/backup/history tạm và khóa ngẫu nhiên; Supabase trống hoặc mock. Không có nơi ghi thứ hai nối Supabase vận hành. Không thay công thức trong hai file tripFinancials, cách mã hóa/đồng bộ durable, meter, dependency/lockfile. Kiểu xuống dòng các đoạn không đổi được giữ lại, diff kiểm tra có xét CRLF.

| Bộ/lệnh | Kết quả |
| --- | --- |
| `node --experimental-test-module-mocks server/src/tests/dailySnapshot.test.mjs` | **18/18 PASS**, mock Supabase + adapter Excel như suite gốc |
| `areaManagerEir20261129.test.mjs` với loader parser không dùng | **8/8 nhóm PASS**, auth/SQL/HTTP và file ảnh thật ở thư mục tạm |
| `directorHistoryCompact20261129.test.mjs` với loader | **10/10 PASS**; đặt HISTORY_BROWSER_DEPS_DIR thì **11/11**, gồm UI Chromium |
| `historyPresentation.test.mjs` | **7 assertion PASS** |
| `expenseComponents20261129.test.mjs` với loader | **13/13 PASS**, gồm tương thích undo chi phí |
| `containerBlankFix.test.mjs` với loader | **10/10 PASS** |
| `bandwidth20261129.test.mjs` với loader, cwd server | **7/7 PASS**, gồm asset build thật |
| `test:auth` bổ sung với loader | **17 server + 13 client PASS** |
| `writeFlows20261128.test.mjs` bổ sung với loader | **6 ca SQL/HTTP đầu PASS**, ca Excel tiếp theo bị stub từ chối rõ ràng; không coi suite 8/8 đạt |
| `npm run test:unit --prefix server` | **108/108 PASS** |
| `npm run build --prefix client` | **PASS**, còn cảnh báo Vite về kích thước bundle |
| JS/MJS syntax và diff whitespace có xét CRLF | **PASS** |
| `npm test --prefix server` nguyên bản | Math 108/108, sau đó **bị chặn thiếu xlsx** |
| `npm run test:fixes --prefix server` nguyên bản | **Bị chặn thiếu xlsx** (bao gồm fixes20261125) |
| `npm run test:security --prefix server` nguyên bản | **Bị chặn thiếu xlsx** |
| `npm run test:auth --prefix server` nguyên bản | **Bị chặn thiếu xlsx** |
| `npm run test:collections --prefix server` | 12 ca thuần đạt; integration **bị chặn thiếu xlsx**, không coi toàn suite PASS |
| `node server/src/tests/codexVerification33Cases.test.mjs` | **Bị chặn thiếu xlsx** |
| `node server/src/tests/excelImportDates.test.mjs` | **Bị chặn thiếu xlsx** |
| New history/area-EIR và containerBlank/writeFlows/expenseComponents chạy nguyên bản không loader | **Bị chặn thiếu xlsx** khi import app/service |

Đã gọi riêng các lệnh hồi quy gốc với đường dẫn thử tạm. Kiểm tra lại URL SheetJS chính thức vẫn bị proxy CONNECT **403**. Không thay xlsx, checksum hoặc TLS. Loader kiểm thử có sẵn chỉ cô lập parser **không sử dụng**; stub ném lỗi nếu gọi parser. Kết quả bổ sung xác minh service/SQLite/auth/HTTP thật, **không thay thế hồi quy Excel** và không được nạp loader ở ứng dụng vận hành. Không báo toàn bộ test đã đạt.

## Phần chưa kiểm chứng và tiếp nhận

- Chưa chạy được toàn bộ các suite phụ thuộc workbook và dữ liệu tháng 1; chưa kiểm chứng các số tài chính production, ảnh thật trên máy chủ, snapshot sau máy ngủ hoặc header qua Tunnel/Render. Chưa gộp main/triển khai online.
- Claude checkout nhánh `codex/lichsu-test-saoluu-2026-11-29` (gốc d9a3811), dùng Node 22 và `npm ci --prefix server`, `npm ci --prefix client` ở nơi tải được SheetJS chính thức. Cách ly `.env` thật theo phiếu; dùng DB/uploads/backup riêng rồi chạy tất cả các lệnh nguyên bản, đặc biệt fixes20261125/writeFlows/33Cases và test mới đã gộp security/fixes.
- Chạy bổ sung không đọc Excel: `node --import ./server/src/tests/helpers/isolateUnusedExcelParser.mjs server/src/tests/directorHistoryCompact20261129.test.mjs` hoặc file areaManagerEir. Loader cần Node có registerHooks (đã dùng 22.23.5). Có thể đặt HISTORY_BROWSER_DEPS_DIR vào thư mục riêng chứa Playwright Core + @sparticuz/chromium để tái lập UI trên client/dist đã build. Không đưa dependency trình duyệt vào lockfile ứng dụng.
- Sau nghiệm thu mới gộp main; main tự deploy Render nên giữ một nơi ghi Supabase như CLAUDE.md. Định dạng lịch sử mới cần code có bộ đọc changes1 để undo; dữ liệu cũ không bị viết lại. UPLOADS_DIR tùy chọn mặc định server/uploads; lịch chụp bù 30 phút là hằng số, không thêm env.

## Tóm tắt chuyển Claude/Codex

Đã pull main d9a3811 và làm đúng 6 → 5 → 4, không dùng nhánh bandwidth cũ. Việc 6 `bf6d306`: catch-up 30 phút, daily 18/18. Việc 5 `1956920`: test khu vực/EIR 8/8, chặn chuyển expense NULL sang khu khác, bảo vệ ảnh theo khu, kiểm khóa/trip trước multer, trả đúng 4xx và no-store ở lỗi quá dung lượng. Việc 4 là commit cuối nhánh: changes1 cho sửa mới, chỉ fields nhập tay + after_version, undo chuẩn/legacy/bulk/raw restore tương thích; sửa ca EXCEL UUID và rollback/cache. Lịch sử mẫu 5.818 → 669 byte. History 10 + Chromium 1, UI 7, expense 13, container 10, bandwidth 7, auth 17+13, unit 108 và build đạt theo phạm vi ghi trên. Hồi quy gốc phụ thuộc xlsx vẫn bị CDN 403; không báo nghiệm thu đầy đủ/đã triển khai. Không có schema/migration tài chính hoặc sửa dữ liệu vận hành.
