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

- **`authRecovery` thỉnh thoảng dừng giữa chừng (mã 127), chưa rõ nguyên nhân.** 2 lần trong 49 lượt trên PC, đều khi chạy nhiều bộ cùng lúc qua Git Bash. Không có lỗi JavaScript hay bản ghi sập của Windows. Hai lần đó rơi vào bản đã sửa, nhưng mã máy chủ của bản đó giống hệt bản cũ. Nếu laptop cũng gặp thì cần tìm tiếp.
- **T33 trong bộ 33 ca gọi ra web Render thật:** thử đăng nhập giám đốc, nếu vào được thì gửi cả lệnh `POST /data/seed` để xem có bị chặn không. Khi chỉ muốn thử trên máy, đặt `TEST_ONLINE_URL=http://127.0.0.1:9`.

## Chờ chủ dự án quyết

- Ẩn nút "Tạo chuyến" với thư ký: máy chủ không cho vai này tạo chuyến.
- Ẩn Trợ lý khi chưa đăng nhập.

## Tóm tắt gửi Codex

Đã nâng compression 1.8.2, semver 7.8.6 và 6.3.2, vite 6.4.6, postcss-selector-parser 6.1.6 (phải `npm ci` lại). Sửa 5 lỗi giao diện ở `App.jsx`, `AiChatBox.jsx`, `enterprise-ui.css`, `index.html`. T10, T32 tự tìm trình duyệt. Không đổi API, schema, dữ liệu hay công thức tiền.

## Nút "Mã QR" đăng nhập (30/12/2026, đã commit trên nhánh PC, chưa đẩy)

- File: `client/public/qr-dang-nhap.png` (ảnh chủ dự án gửi), `client/src/components/LoginQrModal.jsx` (mới), `client/src/App.jsx` (mục "Mã QR đăng nhập" trong menu tài khoản).
- Mã QR trỏ tới `https://qrco.de/bh92ya` (dịch vụ ngoài), chuyển tiếp tới trang chủ web. Không chứa tài khoản/mật khẩu. Ai quản lý link qrco.de có thể đổi đích hoặc link có thể hết hạn.
- Không đổi schema/DB. Kiểm tra: `npm run build` (client) thành công; chạy thử cục bộ (DB trống) thấy hộp mã trên khổ máy tính và điện thoại. Chưa quét thử bằng điện thoại thật từ màn hình này.
- Bước tiếp: đẩy nhánh, laptop kiểm tra rồi gộp `main` để Render cập nhật.
- Tóm tắt gửi Codex: thêm mục hiện mã QR mở trang web trong menu tài khoản; chỉ đổi giao diện.
- Bổ sung: dòng nhỏ "Mã QR đăng nhập" ở màn hình chưa đăng nhập (`LoginModal.jsx` và thẻ đăng nhập trong `App.jsx`).
