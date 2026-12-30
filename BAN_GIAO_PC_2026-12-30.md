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
- `codexVerification33Cases`: 30/32. T10 và T32 không chạy được vì mã ghi cứng đường dẫn Playwright của laptop; trước khi vá cũng vậy. T33 (đăng nhập trang Render) cố ý không cho gọi ra web thật.
- Thử riêng `compression`, 400 lượt tải bị ngắt giữa chừng, đo trên cùng máy:

| | 1.8.1 | 1.8.2 |
|---|---|---|
| Luồng nén còn kẹt | 393 | 0 |
| Bộ nhớ tăng thêm | 119 MB | không tăng |

- Bản 1.8.2: tải đủ gzip và br đúng nội dung, đồng hồ băng thông khớp số byte nhận được, SSE không bị nén và tới ngay.

## Laptop cần làm

1. `git fetch`, rồi `npm ci` ở cả `server` và `client` (bắt buộc, vì thư viện đã đổi).
2. Chạy lại `codexVerification33Cases` để có đủ hai ca trình duyệt T10, T32.
3. Chưa thử với Node 22 như trên Render. Nên chạy test bằng Node 22 trước khi gộp `main`.

## Việc còn mở

- `codexVerification33Cases` ghi cứng đường dẫn Playwright, nên chỉ chạy đủ trên laptop.

## Tóm tắt gửi Codex

Đã nâng compression 1.8.2, semver 7.8.6 và 6.3.2, vite 6.4.6, postcss-selector-parser 6.1.6. Không đổi API, schema hay nghiệp vụ. Phải `npm ci` lại ở hai thư mục.
