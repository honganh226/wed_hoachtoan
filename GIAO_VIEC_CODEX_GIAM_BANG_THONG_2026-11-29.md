# Giao việc cho Codex: giảm băng thông người dùng và thêm đồng hồ băng thông

Người giao: Claude, theo yêu cầu chủ dự án ngày 29/11/2026 ("Giao cho Codex").
Repo: `honganh226/wed_hoachtoan`, nhánh `main`.
Đọc trước: `AGENTS.md`, `CLAUDE.md`, và **`KE_HOACH_CHONG_VUOT_HAN_MUC_RENDER_2026-11-28.md`** (việc này là mục 3 của kế hoạch đó).

**Thứ tự với việc đã giao trước:** phiếu `GIAO_VIEC_CODEX_SAO_LUU_THEO_NGAY_2026-11-28.md` (sao lưu theo ngày) cũng sửa `durableState.service.js`/`offsiteBackup.service.js`. Làm xong và commit phiếu đó trước, rồi mới làm phiếu này, để không sửa chồng lên nhau.

**Hạn:** xong trước ngày Render chạy lại (dự kiến 01/12/2026), vì phải deploy bản này khi chuyển về Render.

## 1. Bối cảnh và số đo

- Chủ dự án yêu cầu **không phát sinh chi phí**. Render Free cho 5 GB băng thông gửi đi mỗi tháng. Tháng 11 vượt (7,43 GB) nên dịch vụ bị tạm ngừng.
- Phần gửi lên Supabase đã sửa xong (`d4750db`: mỗi lần lưu chỉ gửi delta, 4–5 KB). Phản hồi HTTP đã nén gzip.
- **Rủi ro còn lại là lượt xem web.** Số đo thật ngày 28/11 trên bản chạy máy (qua Tunnel):
  - mở web khoảng 522 KB; bấm qua 5 tab (Báo cáo tài chính, Chuyến xe, Công nợ, Dữ liệu & chỉnh sửa, Tổng quan) tổng khoảng **1.970 KB**;
  - mỗi lần chuyển tab tải lại `/api/v1/business/trips` (194 KB gzip), `/api/v1/business/debts` (136 KB, **2 lần mỗi tab**), `/api/v1/manage/trips` (239 KB).
- Máy chủ **đã có ETag và trả được 304** (đã thử: gửi `If-None-Match` thì nhận 304), nhưng mọi API đều trả `Cache-Control: no-store`. Vì vậy trình duyệt không lưu, không hỏi lại, lần nào cũng tải đủ.
  - Đặt header ở: `server/src/middlewares/security.middleware.js` dòng 9 và 13 (`protectApi`); `server/src/services/durableRecovery.service.js` dòng 8.
  - File giao diện `/assets/*` (tên có mã băm) đang `public, max-age=0` (`express.static(CLIENT_DIST)` trong `server/src/index.js` khoảng dòng 179).

## 2. Việc cần làm

1. **Cho phép trình duyệt hỏi lại và nhận 304 với API đọc dữ liệu.**
   - Với các GET đã xác thực, trả về JSON nghiệp vụ: đổi thành `Cache-Control: private, no-cache` và giữ ETag (để Express tự tính).
   - Giữ nguyên `no-store` cho:
     - `/auth/*`;
     - tải file sao lưu `/backup/download/*`;
     - ảnh EIR và `/uploads`;
     - SSE `/pl/events`;
     - mọi phản hồi lỗi;
     - mọi phương thức khác GET.
   - Kiểm tra service worker `client/public/sw.js`: các request `/api` không được đi qua `fetch(..., {cache:'no-store'})`, vì như vậy trình duyệt sẽ bỏ qua cache HTTP. Nếu SW có đụng tới `/api` thì để trình duyệt tự xử lý.
   - Chú ý phân quyền: ETag theo nội dung nên người dùng khác vai trò (ví dụ AREA_MANAGER bị lọc khu vực) nhận ETag khác. Header `private` bảo đảm không có bộ đệm dùng chung nào giữ dữ liệu. Thêm `Vary: Authorization`.
2. **Bỏ tải trùng ở client.**
   - `/business/debts` bị gọi 2 lần mỗi lần mở tab Công nợ hoặc Báo cáo tài chính. Xem `CorporateFinancialReportView.jsx` (khoảng dòng 391, 421, 438), `DirectorDebtsView.jsx` (khoảng 234), `BusinessOverviewView.jsx` (khoảng 123, 154).
   - Gộp lại, hoặc dùng chung một bộ nhớ tạm ngắn trong client (ví dụ 30 giây, xóa khi có sự kiện `business-data-changed`).
   - Không đổi số liệu hiển thị.
3. **File giao diện có mã băm**: `/assets/*` trả `Cache-Control: public, max-age=31536000, immutable`. Riêng `index.html` và `sw.js` giữ `no-cache` để bản deploy mới vẫn được nhận ngay.
4. **Đồng hồ băng thông trong web.**
   - Đếm số byte gửi đi mỗi tháng (theo giờ Việt Nam):
     - byte phản hồi HTTP: dùng `res.on('finish')` với `req.socket.bytesWritten`, hoặc chênh lệch byte trên socket. Phải đếm byte **sau khi nén**;
     - byte gửi lên Supabase: thân request trong hàm `remote()` của `durableState.service.js` và trong phần sao lưu theo ngày.
   - Lưu vào một bảng nhỏ trong SQLite (ví dụ `bandwidth_usage(month TEXT PRIMARY KEY, http_bytes, supabase_bytes, updated_at)`), để vẫn còn sau khi khởi động lại.
     - **Chú ý:** một dòng mỗi tháng đi vào snapshot, nên mỗi lần cập nhật sẽ tạo delta. Chỉ ghi vào DB theo đợt, tối đa 10 phút một lần, và không được tự kích hoạt việc gửi delta riêng: để nó đi kèm lần ghi kế tiếp, hoặc chỉ gửi khi đã tích lũy đáng kể. Không được để chính đồng hồ làm tốn băng thông.
   - API `GET /api/v1/health/bandwidth` (chỉ DIRECTOR): trả số đã dùng tháng này, phần trăm trên `BANDWIDTH_MONTHLY_LIMIT_GB` (mặc định 5), các ngưỡng, và chế độ hiện tại.
   - Màn "Cẩm nang & Quản trị" (hoặc khu sao lưu): thẻ "Băng thông tháng này" với thanh phần trăm.
   - Ngưỡng (cấu hình bằng env):
     - **60%**: cảnh báo vàng trên thẻ.
     - **80%**: cảnh báo đỏ, và bật "chế độ tiết kiệm":
       - client không tự tải lại khi nhận sự kiện realtime/SSE `DATA_MUTATED`, chỉ hiện nút "Có dữ liệu mới — bấm để tải";
       - tăng ngưỡng gộp delta (`DURABLE_DELTA_MAX_COUNT`) lên gấp đôi.
     - **95%**: hiện dải thông báo cho mọi người dùng: "Sắp hết hạn mức băng thông tháng, hạn chế mở báo cáo".
   - Ghi rõ trong tài liệu: số đếm trong web thấp hơn số Render tính (Render tính cả TLS và header), nên phải đối chiếu với Render → Usage hằng tuần.

## 3. Kiểm thử bắt buộc

- Test tự động (thêm vào `npm run test:fixes` hoặc một script mới):
  - GET API nghiệp vụ trả `private, no-cache` và có ETag. Gửi lại với `If-None-Match` thì nhận 304, thân rỗng.
  - Đổi dữ liệu rồi gửi lại thì nhận 200 với ETag mới.
  - `/auth/login`, `/backup/download`, SSE và phản hồi lỗi vẫn `no-store`.
  - Hai người dùng khác vai trò không nhận nhầm dữ liệu của nhau (AREA_MANAGER bị lọc khu vực).
  - `/assets/*` có `immutable`; `index.html` thì không.
  - Bộ đếm băng thông cộng đúng; ngưỡng 60/80/95% đổi đúng trạng thái; ghi DB theo đợt, không tạo delta mỗi request.
- Đo thực tế (bản chạy máy hoặc bản thử): mở web rồi bấm qua 5 tab như mục 1, lần 2 khi dữ liệu không đổi. **Mục tiêu dưới 500 KB** (hiện khoảng 1.970 KB). Ghi số đo trước/sau vào file bàn giao.
- Chạy lại toàn bộ: `npm test`, `test:fixes`, `test:security`, `test:auth`, `test:collections`, `codexVerification33Cases`, `excelImportDates`. Build client: `cd client; npm run build`.
- Khi chạy test trên bản clone: tạm đổi tên `server/.env` (chứa khóa Supabase thật của bản chạy máy) rồi đổi lại. Không để test gọi Supabase thật.

## 4. Ràng buộc

- Không sửa hoặc xóa dữ liệu vận hành. Không reset hay seed. Không đổi công thức tiền (VAT 8%, trừ 17%, công nợ theo cước gốc).
- Không đổi cách lưu `main`/`delta:*`/`daily:*`, không đổi định dạng `gz1:`. Không rollback về trước `d4750db`.
- Không nới phân quyền. Không đổi `no-store` của các đường dẫn nhạy cảm đã liệt kê ở mục 2.1.
- Chỉ một nơi ghi lên Supabase: bản chạy máy qua Tunnel đang là nơi ghi duy nhất. Không bật Render hay bản thứ hai nối cùng Supabase khi thử.
- Không in hay commit `.env`, khóa, token, dữ liệu khách hàng. Commit bằng `git -c core.autocrlf=false`, giữ kiểu xuống dòng của từng file. Không force-push.
- Không báo "đã triển khai" khi chưa kiểm chứng thực tế. Render đang bị ngừng, nên chỉ kiểm chứng được trên bản chạy máy; ghi rõ phần nào chưa kiểm chứng.

## 5. Kết quả cần bàn giao

- Code, test, client build đạt.
- Cập nhật `CLAUDE.md` mục 2 (đồng hồ băng thông, cache API) và mục 4 kế hoạch nếu có thay đổi các bước chuyển.
- File bàn giao `CODEX_GIAM_BANG_THONG_<ngày>.md`, ghi:
  - file đã sửa;
  - số đo trước/sau;
  - kết quả từng bộ test;
  - cấu hình env mới (`BANDWIDTH_MONTHLY_LIMIT_GB` và các ngưỡng);
  - phần nào chưa kiểm chứng.

## 6. Tiêu chí hoàn thành

- [ ] Vòng 5 tab lần 2 (dữ liệu không đổi) dưới 500 KB.
- [ ] Không còn tải `/business/debts` 2 lần mỗi tab.
- [ ] Giám đốc thấy thẻ "Băng thông tháng này" và các ngưỡng cảnh báo hoạt động.
- [ ] Đường dẫn nhạy cảm vẫn `no-store`; phân quyền không đổi.
- [ ] Toàn bộ test đạt, có file bàn giao.
