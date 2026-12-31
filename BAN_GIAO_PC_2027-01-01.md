# Bàn giao PC cho laptop, 01/01/2027

Đọc file này trước. Chi tiết từng phần nằm ở các file nêu bên dưới.

## Trạng thái

- Web thật (Render) chạy `main` = `14faf5d`. Mọi thay đổi mã của PC đã lên web, được chủ dự án duyệt từng lần. Kiểm 01/01/2027: health 200.
- Nhánh PC `pc/2026-12-30` chỉ hơn `main` phần tài liệu. PC không còn mã dở.
- Nhánh chung `chung` được tạo lần đầu trong đợt này, có đủ mã của PC. Laptop bắt đầu từ đây.
- Không thêm bảng hay cột. Chuyến có thêm `customer_paid_date`, `customer_due_date`, khách có entity `customer_terms` (đều trong `director_records`). Ảnh phơi mã hóa nằm ở Supabase Storage.

## Laptop làm lần đầu

1. Xem `git status` trước. Laptop còn việc chưa commit thì dừng, hỏi chủ dự án; không xóa, không chép đè. `C:/WED_HOACHTOAN` là thư mục cũ, không phải kho Git, không đụng vào.
2. Dùng Node 22 bản mới nhất hoặc Node 24 từ 24.16 trở lên. Node 24.15.0 trên Windows hay sập với mã 127, không phải lỗi dự án.
3. Đặt email ẩn GitHub cho kho (mục 4 trong `HUONG_DAN_LAM_VIEC_2_MAY.md`). Email thật sẽ bị công cụ chặn.
4. Trong kho đã clone, chạy lần lượt:
   - `git fetch origin`
   - `git switch --detach origin/chung` (bản cũ trên laptop chưa có công cụ đồng bộ)
   - `node cong-cu/dong-bo.mjs sang --may=laptop` (tạo nhánh `laptop/<ngày>`)
   - `npm ci` trong `server` và trong `client` (thư viện đã đổi)
5. Đọc `AGENTS.md`, `CLAUDE.md`, `CHUAN_NGHIEP_VU_EXCEL.md`, `CHUAN_FILE_KE_HOACH_2026.md`, `HUONG_DAN_LAM_VIEC_2_MAY.md`.

`CLAUDE.md` chưa ghi các thay đổi từ 30/12; chỗ nào khác nhau thì theo file này và các file bàn giao mới.

## Đã làm trên PC (30 và 31/12/2026)

| Phần | Xem ở |
| --- | --- |
| Sửa quyền, khóa sổ, lưu trữ, số tiền; mã QR; ảnh phơi lên Supabase; lãi theo xe, tuyến, khách; quản lý khu và thư ký xem chuyến với số lãi che | `BAN_GIAO_PC_2026-12-30.md` |
| Công nợ theo số ngày, hạn trả, ngày hẹn; 4 việc nhỏ ở danh sách chuyến | `BAN_GIAO_PC_2026-12-31.md` |
| Đưa Excel lên: tự kiểm từng ô, xem trước, cập nhật, hoàn tác | `BAN_GIAO_EXCEL_2026-12-31.md` |
| Chọn năm ở các màn báo cáo (2027) | `CLAUDE_BAN_GIAO_NAM_2027_2026-12-31.md` |
| Đăng nhập và Tổng quan theo mẫu A | `CLAUDE_BAN_GIAO_GIAO_DIEN_MAU_A_2026-12-31.md` |
| Tự xóa một dòng lịch sử thử | `CLAUDE_BAN_GIAO_XOA_LICH_SU_THU_2026-12-31.md` |
| Trợ lý ghi tên cuốc thay mã nội bộ | `CLAUDE_BAN_GIAO_TRO_LY_TEN_CUOC_2026-12-31.md` |
| Giữ lại ô cộng tổng khi đưa Excel lên | `CLAUDE_BAN_GIAO_O_CONG_TONG_2026-12-31.md` |

## Việc còn mở

1. **Hai ô sai trong Excel, số sai có thể vẫn ở trên web.** Chủ dự án hoặc kế toán tự sửa rồi đưa lại cả file; Claude không đoán số:
   - T4 dòng 106 (`C20260429-003`), TIỀN ĐƯỜNG 18.400.000 là công thức cộng các dòng khác.
   - T10 dòng 69, DẦU 3.520.800. Chưa sửa ô này thì đừng nhập giá dầu ngày 14/10.
2. Chưa kiểm: đưa file Excel thật lên web thật và bộ nhớ Render lúc đó (lần đầu nên làm lúc vắng người), điện thoại thật, bản in giấy.
3. Chưa làm, chỉ làm khi chủ dự án chọn: các màn khác theo mẫu A; sửa ô sai ngay trên web; cảnh báo dầu bất thường; che số lãi ở form tạo chuyến và thông báo lưu (danh sách chuyến đã che theo vai trò, hai chỗ này thì chưa).

## Phải giữ

- Chuyến `C20261107-003` là **chuyến thật**, không xóa.
- Lên web (`main`) chỉ khi chủ dự án đồng ý trực tiếp từng lần. Cách PC đã dùng: mở yêu cầu gộp, chờ GitHub `verify` đạt, đẩy `main` không ép, rồi kiểm health. Mỗi lúc chỉ một máy lên web.
- Chỉ Render ghi Supabase. Không máy nào nối Supabase thật, không thử ghi trên web thật.
- Kho đang Public: không commit dữ liệu thật, tên khách, số cont, khóa, mật khẩu, email thật. Khóa trong file thử phải sinh ngẫu nhiên.
- Không đổi công thức tiền, không tự sửa dữ liệu cũ. Sửa chuyến phải đi qua `saveEntity`; tuổi nợ chỉ tính ở `client/src/utils/debtAging.js`.
- Giữ kiểu xuống dòng của từng file, commit bằng `git -c core.autocrlf=false`.
- Không quay mã về trước `d4750db`.

## Không có trong Git

Bộ công ty agent (`~/CongTyAgent`), bộ nhớ riêng của Claude trên PC, `.env`, file Excel trong `references/`. Cần thì chủ dự án chép riêng.

## Câu mở đầu cho Claude trên laptop

> Máy này là laptop. Đọc BAN_GIAO_PC_2027-01-01.md trên nhánh chung (git fetch origin, rồi git show origin/chung:BAN_GIAO_PC_2027-01-01.md) và làm theo mục "Laptop làm lần đầu". Laptop còn việc chưa commit thì dừng lại hỏi tôi. Xong thì báo tôi trạng thái, chưa sửa gì và chưa lên web.

Tóm tắt gửi Codex: PC không còn mã dở; bắt đầu từ `chung`, theo mục "Phải giữ".
