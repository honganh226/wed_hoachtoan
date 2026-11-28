# Bàn giao Codex — giảm băng thông và đồng hồ sử dụng

Ngày 29/11/2026. Thực hiện phiếu `GIAO_VIEC_CODEX_GIAM_BANG_THONG_2026-11-29.md`, sau khi phiếu sao lưu đã commit `02e40f5` và xác nhận lại tại `42b2855`. Gốc chung là `main` tại `c0d476e`. Nhánh bàn giao: `codex/bandwidth-2026-11-29`, gồm cả hai phiếu theo đúng thứ tự.

**Code và kiểm thử riêng của hai tính năng đã hoàn thành; chưa đủ điều kiện nghiệm thu toàn bộ hoặc triển khai production.** Các suite hồi quy gốc bị chặn do nguồn SheetJS trả 403. Không push `main`, không bật Render, không kết nối nơi ghi thứ hai vào Supabase. Không thay dữ liệu vận hành hoặc công thức tài chính.

## 1. Thay đổi đã làm

- GET JSON nghiệp vụ đã xác thực: `private, no-cache`, ETag, `Vary: Authorization`; gửi lại ETag nhận 304 thân rỗng, sửa dữ liệu nhận 200/ETag mới. Auth, backup, uploads/ảnh EIR, SSE, lỗi (kể cả envelope `success:false`) và non-GET giữ `no-store`. Các kiểm tra phân quyền vẫn chạy trước khi Express quyết định 304.
- Assets có mã băm: immutable một năm; index/sw no-cache. SW v5 nhường `/api` cho HTTP cache của trình duyệt trước nhánh navigation.
- Bộ nhớ client tối đa 32 mục, 30 giây, khóa theo token + URL chuẩn hóa; gộp request đang chạy, sao chép kết quả cho từng bên dùng, bỏ kết quả lỗi. Xóa khi đổi tài khoản/vai trò/token, ghi thành công, hoặc `business-data-changed`; request cũ đang chạy không thể nạp lại cache sau khi xóa.
- Bỏ các request công nợ và state không được sử dụng trong báo cáo CFO. Chia sẻ các request business/overview/trips/groups/debts và dữ liệu quản lý. Không sửa phép tính hay số liệu hiển thị.
- Đếm thân phản hồi HTTP sau gzip tại `res.write/end`, cài trước compression. Cách này tránh cộng nhầm byte giữa các request dùng chung socket; SSE cũng được đếm theo chunk. Request Supabase được tính thân JSON đúng một lần trong `remote()`, bao gồm daily snapshot.
- Lưu SQLite theo đợt tối đa 10 phút/lần, qua hàng đợi durable hiện có để tránh rollback giao dịch nghiệp vụ làm mất bộ đếm. Bản ghi nhỏ đi kèm lần ghi tiếp theo; chỉ tự sync nếu tích lũy chưa đồng bộ ít nhất 1 MiB. Gửi/gộp vẫn dùng giao thức cũ. Khởi động bình thường giữ giá trị SQLite mới hơn cloud; thao tác export/rollback không áp quy tắc giữ telemetry này.
- API `GET /api/v1/health/bandwidth` chỉ DIRECTOR; thẻ trong **Cẩm nang & Quản trị → Sao lưu & Kỹ thuật**. Thẻ cảnh báo vàng 60%, đỏ 80%. Từ 80%, chặn tự tải theo SSE/poll/visibility, cho tải thủ công, ngưỡng số delta gấp đôi (giới hạn KB giữ nguyên). Từ 95%, dải cảnh báo hiện cho mọi vai trò được đăng nhập. Client khác chỉ nhận cờ chế độ, không nhận tổng quota.

## 2. File sửa/thêm

Backend:

- `server/src/db/init.js`: thêm bảng bộ đếm.
- `server/src/index.js`: middleware, static headers, khởi tạo/dừng lịch lưu bộ đếm.
- `server/src/middlewares/apiCache.middleware.js` (mới): chính sách cache, Vary và cờ chế độ công khai.
- `server/src/middlewares/bandwidth.middleware.js` (mới): đếm thân HTTP đã nén.
- `server/src/services/bandwidth.service.js` (mới): tháng Việt Nam, ngưỡng, gom SQLite, giữ bộ đếm qua restart, sync có giới hạn.
- `server/src/services/durableState.service.js`: đếm thân Supabase, bảo toàn bộ đếm local khi initialize, dùng hàng đợi cũ và điều chỉnh ngưỡng gộp.
- `server/src/services/plEngine.service.js`: cờ chế độ trong SSE.
- `server/src/routes/health.routes.js`: endpoint chỉ giám đốc.
- `server/package.json`: thêm `test:bandwidth`, `test:bandwidth:browser`.

Frontend:

- `client/src/services/api.js`, `businessReadCache.js` (mới), `bandwidthState.js` (mới): cache, invalidation, quan sát chế độ.
- `client/src/components/BandwidthCard.jsx`, `BandwidthBanner.jsx` (mới): thẻ và cảnh báo/tải thủ công.
- `client/src/App.jsx`, `OffsiteBackupCard.jsx`: gắn giao diện.
- `client/src/components/BusinessOverviewView.jsx`, `CorporateFinancialReportView.jsx`, `DataManagementView.jsx`, `DirectorDebtsView.jsx`, `TripsListView.jsx`: bỏ tải thừa, cache, chặn tự refresh khi tiết kiệm.
- `client/src/hooks/useRealtimePL.js`: SSE/poll/visibility/manual refresh.
- `client/public/sw.js`: SW v5 và HTTP cache API.

Kiểm thử/tài liệu:

- `server/src/tests/bandwidth.test.mjs`, `bandwidthClient.test.mjs`, `bandwidthBrowser.test.mjs` (mới).
- `server/src/tests/helpers/bandwidthFixture.mjs`, `bandwidthBrowserFixture.mjs`, `mockUnusedSheetjs.mjs`, `unusedSheetjsStub.mjs` (mới): dữ liệu tổng hợp, app thật với SQLite tạm, cô lập parser Excel không sử dụng.
- `server/src/tests/securityBoundaries.test.mjs`: cập nhật đúng một kỳ vọng cache metadata; giữ các kiểm tra bảo mật khác.
- `.github/workflows/security-audit.yml`: chạy thêm test băng thông sau build.
- `CLAUDE.md` mục 2; `KE_HOACH_CHONG_VUOT_HAN_MUC_RENDER_2026-11-28.md` mục 4; file bàn giao này.

## 3. Schema, cấu hình và giới hạn bộ đếm

Chỉ thêm SQLite:

```sql
CREATE TABLE IF NOT EXISTS bandwidth_usage (
  month TEXT PRIMARY KEY,
  http_bytes INTEGER NOT NULL DEFAULT 0,
  supabase_bytes INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
```

Không cần SQL/schema Supabase mới. Bảng SQLite được chụp bằng cơ chế snapshot hiện có. Không đổi định dạng `main`, `delta:*`, `daily:*`, `gz1:` hoặc công thức tiền.

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `BANDWIDTH_MONTHLY_LIMIT_GB` | `5` | GB thập phân (1 GB = 1.000.000.000 byte) |
| `BANDWIDTH_WARN_PERCENT` | `60` | Cảnh báo |
| `BANDWIDTH_SAVING_PERCENT` | `80` | Tiết kiệm |
| `BANDWIDTH_CRITICAL_PERCENT` | `95` | Dải cảnh báo mọi người dùng |

Ngưỡng phải dương, tăng dần, không quá 100%; cấu hình sai thứ tự dùng bộ mặc định. Tháng xác định bằng `Asia/Ho_Chi_Minh`. Lịch SQLite 10 phút và mốc sync 1 MiB là hằng số, không thêm env.

Đây là **ước tính thấp hơn Usage của Render**: không gồm TLS, header, phần hạ tầng, dữ liệu trước khi cài. Số request Supabase là thân đã thử gửi (kể cả request lỗi). Bộ đếm có thể mất phần RAM tối đa một đợt khi tiến trình chết; nếu ổ tạm Render mất, phần đã lưu SQLite nhưng chưa sync cloud cũng có thể mất. Không được dùng để bảo đảm tuyệt đối không vượt 5 GB. Cần đối chiếu Render → Usage hằng tuần và cân nhắc phần sử dụng đã có khi chọn hạn mức. Không tự điền lại số tháng 11 từ báo cáo cũ.

## 4. Đo trình duyệt trước/sau

Chạy Chromium thật qua Playwright, React build thật, Express/auth/RBAC/gzip thật; SQLite riêng gồm **1.200 cuốc tổng hợp**, không phải dữ liệu doanh nghiệp. Baseline là archive `42b2855` (đã có sao lưu, chưa giảm băng thông), cùng fixture và trình duyệt. Không tạo git worktree. Không chặn request bằng Playwright routing vì sẽ vô hiệu HTTP cache. Font ngoài bị tắt giống nhau cho hai bản.

Sau khi trang khởi tạo xong, bấm lần lượt Báo cáo tài chính → Chuyến xe → Công nợ → Dữ liệu & chỉnh sửa → Tổng quan kinh doanh. Đo CDP `Network.loadingFinished.encodedDataLength` cùng origin, gồm header/thân đã nén của request hoàn tất; không tính TLS/font ngoài/SSE đang mở. Lượt khởi tạo trang nằm ngoài vòng tab. Vòng thứ ba dịch đồng hồ client 31 giây để hết TTL nhưng giữ HTTP cache.

| Vòng 5 tab | Trước | Sau |
| --- | ---: | ---: |
| Vòng 1 sau khởi tạo | 3.784.053 byte | 538.305 byte |
| **Vòng 2, dữ liệu không đổi** | **3.784.053 byte** | **1.858 byte** |
| Hết TTL 30 giây, dữ liệu không đổi | 3.784.053 byte | 7.443 byte |

Vòng 2 còn hai request nhắc tiền phơi, không có request debts trùng. Vòng hết TTL có một request debts; tổng ghi nhận 9 phản hồi 304 ở bản sau, baseline không có 304. Cả vòng 2 và sau hết TTL đều dưới 500.000 byte. Đây là số đo tái lập trên fixture; **không thay thế số đo production 1.970 KB trong phiếu**.

Trình duyệt cũng xác nhận: 80% nhận SSE không tạo REST tự động, nút tải thủ công có request; 95% có cảnh báo cho DIRECTOR, ACCOUNTANT, AREA_MANAGER, SECRETARY. Ba vai trò sau không thấy thẻ tổng quota. Không có lỗi JavaScript trong các lượt tab đã đo.

## 5. Kết quả kiểm thử

Node 22.23.5; DB, backup, allocations và lịch sử dùng đường dẫn tạm riêng. Clone không có `server/.env`; biến Supabase bị làm trống hoặc dùng Supabase giả lập. Không gọi dịch vụ vận hành.

| Lệnh/bộ | Kết quả |
| --- | --- |
| `node --experimental-test-module-mocks server/src/tests/dailySnapshot.test.mjs` | **17/17 PASS** sau thay đổi băng thông; Supabase và adapter Excel giả lập, SQLite/crypto/queue/router/CLI thật |
| `npm run test:bandwidth --prefix server` | **15 server + 7 client PASS**; auth/RBAC/ETag/304/lỗi/backup/SSE/static/gzip, số byte Supabase daily, 60/80/95%, batching, restart, rollover tháng, cache/phiên/invalidation |
| `test:bandwidth:browser` | **PASS** Chromium, hai vòng dưới 500 KB và các cảnh báo/vai trò như trên |
| `npm run test:unit --prefix server` | **108/108 PASS** |
| `npm run build --prefix client` | **PASS**, 1.693 module; còn cảnh báo bundle >500 KB |
| Kiểm tra cú pháp JS/MJS đã đổi và `git diff --check` | **PASS** |
| `npm test --prefix server` | Phần math 108/108; sau đó **bị chặn thiếu xlsx**, không coi toàn suite đạt |
| `npm run test:fixes --prefix server` | **Bị chặn thiếu xlsx** |
| `npm run test:security --prefix server` | **Bị chặn thiếu xlsx** |
| `npm run test:auth --prefix server` (nguyên bản) | **Bị chặn thiếu xlsx** |
| `npm run test:collections --prefix server` | **Bị chặn thiếu xlsx** |
| `npm run test:snapshot --prefix server` | **Bị chặn thiếu xlsx** trước khi tới daily |
| `node server/src/tests/codexVerification33Cases.test.mjs` | **Bị chặn thiếu xlsx** |
| `node server/src/tests/excelImportDates.test.mjs` | **Bị chặn thiếu xlsx** |
| Auth bổ sung với loader cô lập parser không dùng | **17 server + 13 client PASS**; không thay thế kết quả suite nguyên bản |

`npm ci` server theo đúng lock bị proxy từ chối HTTP 403 tại `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`. Không đổi dependency/lockfile, không tắt integrity/TLS, không thay SheetJS bằng phiên bản khác. Để kiểm tra phần không đọc Excel, các test băng thông đăng ký **loader chỉ trong tiến trình test** thay module `xlsx` bằng stub ném lỗi nếu thử đọc/ghi Excel. Các service/auth/SQL/gzip thật vẫn chạy. Bản ứng dụng vận hành không nạp loader; **chưa kiểm chứng được nhập Excel và toàn bộ hồi quy**.

## 6. Cách tái lập và tiếp nhận

Tại máy/môi trường tải được SheetJS, dùng Node 22.23.5 hoặc bản Node 22 mới tương đương (test loader dùng `registerHooks`). Giữ integrity/TLS:

```bash
npm ci --prefix server
npm ci --prefix client
npm run build --prefix client
npm run test:bandwidth --prefix server
npm run test:snapshot --prefix server
```

Chạy đầy đủ các suite gốc trong bảng trên bằng DB tạm, tạm cách ly `.env` chứa khóa thật theo phiếu. Xác nhận tất cả trước khi triển khai. Với benchmark, cài Playwright/Chromium riêng ngoài repo, build baseline archive `42b2855` và bản mới, rồi đặt `BROWSER_DEPS_DIR`, `BASELINE_ROOT`, tùy chọn `CHROMIUM_EXECUTABLE_PATH` và chạy `npm run test:bandwidth:browser --prefix server`. Report mặc định `/tmp/bandwidth-browser-results.json`; fixture tự sinh và xóa DB tạm. Không dùng DB doanh nghiệp để đo thử.

Các phần **chưa kiểm chứng online**: header/cache qua Tunnel/Render, quota so với Usage thật, lịch daily 23:59 và bản daily thật trên Supabase, số tài chính sau restart trên máy vận hành. Đối chiếu phiếu 1 và `CODEX_SAO_LUU_THEO_NGAY_2026-11-28.md` để xuất/khôi phục có kiểm soát; không khôi phục tự động.

Khi tiếp nhận, dùng toàn bộ nhánh `codex/bandwidth-2026-11-29` (đã bao gồm phiếu 1), chạy hồi quy còn thiếu tại nơi có dependency đầy đủ. Chủ dự án/Claude triển khai và khởi động lại **đúng nơi ghi duy nhất**. Khi chuyển từ máy local sang Render, làm đúng mục 4 kế hoạch: dừng nơi cũ, gộp bằng bản tương thích delta, đối chiếu, rồi mới bật nơi mới; không chạy song song. Chưa hợp nhất vào `main` trong phiên này vì `main` tự triển khai Render và các kiểm tra gốc chưa đầy đủ.

## 7. Tóm tắt gửi Claude/Codex

Hai phiếu đã làm theo thứ tự; sao lưu ở `02e40f5` + `42b2855`, băng thông tiếp nối trên `codex/bandwidth-2026-11-29`. Có daily 30 ngày/export riêng, HTTP revalidation/cache 30 giây, meter SQLite batching 10 phút/sync từ 1 MiB, ngưỡng 60/80/95 và UI. Daily 17, bandwidth 15+7, unit 108, Chromium và build đạt. Vòng 5 tab lần 2: 3.784.053 → 1.858 byte trên fixture; hết TTL: 7.443 byte. Các suite gốc phụ thuộc SheetJS chưa chạy đầy đủ do CDN 403. Chưa triển khai online, không đổi dữ liệu thật, không bật Render/nơi ghi thứ hai. Cần chạy hồi quy đầy đủ trước khi hợp nhất/triển khai.
