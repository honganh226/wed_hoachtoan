# Hướng dẫn làm việc song song trên laptop và PC (qua Git)

Lập 30/12/2026. Áp dụng khi cùng một dự án được làm trên **hai máy**: PC và laptop làm ngang hàng, mỗi máy có Claude riêng. Hai máy gộp việc hằng ngày vào `chung`. Chỉ laptop được triển khai.

Kho mã: `honganh226/wed_hoachtoan` (GitHub). **Kho đang để CÔNG KHAI (Public) theo quyết định của chủ dự án ngày 30/12/2026.** Ai có link cũng đọc được toàn bộ kho và lịch sử. `tháng 1.xlsx` (chủ hàng, tuyến, số cont, biển số của 77 cuốc tháng 1) đã nằm sẵn trong kho. Vì vậy **tuyệt đối không commit thêm bất cứ dữ liệu thật nào** (file Excel/CSV/DB, ảnh chụp có tên khách, sao lưu, log có dữ liệu khách); mã nguồn, test và tài liệu chỉ dùng dữ liệu giả.

## 1. Quy tắc vàng (đọc trước)

1. **Render là nơi ghi dữ liệu thật duy nhất.** Không máy nào được chạy web nối vào Supabase thật (`SUPABASE_*`). Hai nơi cùng ghi sẽ ghi đè lẫn nhau và làm hỏng dữ liệu (đã từng suýt xảy ra ngày 01/12/2026).
2. **Không đưa bí mật hay dữ liệu thật vào Git** (kho công khai): `server/.env`, khóa Supabase, `ENCRYPTION_KEY`, `JWT_SECRET`, mật khẩu, file `.db`, file Excel doanh nghiệp (trừ `tháng 1.xlsx` đã có sẵn). `.gitignore` đã chặn phần lớn; đừng dùng `git add -f`. Trước mỗi lần đẩy, xem `git status` và `git diff --cached --stat`.
3. **Đẩy lên `main` làm Render tự triển khai và web ngắt khoảng 3 phút.** Cả hai máy đồng bộ qua nhánh riêng và `chung`. Chỉ laptop được gộp `chung` vào `main` khi chủ dự án đồng ý và lúc ít người dùng.
4. **Một file một chủ trong ngày.** Chia việc theo phần ngay từ sáng. Hai file `server/src/utils/tripFinancials.js` và `client/src/utils/tripFinancials.js` luôn do cùng một máy phụ trách.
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
3. Câu mở đầu cho Claude trên mỗi máy (thay tên máy cho đúng)

   > Máy này là <pc hoặc laptop>. Đọc AGENTS.md, CLAUDE.md, CHUAN_NGHIEP_VU_EXCEL.md, HUONG_DAN_LAM_VIEC_2_MAY.md, VIEC_2_MAY.md và bản bàn giao mới nhất của cả hai máy. Chỉ sửa phần đã nhận trên nhánh riêng hôm nay. Không tự triển khai, không nối Supabase thật, không in bí mật.

## 4. Quy trình một ngày trên cả hai máy

**Một lần trên mỗi máy.** Chỉ clone một lần theo mục 2. Máy đã có kho thì dùng tiếp. Từ thư mục gốc, đặt email ẩn đúng như GitHub → Settings → Emails. Thay cả hai chỗ trống trước khi chạy.

```powershell
git config --local user.email "<mã số>+<tên>@users.noreply.github.com"
```

Không đồng bộ `.env`, dữ liệu, `node_modules`, bộ nhớ riêng của Claude hay thư mục công ty agent. Giữ chúng ngoài Git.

**Sáng.** Kiểm tra `git status`. Lần đầu PC chạy `node cong-cu/dong-bo.mjs sang --may=pc`, laptop chạy `node cong-cu/dong-bo.mjs sang --may=laptop`. Từ lần sau cả hai chạy

```powershell
node cong-cu/dong-bo.mjs sang
```

Nhánh riêng là `pc/YYYY-MM-DD` hoặc `laptop/YYYY-MM-DD` theo giờ Việt Nam. Điểm bắt đầu là `origin/chung`, lần đầu chưa có thì dùng `origin/main`. Chạy lại cùng ngày sẽ gộp cập nhật vào nhánh hôm nay.

Mỗi sáng thống nhất phần việc, chọn một máy ghi cả hai dòng vào `VIEC_2_MAY.md` (máy, việc, file hoặc thư mục, trạng thái), commit rồi chạy `gui`. Máy kia chạy `xem` rồi đọc bảng bằng `git show origin/pc/YYYY-MM-DD:VIEC_2_MAY.md` nếu PC ghi, thay tên máy và ngày cho đúng. Một file chỉ có một chủ trong ngày, kể cả bảng này. Giao cả cặp `tripFinancials.js` cho cùng một máy.

**Giữa ngày.** Chọn từng file bằng `git add <file>`, xem `git diff --cached --stat` rồi `git commit -m "mô tả ngắn"`. Mỗi máy có thể gửi tiến độ và xem việc máy kia.

```powershell
node cong-cu/dong-bo.mjs gui
node cong-cu/dong-bo.mjs xem
```

`gui` chỉ đẩy nhánh riêng. Khi cần gửi nhanh có thể dùng `gui --bo-test`, vẫn kiểm tra an toàn. `xem` tải thông tin nhánh, báo file cùng sửa và commit mới của máy kia, giữ nguyên mã đang làm.

**Tối.** Mỗi máy ghi riêng `BAN_GIAO_PC_<ngày>.md` hoặc `BAN_GIAO_LAPTOP_<ngày>.md` theo ngày Việt Nam (YYYY-MM-DD). Ghi phần đã làm, file sửa, kết quả test, việc dở và rủi ro. Không ghi bí mật. Commit cả bản bàn giao, đảm bảo cây sạch rồi chạy

```powershell
node cong-cu/dong-bo.mjs toi
```

Máy nào xong trước cũng được. `toi` gộp, kiểm tra, đẩy nhánh riêng rồi cập nhật `chung`. Nếu máy kia vừa đẩy, công cụ gộp và kiểm tra lại, tối đa 3 lượt. Máy xong sau có cả hai phần. Máy xong trước nhận phần còn lại khi chạy `sang` hôm sau. Không cần clone lại.

**Lên web thật là bước riêng, chỉ trên laptop.** Sau khi cả hai đã xong, chạy `git fetch origin`, xem `git diff --stat origin/main...origin/chung`, đọc hai bản bàn giao và kiểm tra bản `origin/chung` theo mục 6 với dữ liệu thử. Chỉ khi chủ dự án đồng ý và lúc ít người dùng mới chạy từng lệnh sau. Dừng ngay nếu có lỗi hoặc bản đã duyệt thay đổi.

```powershell
git switch main
git merge --ff-only origin/main
git merge --ff-only origin/chung
git push origin main
```

Kiểm tra đăng nhập giám đốc và số liệu trên Render. Nếu cần, cập nhật `CLAUDE.md` trên nhánh riêng.

## 5. Xử lý xung đột và sự cố

- Còn việc từ ngày cũ thì chuyển sang nhánh được báo, chạy `toi` cho xong rồi chạy `sang`. Nếu cây chưa sạch, xem `git status` và commit đúng phần việc trước.
- Xung đột cùng dòng thì mở từng file được báo, thống nhất phần cần giữ, bỏ dấu xung đột, chạy `git add <file>` rồi `git commit`. Chạy lại lệnh vừa dừng (`toi` vào buổi tối). Muốn hủy lần gộp đang dở thì chạy `git merge --abort`. Kiểm tra cả hai bản công thức tiền và chạy lại test.
- Đổi tên tạm `server/.env` trước khi kiểm thử, giữ file tạm ngoài kho và đổi lại sau. Nếu lockfile đổi, công cụ chạy `npm ci` ở thư mục tương ứng. Nếu build hoặc test lỗi, xem 30 dòng cuối, sửa, commit rồi chạy lại. `toi` không cho bỏ test.
- Bị chặn vì email hoặc file nhạy cảm thì không đẩy. Sửa cả lịch sử commit chưa gửi, kể cả khi đã xóa file ở commit sau. Nếu đã đẩy bí mật, báo ngay và đổi khóa hoặc mật khẩu liên quan vì lịch sử Git vẫn giữ bản cũ.
- Giữ `git config core.autocrlf false` để tránh đổi hàng loạt CRLF của client và LF của server.
- Nếu Render báo lỗi, xem Events và log, dùng Rollback về bản tương thích nếu cần rồi sửa trên nhánh riêng. Không quay về trước hai mốc ở mục 1.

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
