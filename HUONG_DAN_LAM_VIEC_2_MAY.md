# Hướng dẫn làm việc song song trên laptop và PC (qua Git)

Lập 30/12/2026. Áp dụng khi cùng một dự án được làm trên **hai máy**: máy bàn (PC) làm chính trong ngày, laptop tiếp nhận vào cuối ngày để kiểm tra, gộp và triển khai.

Kho mã: `honganh226/wed_hoachtoan` (GitHub). **Kho đang để CÔNG KHAI (Public) theo quyết định của chủ dự án ngày 30/12/2026.** Ai có link cũng đọc được toàn bộ kho và lịch sử. `tháng 1.xlsx` (chủ hàng, tuyến, số cont, biển số của 77 cuốc tháng 1) đã nằm sẵn trong kho. Vì vậy **tuyệt đối không commit thêm bất cứ dữ liệu thật nào** (file Excel/CSV/DB, ảnh chụp có tên khách, sao lưu, log có dữ liệu khách); mã nguồn, test và tài liệu chỉ dùng dữ liệu giả.

## 1. Quy tắc vàng (đọc trước)

1. **Render là nơi ghi dữ liệu thật duy nhất.** Không máy nào được chạy web nối vào Supabase thật (`SUPABASE_*`). Hai nơi cùng ghi sẽ ghi đè lẫn nhau và làm hỏng dữ liệu (đã từng suýt xảy ra ngày 01/12/2026).
2. **Không đưa bí mật hay dữ liệu thật vào Git** (kho công khai): `server/.env`, khóa Supabase, `ENCRYPTION_KEY`, `JWT_SECRET`, mật khẩu, file `.db`, file Excel doanh nghiệp (trừ `tháng 1.xlsx` đã có sẵn). `.gitignore` đã chặn phần lớn; đừng dùng `git add -f`. Trước mỗi lần đẩy, xem `git status` và `git diff --cached --stat`.
3. **`main` tự deploy lên Render.** Mỗi lần đẩy lên `main`, Render build lại và web ngắt khoảng 3 phút. Vì vậy:
   - PC **không đẩy thẳng `main`**, chỉ đẩy nhánh riêng.
   - Laptop (hoặc người duyệt) kiểm tra rồi mới gộp vào `main`, vào lúc không ai dùng web.
4. **Mỗi máy một nhánh riêng, một thời điểm chỉ một máy sửa một file.** Không cùng sửa tay một file ở hai máy trong cùng ngày.
5. Không rollback code về trước commit `d4750db` (ghi tăng dần `delta:*`) và `5eae177` (snapshot nén `gz1:`): code cũ không đọc được dữ liệu mới.

## 2. Cài đặt trên PC (làm một lần)

Cần: Windows 10/11, Git, Node.js **22.5 trở lên** (khuyên dùng Node 22 LTS mới nhất), mạng tải được `cdn.sheetjs.com` (thư viện đọc Excel; nếu bị chặn thì `npm ci` lỗi 403).

```powershell
git clone https://github.com/honganh226/wed_hoachtoan.git C:\Users\<tên>\wed_hoachtoan
cd C:\Users\<tên>\wed_hoachtoan
git config core.autocrlf false
cd server; npm ci; cd ..\client; npm ci; cd ..
```

Clone không cần đăng nhập (kho công khai). Muốn **đẩy** nhánh lên thì cần đăng nhập GitHub bằng tài khoản có quyền ghi (Git sẽ mở cửa sổ đăng nhập lần đầu).

**Bản sao dữ liệu để thử trên PC (không nối Supabase):** không cần `.env`. Các bộ test tự tạo cơ sở dữ liệu tạm riêng. Chạy web để xem thử thì tạo `server/.env` với **chỉ** các dòng sau (đừng chép khóa Supabase):

```
NODE_ENV=development
PORT=5000
JWT_SECRET=<chuỗi ngẫu nhiên dài ít nhất 32 ký tự>
DB_PATH=./data/pc_thu/hoachtoan.db
```

File Excel mẫu cho test nhập: `references/KẾ HOẠCH 2026(M).xlsx` **không có trong Git** (dữ liệu công ty). Chép riêng bằng USB hoặc ổ đĩa riêng tư vào thư mục `references/` nếu cần chạy các bài test nhập Excel đầy đủ. Không có file này thì một số bộ test nhập Excel báo thiếu file, các bộ khác vẫn chạy.

## 3. Cài Claude trên PC để làm việc cùng dự án

1. Cài Claude Code (hoặc app Claude) trên PC, mở **thư mục đã clone**.
2. Claude tự đọc `CLAUDE.md` ở gốc repo: đây là bộ nhớ chung của dự án (quy tắc tiền, kiến trúc, trạng thái hệ thống). Bộ nhớ riêng của từng máy **không** được đồng bộ, nên mọi điều quan trọng phải được ghi vào `CLAUDE.md` hoặc file bàn giao.
3. Câu mở đầu nên dán cho Claude trên PC:
   > Đọc `AGENTS.md`, `CLAUDE.md`, `CHUAN_NGHIEP_VU_EXCEL.md`, `HUONG_DAN_LAM_VIEC_2_MAY.md` và bản bàn giao mới nhất (`CLAUDE_BAN_GIAO_*.md`). Làm việc trên nhánh `pc/<ngày>`, không đẩy thẳng `main`, không nối Supabase thật, không in giá trị bí mật.

## 4. Quy trình một ngày

**Sáng, trên PC:**
```powershell
git checkout main
git pull
git checkout -b pc/2026-12-31      # đổi theo ngày
```

**Trong ngày:** làm việc, commit thường xuyên (`git add <file>`, không dùng `git add .` bừa bãi). Trước khi commit, chạy test liên quan (xem mục 6).

**Cuối ngày, trên PC (bàn giao):**
1. Tạo file `BAN_GIAO_PC_<ngày>.md` ở thư mục gốc: đã làm gì, file nào sửa, test đã chạy và kết quả, việc dở, điều cần laptop kiểm tra, rủi ro (không ghi giá trị bí mật).
2. Đẩy nhánh:
```powershell
git add -A    # chỉ khi chắc không có file nhạy cảm; kiểm tra bằng git status trước
git commit -m "mô tả ngắn"
git push -u origin pc/2026-12-31
```

**Tối, trên laptop (người nhận):**
```powershell
git fetch origin
git checkout main; git pull
git diff main..origin/pc/2026-12-31 --stat      # xem PC đã sửa gì
```
Laptop đọc `BAN_GIAO_PC_<ngày>.md`, kiểm tra code, chạy toàn bộ test (mục 6), thử trên bản sao dữ liệu. Đạt thì gộp:
```powershell
git merge --ff-only origin/pc/2026-12-31   # nếu main không đổi; nếu không thì merge thường
git push origin main                        # Render tự deploy: làm lúc ít người dùng
```
Sau khi gộp: kiểm tra web Render (đăng nhập giám đốc, số liệu), cập nhật `CLAUDE.md` nếu có thay đổi quan trọng và xóa nhánh cũ.

**Nếu laptop cũng sửa trong ngày** (việc gấp): làm trên nhánh `laptop/<ngày>`, không sửa các file PC đang sửa; khi gộp `main` thì ai gộp sau phải `git pull` trước.

## 5. Xử lý xung đột và sự cố

- Hai nhánh cùng sửa một dòng: Git báo conflict khi gộp. Mở file, giữ phần đúng, `git add`, `git commit`. Với công thức tiền (`tripFinancials.js` ở cả `server/src/utils` và `client/src/utils`) phải sửa **cả hai** file và chạy lại test.
- Kiểu xuống dòng: nhiều file client dùng CRLF, file server dùng LF. Dùng `git config core.autocrlf false` và đừng để trình soạn thảo đổi hàng loạt kiểu xuống dòng (sẽ làm diff dài vô nghĩa).
- Lỡ commit nhầm file nhạy cảm: **không đẩy**. Nếu đã đẩy: báo ngay, phải đổi khóa/mật khẩu liên quan, không chỉ xóa file (lịch sử Git vẫn giữ).
- Render báo build lỗi sau khi gộp: vào Render → Events, xem log, hoàn lại bằng Rollback (bản deploy cũ vẫn chạy được) rồi sửa tiếp trên nhánh.

## 6. Kiểm thử trước khi gộp vào `main`

```powershell
cd server
npm test
npm run test:fixes
npm run test:security
npm run test:auth
npm run test:collections
node src/tests/codexVerification33Cases.test.mjs   # cần client\dist: cd ..\client; npm run build
node src/tests/excelImportDates.test.mjs
cd ..\client; npm run build
```
Nếu máy có `server/.env` chứa khóa thật thì **đổi tên tạm** trước khi chạy test rồi đổi lại, để test không nạp cấu hình Supabase thật.

Số chuẩn tháng 1/2026 (77 cuốc) để đối chiếu: cước gốc 338.200.000; VAT 27.056.000; có VAT 365.256.000; trừ 17% 62.093.520; sau trừ 303.162.480.

## 7. Thứ không nằm trong Git (phải chép riêng nếu cần)

| Thứ | Ở đâu | Ghi chú |
|---|---|---|
| `server/.env` | từng máy | Khóa thật nằm ở Render → Environment. PC không cần. |
| Dữ liệu thật | Supabase (`hoachtoan_state`) | Chỉ Render ghi. Xem bản sao lưu: `npm run durable:export-day` (cần khóa, chỉ chạy ở laptop khi cần). |
| `references/KẾ HOẠCH 2026(M).xlsx` | laptop `C:\WED_HOACHTOAN\references\` | Chép qua USB/ổ riêng tư. |
| `server/data/`, `*.db` | từng máy | Tự sinh, đã gitignore. |
| `node_modules`, `client/dist` | từng máy | `npm ci` và `npm run build`. |
