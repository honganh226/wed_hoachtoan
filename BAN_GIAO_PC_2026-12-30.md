# Bàn giao từ PC, ngày 30/12/2026

Nhánh: `pc/2026-12-30`, tách từ `main` = `2550073`. Codex rà và sửa, Claude trên PC kiểm tra.

## Đã làm: vá 5 cảnh báo bảo mật của thư viện

| Phần | Gói | Mức | Nâng | Có chạm web thật không |
|---|---|---|---|---|
| server | compression | nặng | 1.8.1 → 1.8.2 | Có. Khách ngắt tải giữa chừng làm kẹt bộ nhớ |
| server | semver | vừa | 7.8.5 → 7.8.6 | Có trong tiến trình (qua jsonwebtoken), khó bị kích hoạt |
| client | vite | nghiêm trọng | 6.4.5 → 6.4.6 | Không. Chỉ máy đang chạy `npm run dev` |
| client | postcss-selector-parser | vừa | 6.1.5 → 6.1.6 | Không. Chỉ lúc dựng |
| client | semver | vừa | 6.3.1 → 6.3.2 | Không. Chỉ lúc dựng |

File sửa: `server/package.json`, `server/package-lock.json`, `client/package.json`, `client/package-lock.json`. Không sửa mã nguồn, công thức tiền, schema hay dữ liệu.

## Kết quả kiểm tra (Windows, Node 24.15, cài mới bằng `npm ci`)

- `npm audit`: 0 lỗ hổng ở cả server và client. Client dựng được.
- Đạt: `npm test`, `test:fixes`, `test:security`, `test:auth`, `test:collections`, `excelImportDates`.
- `codexVerification33Cases`: lúc đó đạt 30/32, vì T10 và T32 ghi cứng đường dẫn Playwright của laptop (đã sửa, xem dưới). T33 (đăng nhập trang Render) cố ý không cho gọi ra web thật.
- Thử riêng `compression`, 400 lượt tải bị ngắt giữa chừng, đo trên cùng máy:

| | 1.8.1 | 1.8.2 |
|---|---|---|
| Luồng nén còn kẹt | 393 | 0 |
| Bộ nhớ tăng thêm | 119 MB | không tăng |

- Bản 1.8.2: tải đủ gzip và br đúng nội dung, đồng hồ băng thông khớp số byte nhận được, SSE không bị nén và tới ngay.

## Đã làm: 5 lỗi giao diện

| Lỗi | Đã sửa | File |
|---|---|---|
| Chưa đăng nhập vẫn mở được form Tạo chuyến | Ẩn nút, không dựng form; hết phiên hay đăng xuất thì form đóng | `App.jsx` |
| Chưa đăng nhập mà ghi "Giám đốc" | Chỉ hiện nhãn đúng vai trò | `App.jsx` |
| Chưa đăng nhập vẫn gọi 5 lượt dữ liệu | Chỉ gọi `/health` | `App.jsx` |
| Trợ lý ảo hiện dấu sao, nhắc câu gợi ý khi không có | Chữ đậm thật; câu nhắc theo danh sách gợi ý | `AiChatBox.jsx` |
| Điện thoại: nút gãy dòng, chữ ô nhập nhỏ, khóa phóng to | Nút một dòng, ô nhập 16px tới bề rộng 767px, bỏ khóa | `enterprise-ui.css`, `index.html` |

Đã mở bằng Edge ở 320, 375 và 1100px với khách và giám đốc, ở 1100px với thư ký và kế toán: đạt hết, không lỗi trang. Chưa thử trên iPhone thật.

## Đã làm: bộ 33 ca chạy được trên mọi máy

T10 và T32 tự tìm Playwright và Edge/Chrome. Thiếu thì ghi SKIP, không tính là đạt. Trên PC: 32 đạt, 0 hỏng, T33 bỏ qua. Muốn chạy hai ca này trên máy chưa có Playwright: `cd server; npm i --no-save playwright-core`.

## Laptop cần làm

1. `git fetch`, rồi `npm ci` ở cả `server` và `client` (bắt buộc, vì thư viện đã đổi).
2. Chạy test bằng Node 22 trước khi gộp `main`. PC chạy Node 24, Render chạy Node 22.
3. Mở web trên điện thoại thật, xem đầu trang, form Tạo chuyến và các bảng có ô nhập.

## Cần lưu ý

- **`authRecovery` thỉnh thoảng dừng giữa chừng (mã 127): do Node 24.15.0 trên PC tự sập, không phải mã dự án.**
  - Nguyên nhân: trên Windows, Node 24.15.0 dùng một biến chưa khởi tạo mỗi lần nối mạng (`uv__is_fast_loopback_fail_supported`, `deps/uv/src/win/tcp.c`). Thỉnh thoảng Windows tắt Node với mã `0xC0000409`, Git Bash hiện là 127.
  - Số đo: đoạn thử chỉ dùng Node, nối vào cổng `127.0.0.1` không ai nghe. 24.15.0 sập 7/10 tiến trình; 24.22.1 và 22.22.0 đều 0/8; 24.14.0 và 24.11.1 đều 0/4. Phần mở/tắt máy chủ của `authRecovery` trên 24.15.0 cũng sập cùng mã.
  - Mã nguồn Node đã khởi tạo biến này từ 24.16.0. Bản 22.22.0 thì chưa, nên laptop chạy Node 22 trên Windows có thể dính. Render chạy Linux nên không dính.
  - Đã nâng Node trên PC lên 24.22.3 ngày 30/12/2026. Sau khi nâng: phép thử trên sập 0/10 tiến trình (106.196 lượt nối), authRecovery đạt 30/30 lượt, toàn bộ test đạt.
  - Chưa có stack trace, nên việc lần sập nằm đúng dòng mã trên vẫn là suy từ mã nguồn và số đo.
- **T33 trong bộ 33 ca gọi ra web Render thật:** thử đăng nhập giám đốc, nếu vào được thì gửi cả lệnh `POST /data/seed` để xem có bị chặn không. Khi chỉ muốn thử trên máy, đặt `TEST_ONLINE_URL=http://127.0.0.1:9`.

## Chờ chủ dự án quyết

- Ẩn nút "Tạo chuyến" với thư ký: máy chủ không cho vai này tạo chuyến.
- Ẩn Trợ lý khi chưa đăng nhập.

## Tóm tắt gửi Codex

Đã nâng compression 1.8.2, semver 7.8.6 và 6.3.2, vite 6.4.6, postcss-selector-parser 6.1.6 (phải `npm ci` lại). Sửa 5 lỗi giao diện ở `App.jsx`, `AiChatBox.jsx`, `enterprise-ui.css`, `index.html`. T10, T32 tự tìm trình duyệt. Không đổi API, schema, dữ liệu hay công thức tiền.

## Nút "Mã QR" đăng nhập (30/12/2026, trên nhánh PC)

- File: `client/public/qr-dang-nhap.png` (ảnh chủ dự án gửi), `client/src/components/LoginQrModal.jsx` (mới), `client/src/App.jsx` (mục "Mã QR đăng nhập" trong menu tài khoản).
- Mã QR trỏ tới `https://qrco.de/bh92ya` (dịch vụ ngoài), chuyển tiếp tới trang chủ web. Không chứa tài khoản/mật khẩu. Ai quản lý link qrco.de có thể đổi đích hoặc link có thể hết hạn.
- Không đổi schema/DB. Kiểm tra: `npm run build` (client) thành công; chạy thử cục bộ (DB trống) thấy hộp mã trên khổ máy tính và điện thoại. Chưa quét thử bằng điện thoại thật từ màn hình này.
- Bước tiếp: đẩy nhánh, laptop kiểm tra rồi gộp `main` để Render cập nhật.
- Tóm tắt gửi Codex: thêm mục hiện mã QR mở trang web trong menu tài khoản; chỉ đổi giao diện.
- Bổ sung: dòng nhỏ "Mã QR đăng nhập" ở màn hình chưa đăng nhập (`LoginModal.jsx` và thẻ đăng nhập trong `App.jsx`).

## Sửa lỗi sau đợt rà toàn web (30/12/2026)

Codex viết phần lớn mã, Antigravity viết một phần giao diện, Claude kiểm và sửa lại. Không đổi schema, không đổi công thức VAT 8% và trừ 17%, không sửa dữ liệu cũ đang có.

**Máy chủ, quyền và lưu trữ**
- Kiểm quyền, khóa sổ và chống ghi trùng thống nhất trên mọi đường ghi (`utils/apiPath.js`, các middleware, `periodLock.service.js`). Kỳ đã khóa trả 423.
- Hoàn phơi muộn: kiểm theo kỳ của NGÀY HOÀN. Chuyến ở tháng đã khóa vẫn hoàn được vào tháng đang mở.
- Lưu lên Supabase chưa chắc chắn thì đối chiếu lại rồi mới báo; tự khôi phục khi kết nối bình thường trở lại.
- Ảnh phơi cũ chỉ xóa sau khi bản ghi mới đã lưu xong. Quản lý khu chỉ thấy lương, KPI của khu mình.

**Máy chủ, số tiền**
- Bảng `trips` và lớp phủ giám đốc cập nhật cùng nhau (`trip.service.js`, `syncTripOverlay`).
- Báo cáo dùng chung `services/tripLedger.js`: bỏ chuyến đã hủy; đã thu theo `customer_payment_status`, không theo `status=PAID`; đối trừ tách khỏi tiền thu. Số thu một phần nhập tay vẫn được giữ và trừ nợ.
- Tiền phơi tính cho đúng chủ từng khoản. Nợ nhà xe trừ số đã trả. Kỳ hạch toán theo tên sheet, không còn cố định năm 2026.
- Nhập Excel: đọc đúng `1.200.000` và `12,5 lít`; ô tiền hoặc dầu không đọc được thì chặn và chỉ rõ ô. Ngày lệch năm giữ nguyên, chỉ cảnh báo.

**Giao diện**
- Bấm lưu nhiều lần chỉ gửi một lần (`hooks/useModalSubmit.js`). Escape chỉ đóng hộp thoại trên cùng (`hooks/useModalEscape.js`).
- Ảnh phơi không lưu nhầm chuyến; mở form mới thì trắng; hộp hoàn phơi nổi trên chi tiết chuyến ở điện thoại.
- Tổng quan có lọc quý và một ngày; báo cáo bên trong theo đúng kỳ và phạm vi đang chọn.
- Chi tiết chuyến hiện đúng tiền phơi (trước luôn báo chưa phát sinh do đọc sai tên trường).
- Thư ký không còn nút tạo chuyến, nhập Excel và vào thẳng tab Tiền phơi. Chưa đăng nhập thì không có Trợ lý.
- Hàng đợi khi mất mạng gửi kèm đăng nhập, giữ lại mục lỗi và báo lý do.

**Kiểm tra** (Windows, Node 24.22.3): 26/26 file test đạt, build đạt. Test mới: `suaLoiQuyen20261230`, `suaLoiTien20261230` (có trong `npm run test:fixes`). Ba test cũ được chỉnh dữ liệu giả lập cho đúng thực tế: `baseFareCollections`, `baseFareDebts.integration`, `codexVerification33Cases` (T29). Trên trình duyệt với dữ liệu giả: khách chưa đăng nhập, thư ký, giám đốc; lọc quý và tháng khớp phép tính tay; bấm lưu ba lần chỉ tạo một chuyến; hộp hoàn phơi, ảnh phơi, chi phí ở 375px.

**Soát lại giao diện (tối 30/12):** Antigravity soát, Claude kiểm. Giữ mã chống trùng khi đóng form giữa chừng rồi gửi lại; ảnh phơi mở được cho chuyến ngoài danh sách; trạng thái thu để trống không hiện là đã thanh toán; Escape không đóng hai lớp cùng lúc; hàng đợi mất mạng gửi đúng kiểu JSON. 26/26 file test và build đạt. Đã mở đủ các tab của kế toán trên trình duyệt.

**Quản lý khu xem danh sách chuyến:** `GET /business/trips` nay cho quản lý khu, máy chủ chỉ trả chuyến thuộc khu của họ; các báo cáo khác trong `/business` vẫn đóng. Trên màn hình, khoản trừ 17%, cước sau trừ 17% và chênh lệch được che, bấm một lần là hiện (theo ý chủ dự án); đây là che trên màn hình, dữ liệu vẫn được gửi về máy họ. Nút ghi nhận/thu hoàn phơi ẩn với vai này. Không đổi công thức, không đổi cấu trúc dữ liệu. Test mới `quanLyKhu20261230`; 27/27 file test và build đạt; đã bấm thử ở cỡ máy tính và điện thoại.

**Thư ký xem danh sách chuyến:** `GET /business/trips` nay cho cả thư ký, thấy chuyến mọi khu; số lãi che và bấm để hiện như quản lý khu (chủ dự án chọn 30/12). Các báo cáo tài chính vẫn đóng; `GET /business/trip/:id` vẫn chỉ trả thông tin đối chiếu phơi. Ẩn nút nhập chi phí, ảnh EIR, ghi nhận/thu hoàn phơi trong tab này vì máy chủ không cho thư ký làm. 27/27 file test và build đạt; đã bấm thử trên trình duyệt cỡ máy tính.

**Ảnh phơi lưu vào Supabase Storage (chủ dự án chọn 30/12, chưa lên web thật):**
- Trước đây ảnh chỉ nằm trên ổ tạm của Render nên mất sau mỗi lần cập nhật web. Nay ảnh được mã hóa (`ENCRYPTION_KEY`), cất vào kho riêng tư `eir-photos` xong mới ghi dữ liệu; ổ máy chủ chỉ là bản đệm. Mã: `server/src/services/eirPhotoStore.service.js`. Không đổi bảng dữ liệu, định dạng snapshot hay công thức.
- Cất lỗi thì báo gửi lại, ảnh cũ còn nguyên. Ảnh bị thay hoặc gỡ vào `trash/<ngày>/`, giữ 30 ngày. Giám đốc, kế toán thấy danh sách chuyến mất ảnh và cảnh báo khi kho dùng từ 80%.
- Biến tùy chọn: `EIR_PHOTO_BUCKET` (`eir-photos`), `EIR_STORAGE_LIMIT_MB` (1024), `EIR_TRASH_KEEP_DAYS` (30). Đổi hoặc mất `ENCRYPTION_KEY` thì không mở được ảnh cũ.
- `client/public/sw.js` không giữ ảnh phơi trên máy người dùng nữa và xóa bản lưu cũ. `server/uploads/` đã vào `.gitignore`.
- 28/28 file test và build đạt; đã bấm thử lưu, xem, thay, gỡ, kho lỗi, mất ảnh với kho giả. **Chưa thử với Supabase thật.**
- **Trước khi đưa lên web thật:** tải về các ảnh còn xem được, vì lần cập nhật đó xóa ổ tạm. **Sau khi lên:** lưu thử một ảnh, khởi động lại dịch vụ rồi mở lại ảnh; mở danh sách mất ảnh để bổ sung.
- Còn biết: nếu ghi dữ liệu lỗi sau khi đã cất ảnh, kho có thể thừa một ảnh không dùng. Script cũ `server/src/scripts/verifyTasks34and35.js` gọi cách lưu ảnh cũ nên không chạy được nữa.

**Sửa theo lượt kiểm của build1:** trang đăng nhập hết tràn ngang ở 320 và 375px; ô nhập trong hộp thoại trên điện thoại đủ 16px (iPhone không tự phóng to); "Khoảng ngày" mặc định kết thúc ở hôm nay thay vì 30/11; bỏ tên khách và số tiền ghi cứng ở Công nợ, Tổng quan và `excelMonthService.js`, khoản đối trừ lấy từ dữ liệu. `test:fixes` có thêm `quanLyKhu20261230` và `khoAnhPhoi20261230`. Tên khách vẫn còn trong lịch sử git và `directorAssistant.test.mjs`.

**Lãi theo xe, tuyến, khách (Codex viết, build1 kiểm, MAIN duyệt; chưa lên web thật):**
- Tab 3 của Báo cáo tài chính có "Theo xe / Theo tuyến / Theo khách", bấm một dòng hiện các chuyến. Helper `client/src/utils/profitBreakdown.js`; không thêm API, công thức hay thay đổi dữ liệu.
- **Số có thể khác bản cũ:** `computeAggregateMetrics` (client) nay dùng chi phí nhóm đã chia (`allocated_toll`, `allocated_subcontractor_cost`) thay cho số gốc. Tổng của phạm vi chứa đủ nhóm không đổi; lọc theo xe, khách hoặc từng tháng khi nhóm bị tách thì đổi. Nợ nhà xe vẫn theo `cuoc_ra` gốc. Nhóm chưa chia giữ số gốc và hiện số chuyến chưa chia.
- Số lỗ hiện dấu trừ, màu đỏ ở Báo cáo tài chính, Báo cáo tháng, Tổng quan (`signedVnd`, `profitColor`). Cột biểu đồ tháng lỗ không còn tràn khung. Bản in dùng bảng kiểu riêng `printStyles`: thêm lớp màu mới thì phải khai báo ở đó, nếu không số lỗ in ra màu xanh.
- Bảng theo xe có dòng "Chưa ghi biển số" cho các chuyến trước đây không nằm trong bảng. `directorAssistant.test.mjs` đã thay tên khách bằng tên giả.
- 29/29 file test và build đạt, đã bấm thử bằng vai kế toán ở máy tính và 375px với dữ liệu giả. **Chưa thử:** dữ liệu thật, in ra giấy.

**Đã lên web thật 30/12/2026 23:48 giờ Hàn (chủ dự án đồng ý):** `main` = `f8a1a5b`, yêu cầu gộp số 1, GitHub kiểm đạt hết trên Linux/Node 22. Trước khi lên đã diễn tập với kho giả: khôi phục dữ liệu bản cũ ghi, quay lại `2550073` vẫn đọc và ghi được (chỉ không mở được ảnh lưu bằng bản mới).
- Đã kiểm không đăng nhập: trang mới, health 200, API nghiệp vụ trả 401.
- Chủ dự án đã đăng nhập kiểm số liệu và ảnh phơi trên web thật, báo đều đúng (31/12/2026). **Còn phải kiểm:** mở lại ảnh đó sau lần Render khởi động lại kế tiếp.
- `.gitleaksignore` chỉ bỏ qua hai khóa JWT giả của `writeFlows20261128.test.mjs`. Thêm mục mới phải xem từng giá trị trước.

**Chưa kiểm:** iPhone thật, chụp ảnh bằng camera, mất mạng trên máy thật, bản in giấy, file Excel thật ngoài tháng 1, Supabase thật.

**Lưu ý khi lên web:** số "đã thu" ở báo cáo lãi lỗ, KPI và lương có thể khác trước, vì trước đây tính cả chuyến hủy và chuyến `PAID` chưa thu. Sau khi gộp, đối chiếu lại tổng đã thu và còn phải thu.

## Làm song song hai máy

Quy trình ở `HUONG_DAN_LAM_VIEC_2_MAY.md`, công cụ `cong-cu/dong-bo.mjs`, bảng chia việc `VIEC_2_MAY.md`. Laptop cần đặt email ẩn của GitHub một lần trước khi commit.

**Tóm tắt gửi Codex:** đọc mục này trước khi sửa tiền hoặc quyền. Truy vấn báo cáo mới phải đi qua `tripLedger.js`; hộp thoại mới dùng hai hook chung.
