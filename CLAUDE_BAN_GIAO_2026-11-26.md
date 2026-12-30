# Bàn giao 26/11/2026: sửa trạng thái TƯƠI trên bản online, nén snapshot Supabase

## Đã làm
- Theo quy tắc đã chốt ngày 25/11/2026 (cột TƯƠI để trống hoặc ghi "TƯƠI" nghĩa là khách đã thanh toán), đã sửa dữ liệu online: **233 cuốc** đổi từ `CHUA_TT` sang `TUOI`. Mỗi cuốc có `received_amount` bằng cước gốc. Mỗi lần sửa đều ghi lịch sử với lý do và tham chiếu dòng Excel nguồn.
- Kiểm tra chỉ đọc sau khi sửa (1.065 cuốc):
  - Trạng thái: `DA_TT` 598, `TUOI` 233, `CHUA_TT` 232, `X` 2.
  - Tổng cước gốc 5.676.255.000, đã thu 4.421.465.000, **còn phải thu 1.254.790.000**.
  - Hai cuốc `X` là STT 6 và STT 20 của tháng 1. Kế toán sẽ tự sửa: STT 6 thành "Đã TT", STT 20 thành "Đối trừ".
- Repo `honganh226/wed_hoachtoan`, nhánh `main`:
  - `f92c6c8`: thêm `POST /api/v1/manage/trips/batch-payment-status` (chỉ DIRECTOR). Đổi `TUOI`/`DA_TT` cho nhiều cuốc trong một lần ghi Supabase. Chỉ đổi cuốc đang `CHUA_TT`, chưa có tiền thu hay đối trừ. Mỗi cuốc vẫn đi qua `saveEntity`, nên vẫn kiểm tra phiên bản, khóa sổ và ghi lịch sử.
  - `5eae177`: snapshot Supabase được nén gzip trước khi mã hóa AES-256-GCM. Bản nén có tiền tố `gz1:` và nhỏ hơn khoảng 8 lần trên dữ liệu tháng 1. Bản cũ chưa nén vẫn đọc được. Thời gian chờ gọi Supabase tăng từ 120 giây lên 300 giây. **Không rollback về trước commit `5eae177`**, vì Supabase đã lưu bản `gz1` mà code cũ không đọc được.
  - Bản đang chạy trên Render: `5eae177`, đã kiểm tra.

## Sự cố gặp phải
- Mỗi lần ghi, máy chủ gửi toàn bộ DB lên Supabase. Sau vài trăm lần sửa từng cuốc, Supabase trả 504 khi đọc snapshot. Hai lần deploy `f92c6c8` và `5eae177` thất bại ở bước health check vì máy chủ mới không khôi phục kịp dữ liệu. Sau khoảng 1,5 giờ chờ, deploy lại thì chạy được.
- Một lô 70 cuốc làm máy chủ khởi động lại. Lô 5 cuốc chạy ổn, khoảng 23 giây mỗi lô. Sau khoảng 6 lô liên tiếp, RSS lên khoảng 280 MB, event loop trễ khoảng 9 giây, rồi máy chủ lại khởi động lại. Khi khởi động lại, máy chủ khôi phục đúng revision cuối trên Supabase nên không mất dữ liệu.

## Kết quả test (local)
- `fixes20261125` 15/15 (thêm ca sửa hàng loạt).
- `snapshotCodec` PASS (test mới).
- `test:collections` 15/15; `test:security` 25/25; `test:auth` 17 + 13; `codexVerification33Cases` 32/32; `runtimeDiagnostics` PASS.
- `snapshotCodec.test.mjs` đã được thêm vào `npm test` (chạy ngay sau `math.test.js`), và có thể chạy riêng bằng `npm run test:snapshot` (commit `44858db`).

- `7dfe116` (đã deploy và kiểm tra): mỗi lần ghi chỉ giữ một bản JSON của snapshot. Bản dùng để rollback lưu dưới dạng chuỗi và được giải phóng sau khi ghi Supabase thành công. Mỗi lần ghi in log `Snapshot rN: JSON … KB -> gửi … KB`. Đặt `MALLOC_ARENA_MAX=2` trong Dockerfile. Đo trên online: snapshot JSON 10.494 KB, gửi đi 1.308 KB. Thử 6 lần ghi không đổi dữ liệu (lô chỉ gồm một cuốc đã TƯƠI nên bị bỏ qua), mỗi lần 5–12 giây, RSS khoảng 216–224 MB, không khởi động lại. Event loop vẫn trễ tới khoảng 5 giây trong lúc ghi, vì mất khoảng 2 giây để chuẩn bị snapshot.

- `9039e32` (đã deploy; health 200; chưa gọi API công nợ online vì phiên đăng nhập trong trình duyệt đã hết hạn, và không thử thu gộp trên production): sửa `batchPayTrips` (`POST /api/v1/trips/batch-pay`, màn "Thanh toán bảng kê").
  - Trước đây hàm này đặt `eir_paid_status` (trạng thái **tiền phơi**) thành `DA_TT`. Cước khách vẫn để chưa thu, nên màn công nợ vẫn báo nợ, còn tiền phơi lại bị đánh dấu sai là đã trả.
  - Nay mỗi cuốc đi qua `saveEntity`: `customer_payment_status = DA_TT`, `received_amount` = cước gốc. Vẫn kiểm khóa sổ, phiên bản và ghi lịch sử (hoàn tác được). Không đụng `eir_paid_status`.
  - Từ chối cuốc đã `DA_TT`/`TUOI`/`DOI_TRU`, hoặc cuốc có khoản đối trừ (cần sửa từng cuốc). `total_amount` = phần cước gốc còn thiếu.
  - `getUnpaidTripsByCustomer` lọc theo `customer_payment_status`. Bản cũ lọc theo `eir_paid_status`, nên liệt kê cả cuốc đã thu là chưa thu.
  - Test: `baseFareDebts.integration` 4/4 (thêm 1 ca). `verifyTask45` 25/25: sửa assertion cũ (từng kiểm tra đúng cái lỗi `eir_paid_status === DA_TT`); script tự tạo 3 cuốc thử năm 2099 rồi xóa đi. `test:fixes` 15/15, `test:security` 25/25, `test:auth`, `test:collections` 16/16, `codexVerification33Cases` 32/32, `snapshotCodec` PASS.
  - `npm test` vẫn thoát lỗi ở `verifyTasks72_73_74`, vì file `ecosystem.config.cjs` chưa có trong repo. Lỗi này có từ trước, không liên quan.
  - Dữ liệu cũ, đã kiểm tra online ngày 26/11/2026 (chỉ đọc): **không có cuốc nào bị ảnh hưởng.**
    - `audit_logs` lọc `action=BATCH_PAYMENT` ra 0 bản ghi. Mỗi lần thu gộp đều ghi audit trong cùng giao dịch, nên chức năng này chưa từng được dùng trên online.
    - `unpaid-summary` mới (loại cuốc `status = PAID`) ra 234 cuốc, còn phải thu 1.254.790.000. Con số này khớp đúng với `/manage/trips` (232 `CHUA_TT` + 2 `X`), nên không có cuốc nào bị đặt `PAID` mà cước khách vẫn chưa thu.

- `3139bff`: `npm test` nay đạt trọn trên bản clone mới (exit 0; `verifyTasks72_73_74` 49/49).
  - Thêm vào repo: `ecosystem.config.cjs`, các script Windows service (`install_service_*.bat`, `start_/stop_production.bat`, `status_service.bat`, `uninstall_service_nssm.bat`, `schedule_daily_backup.bat`) và `cloudflare/` (chỉ có chữ giữ chỗ cho token, không có khóa thật). Không thêm `cloudflared.exe` hay `CODEX_LINK_REALTIME.md`.
  - Test tự tạo tạm tài khoản DIRECTOR/ACCOUNTANT với hash ngẫu nhiên (không đăng nhập bằng mật khẩu được) khi DB thử chưa có, rồi xóa sau khi chạy.
  - `.gitattributes`: `*.bat` dùng CRLF. `.gitignore`: thêm `server/test_backups/`.

- `15a6f50` (đã deploy, kiểm tra online chỉ đọc): bỏ khoảng trắng thừa trong tên sheet nguồn. Ngoài `T11-2026 ` (43 cuốc), online còn `T3-2026 ` (102 cuốc) và `T7-2026 ` (126 cuốc).
  - Không có số liệu nào bị sai, vì mọi nơi đọc `source_sheet` đều đã `trim()` trước khi dùng.
  - Khi nhập Excel: lưu tên sheet đã trim vào `trips.source_sheet` và `import_batches.sheet_name`. Tên gốc vẫn được dùng để tìm sheet trong file.
  - `normalizeSourceSheetNames()` chạy ở cuối mỗi lần `initDatabase`. `restoreState` gọi lại `initDatabase` sau khi nạp snapshot Supabase, nên dữ liệu online được trim mỗi lần khởi động. Áp cho `trips`, `import_batches` và lớp phủ `director_records`. Giữ nguyên `raw_data` và `director_history`.
  - Snapshot trên Supabase vẫn còn khoảng trắng cho tới lần ghi kế tiếp. Điều này vô hại, vì mỗi lần khởi động đều trim lại.
  - Online sau deploy: 1.065 cuốc, không còn sheet nào thừa khoảng trắng. Trạng thái thu và tổng còn phải thu 1.254.790.000 không đổi.
  - Test: `snapshotCodec` thêm ca khôi phục snapshot "bẩn". `npm test` exit 0; `test:fixes` 15/15; `test:security` 25/25; `test:auth`; `test:collections` 16/16; `codexVerification33Cases` 32/32; `excelImportDates` 11/11.

- Rà cont trống bị gán 40DC trên online (26/11/2026, chỉ đọc, chưa sửa):
  - Đọc `references/KẾ HOẠCH 2026(M).xlsx` bằng `ExcelImportService.parseAndPreview` (DB tạm), được 1.064 dòng. Có **777 dòng để trống loại cont** (T2 35, T3 19, T4 80, T5 65, T6 103, T7 118, T8 94, T9 72, T10 155, T11 36). Không có dòng nào ghi rõ 40DC.
  - Đối chiếu theo `source_sheet` + `source_row`: cả 777 dòng trên online đều là `container_size = 40DC` (kéo theo `container_type_raw` và `container_code` cũng là 40DC). Ngược lại, mọi cuốc 40DC trên online đều là dòng để trống trong nguồn. Khớp 777/777, không lệch dòng nào.
  - Trong 777 cuốc: 494 xe nhà, 283 xe ngoài; 763 cuốc có số container.
  - Ảnh hưởng tiền: không có. Loại cont không vào cước, VAT, khoản trừ 17%, chi phí, công nợ hay lương. `financialMath` chỉ đếm cont `20` để nhận ra cặp 20.
  - Còn sót trong code: `trip.service.js` ~514 và ~556 vẫn lấy `'40DC'` làm giá trị dự phòng cho `container_type_raw` trong dữ liệu trả về.

- `1650972` (đã deploy): sửa 777 cuốc trên về loại cont trống, theo yêu cầu chủ dự án ("Sửa, ghi lịch sử").
  - Endpoint mới `POST /api/v1/manage/trips/batch-clear-container-type` (chỉ DIRECTOR, tối đa 50 cuốc/lần) — hàm `clearContainerTypeBatch` trong `directorData.service.js`.
    - Chỉ nhận cuốc đang là 40DC, kiểm tra phiên bản (`_version`) và khóa sổ.
    - Đặt trống ở 3 nơi: cột `trips.container_type_raw`, bảng `containers` (`container_size`, `container_type` khi là 40DC hoặc 40/DC), lớp phủ `director_records` (nếu có).
    - Giữ nguyên `raw_data`, tiền, trạng thái thu, số container.
    - Ghi `director_history` bản rút gọn (chỉ trường loại cont, có giá trị cũ ở cả 3 nơi, đánh dấu `bulk_fix = CONTAINER_TYPE_BLANK_20261126`), dưới 2 KB/cuốc để snapshot không phình. Nút hoàn tác từ chối các dòng này.
  - Bỏ giá trị dự phòng `'40'`/`'40DC'` ở `overlayBusiness` (`container_code`) và `trip.service.js` (dữ liệu trả về, nhân bản chuyến). Form nhập tay vẫn mặc định 40 như cũ.
  - Test mới `src/tests/containerBlankFix.test.mjs` 7/7, đã gộp vào `npm run test:fixes`. Chạy lại: `npm test` exit 0 (49/49), `test:fixes` 15/15 + 7/7, `test:security`, `test:auth`, `test:collections`, `codexVerification33Cases`, `excelImportDates`, `baseFareDebts` đều exit 0.
  - Chạy online từ phiên giám đốc trong trình duyệt: đối chiếu lại ngay trước khi ghi vẫn khớp 777/777; lô đầu 5 cuốc (7,7 giây), rồi lô 10 cuốc, nghỉ 2 giây giữa các lô. Lý do ghi lịch sử: "Excel nguồn (KẾ HOẠCH 2026(M).xlsx) để trống loại cont; bản nhập trước 25/11/2026 tự gán 40DC".
  - Kết quả online: 78 lô, 777/777 đạt, 0 lỗi, mỗi lô 4–10 giây, máy chủ không khởi động lại. Kiểm tra lại chỉ đọc sau khi chạy: 1.065 cuốc, không còn cuốc nào 40DC; 777 cuốc đã sửa đều trống ở `container_type_raw`/`container_size`/`container_code`. Tổng cước gốc 5.676.255.000, đã thu 4.421.465.000, còn phải thu 1.254.790.000, trạng thái thu (DA_TT 598, TUOI 233, CHUA_TT 232, X 2) đều không đổi. Mỗi dòng lịch sử khoảng 370 byte. Sau khi Render deploy lại (`3da60f3`, chỉ đổi tài liệu) và khôi phục từ Supabase: vẫn 0 cuốc 40DC, 777 cuốc trống, còn phải thu 1.254.790.000.
  - Các loại cont khác còn trên online (giữ nguyên, chưa chuẩn hóa): 40HC 145, 40RF 49, `20'` 18, 40 17, `KẸP` 17, 40FR 14, 20DC 11, 20 8, `40'` 2, `15C35983` 2, `15H00267` 2, `X` 2, 45 1.

- `df4b8ee` (27/11/2026, đã push, CHƯA deploy): chuẩn hóa `20'` → `20`, `40'` → `40`.
  - Đối chiếu Excel nguồn: `20'` 18 cuốc (T8 53, 63, 66, 67, 95, 96, 97; T9 24, 48, 72, 85; T10 27, 85, 86, 114; T11 20, 30, 43), `40'` 2 cuốc (T10 68, T11 42). Các giá trị này đúng như trong Excel, chỉ khác cách ghi feet.
  - Chủ dự án chốt: giữ nguyên chữ `KẸP` (17 cuốc), vì nó không ảnh hưởng số liệu. `X` (T2 53, T6 102) và biển số ở cột loại cont (`15H00267` T1 71–72, `15C35983` T10 152–153) cũng giữ nguyên, đúng `CHUAN_NGHIEP_VU_EXCEL.md` mục 6.
  - Không ảnh hưởng tiền: `isTwin20` chỉ xét cuốc có từ 2 cont, mà các dòng này đều có 1 cont.
  - `normalizeContainerType` (server và client) hiểu `20'`/`40'`/`45'` là 20/40/45, nên lần nhập Excel sau sẽ lưu 20/40.
  - Endpoint `batch-clear-container-type` nhận thêm `from`, chỉ theo danh sách cho phép: `40DC` → trống, `20'` → 20, `40'` → 40 (containers thành 20/DC, 40/DC). Loại khác bị từ chối. Lịch sử đánh dấu `CONTAINER_TYPE_NOTATION_20261127`, nút hoàn tác từ chối.
  - Test: `containerBlankFix` 10/10. `npm test` 49/49, `test:fixes` 15/15, `codexVerification33Cases` 32/32, các bộ còn lại exit 0; `client` build đạt.
  - **Render đã TẠM NGỪNG dịch vụ** lúc 21:26 ngày 26/11/2026 ("Suspended by Monthly Quota Exceeded", hết hạn mức gói Free). Online đang trả 503, nên bản `df4b8ee` chưa chạy và 20 cuốc `20'`/`40'` trên online chưa được sửa. Dữ liệu trong Supabase vẫn còn: lần sửa 777 cuốc đã lưu và được kiểm tra lại sau lần deploy `3da60f3`.
  - Khi dịch vụ chạy lại: dịch vụ sẽ tự deploy `df4b8ee`; kiểm tra endpoint với `from: "KẸP"` (phải bị từ chối); rồi gọi `from: "20'"` và `from: "40'"` theo lô 10 cuốc, danh sách lấy theo `source_sheet|source_row` ở trên; cuối cùng kiểm tra lại tổng tiền.
  - Ghi chú: `git fetch` trên máy làm `origin/main` hiển thị nhầm `e6fa07b` (nhánh `claude/merge-dot1-8`). `git ls-remote` xác nhận `main` = `df4b8ee`.

- 27/11/2026: chạy tạm trên máy chủ dự án + Cloudflare Quick Tunnel (vì Render tạm ngừng).
  - Nguyên nhân Render ngừng: băng thông 7,43 GB / 5 GB gói Free, trong đó 6,37 GB là lưu lượng do dịch vụ gửi đi (chủ yếu là các lần gửi snapshot khoảng 1,4 MB lên Supabase sau mỗi lần ghi). Số giờ chạy 437/750 và phút build 45/500 vẫn còn.
  - Chạy từ bản clone `C:/Users/mrdoa/repo_wed_hoachtoan` (`df4b8ee`). Tạo `server/.env` (đã gitignore) gồm: `NODE_ENV=production`, `PORT=5055`, `ONLINE_EDITING=true`, `RENDER_READ_ONLY=true`, `DB_PATH=./data/online_local/hoachtoan.db`, `GROUP_ALLOCATIONS_PATH=./data/online_local/group_allocations.json`, `EXCEL_PATH`, `MALLOC_ARENA_MAX=2`, `JWT_EXPIRES_IN=12h`. Thêm `JWT_SECRET` mới tạo, còn `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ENCRYPTION_KEY` chép từ trang Environment của Render. Không ghi giá trị vào tài liệu.
  - Lệnh chạy: `cd server; node src/index.js` (tab terminal "web local 5055"); `cloudflare/cloudflared.exe tunnel --no-autoupdate --url http://localhost:5055` (tab "cloudflare tunnel"). Lúc khởi động, dữ liệu được khôi phục từ Supabase bản r411. Lịch sao lưu offsite chạy lúc 23:59.
  - Link tạm: `https://plus-marilyn-telephone-wildlife.trycloudflare.com`. Ngày 28/11/2026 máy tắt nên web và Tunnel dừng. Đã chạy lại: khôi phục từ Supabase r414, link mới là `https://vegetables-numeric-cdna-enjoyed.trycloudflare.com`. Link đổi mỗi lần chạy lại Tunnel, và chỉ hoạt động khi máy bật.
  - **Không để 2 nơi ghi cùng lúc**: trước khi Render chạy lại (đầu tháng sau, khi hạn mức được đặt lại), phải tắt bản trên máy; hoặc tạm ngừng Render nếu muốn tiếp tục chạy trên máy. Nếu cả hai cùng ghi lên `hoachtoan_state`, chúng sẽ ghi đè lẫn nhau.
  - Kiểm tra trước khi sửa: 1.065 cuốc, cước gốc 5.676.255.000, đã thu 4.421.465.000, trạng thái DA_TT 598 / TUOI 233 / CHUA_TT 232 / X 2. Danh sách 20 cuốc `20'`/`40'` khớp đúng theo `source_sheet|source_row`.
  - Sửa 20 cuốc (bản `df4b8ee` chạy trên máy): gọi thử `from: "KẸP"` thì bị từ chối 400 ("Chưa có quy tắc chuẩn hóa..."). Sau đó `from: "20'"` 2 lô (10 + 8 = 18 đạt) và `from: "40'"` 1 lô (2 đạt), 0 lỗi. Lý do ghi lịch sử: "Chuẩn hóa cách ghi feet theo Excel nguồn (20' → 20, 40' → 40)".
  - Kiểm tra lại: không còn `20'`, `40'`, `40DC`; 18 cuốc là 20/20, 2 cuốc là 40/40 (`container_type_raw`/`container_code`); `KẸP` 17 và `X` 2 giữ nguyên; tiền, trạng thái thu và chênh lệch sau trừ 17% của cả 1.065 cuốc không đổi. Đã lưu lên Supabase các bản r412–r414.
  - Về lâu dài, để không hết băng thông: ghi snapshot tăng dần (chỉ gửi phần thay đổi), hoặc dùng Postgres làm DB chính, hoặc nâng gói Render.

- `d4750db` (28/11/2026, đã push; đang chạy ở bản trên máy, Render vẫn tạm ngừng): giảm băng thông.
  - Đo trên dữ liệu thật: snapshot JSON 11,2 MB, gzip 1.072 KB, gửi đi khoảng 1,43 MB mỗi lần ghi. Nặng nhất là `trips` 289 KB, `audit_logs` 263 KB, `director_history` 149 KB, `write_requests` 112 KB (đã nén). Trước 26/11 chưa nén nên mỗi lần ghi gửi khoảng 14 MB; đó là nguồn chính của 6,37 GB.
  - `durableState.service.js` ghi tăng dần:
    - Mỗi lần ghi so sánh băm từng dòng với lần lưu trước, rồi chỉ POST phần thay đổi thành dòng `delta:<revision>` trong cùng bảng `hoachtoan_state`. Không cần đổi schema Supabase.
    - Không có thay đổi thì không gửi.
    - Khôi phục = `main` + các delta > revision gốc. Sửa dòng có sẵn bằng UPDATE để giữ thứ tự dòng. Chuỗi delta đứt thì giữ chỉ đọc.
    - Gộp khi đủ 200 delta hoặc 3 MB: PATCH `main` bản đầy đủ ở revision hiện tại (có điều kiện theo revision gốc), rồi xóa các delta ≤ revision đó.
    - Hai nơi cùng ghi: POST trùng id báo 409 dẫn tới xung đột và chuyển chỉ đọc. Sau mỗi delta còn kiểm tra `main.revision` để phát hiện phiên cũ.
  - Lệnh `npm run durable:compact` (`src/scripts/compactDurableState.js`) gộp ngay mọi delta vào `main`. **Bắt buộc chạy trước khi bật lại Render** (sau khi đã tắt bản trên máy), vì bản Render có thể khởi động bằng code cũ chỉ đọc `main`. Không rollback về trước `d4750db` khi còn delta.
  - `index.js` thêm `compression` (1.8.1, gzip, ngưỡng 1 KB, bỏ qua SSE). File JS chính 1.078.242 B còn 253.619 B qua Tunnel. Đã thử SSE với cấu hình này: không nén, sự kiện tới ngay.
  - Test: `durableDelta.test.mjs` 11/11 (Supabase giả lập: sửa, thêm, xóa dòng, khóa kép, phân bổ nhóm, khôi phục, xung đột, mất mạng, gộp, chuỗi đứt, gộp thủ công). `npm test` exit 0 (49/49), `test:fixes` 15/15 + 10/10, `test:security`, `test:auth` (17 + 13), `test:collections` 16/16, `codexVerification33Cases` 32/32, `excelImportDates` đều đạt. T29 sửa phần giả lập để lỗi xảy ra ở POST delta (trước là PATCH main), giữ nguyên các kiểm tra.
  - Lưu ý khi chạy test trên bản clone: `server/.env` (của bản chạy trên máy) làm test nạp cấu hình Supabase thật và trả 503. Phải tạm đổi tên `.env` khi chạy test. Đã kiểm tra: `main` trên Supabase vẫn ở r414, test không ghi lên đó.
  - Đã khởi động lại bản trên máy bằng `d4750db`: khôi phục r414 + 0 delta. Truy vấn lọc delta (`id=like.delta:*`) trên Supabase thật trả 200.
  - Kiểm tra trên dữ liệu thật (28/11/2026, chủ dự án yêu cầu "test cho tôi"):
    - Từ phiên giám đốc, lưu lại 1 cuốc T11 với đúng giá trị cũ (`notes_r` vẫn trống). Lý do ghi: "Kiểm thử cách lưu mới (delta), không đổi giá trị". Trả 200 sau 3,1 giây.
    - Log: `Delta r415: 4 thay đổi, JSON 22 KB -> gửi 4 KB`. Trên Supabase: `main` r414 1.429,6 KB giữ nguyên, thêm `delta:415` 4,5 KB.
    - Khởi động lại máy chủ: `revision: 415; gốc r414 + 1 delta`. Còn 1.065 cuốc, cước gốc 5.676.255.000, đã thu 4.421.465.000, còn phải thu 1.254.790.000, trạng thái thu không đổi. So từng cuốc (tiền, trạng thái, loại cont, ngày, khách, số cont): 0 khác biệt.
    - Nén phản hồi: `/api/v1/manage/trips` 3.212 KB còn 239 KB qua Tunnel.

- 28/11/2026: sửa lỗi bấm "Chuyến xe" ra trang trắng.
  - Console báo `ReferenceError: useRef is not defined`. Nguyên nhân: `client/src/components/TripsListView.jsx` dùng `useRef` (dòng 163, `requestSeqRef`) từ commit `1ff068c` (08/11/2026) nhưng không import. Lỗi có sẵn trên cả bản Render, không do các thay đổi gần đây.
  - Sửa: thêm `useRef` vào dòng import React. Quét toàn bộ `client/src`: không còn file nào dùng hook mà thiếu import. `npm run build` đạt.
  - Kiểm tra trên bản chạy máy (qua Tunnel): mở được Chuyến xe, đủ 1.065 cuốc, mở chi tiết chuyến được, console không còn lỗi.
  - Thư mục cũ `C:/WED_HOACHTOAN/client/src/components/TripsListView.jsx` cũng thiếu `useRef` nhưng chưa sửa, để không đụng vào thay đổi chưa commit của chủ dự án.

- 28/11/2026: kiểm tra toàn web bằng tài khoản giám đốc, trên bản chạy máy qua Tunnel (chỉ xem, không ghi dữ liệu).
  - Cách làm: tắt `confirm`/`print`/`open` trong trang; chỉ bấm các nút xem; bỏ qua mọi nút có chữ lưu, xóa, nhập, thanh toán, hoàn tác, khóa, in, xuất...
  - Khổ máy tính (1366px): 7 tab chính đều mở được. Đã bấm 111 nút con: Tổng quan 40, Báo cáo tài chính 21, Chuyến xe 17, Công nợ 23, Đội xe & Lương 4, Cẩm nang 6. Ở "Dữ liệu & chỉnh sửa" đã đổi qua đủ 14 danh mục và mở "Lịch sử thay đổi". Không có lỗi JS. 165 lần gọi API tới 34 đường dẫn, không có mã lỗi ≥ 400. Mở chi tiết chuyến được.
  - Khổ điện thoại (375px): 7 tab không lỗi JS. Chuyến xe tràn ngang 8px (ô "Khoảng ngày"), Công nợ tràn 15px (3 tab A/B/C nằm ngang). Đã sửa: ô ngày được xuống dòng, 3 tab xếp dọc trên điện thoại. Kiểm tra lại cả 7 tab: không còn tràn.
  - Supabase sau khi kiểm tra vẫn là `main` r414 + `delta:415`, không có lần ghi nào.
  - Chưa kiểm tra: các vai trò khác (kế toán, thư ký, quản lý khu vực), vì cần mật khẩu của các tài khoản đó; các thao tác ghi (nhập Excel, thanh toán, sửa, xóa), vì đây là dữ liệu thật.

- `8898af3` (28/11/2026, đã push; bản trên máy đã chạy): sửa lỗi ghi dữ liệu, tìm được khi test trên bản sao.
  - Bản thử: sao chép DB bằng `VACUUM INTO` vào scratchpad, chạy cổng 5066 với `DOTENV_CONFIG_PATH` riêng, không có biến Supabase (không thể ghi lên dữ liệu thật). Tài khoản thử giám đốc, kế toán, thư ký có mật khẩu ngẫu nhiên, chỉ tồn tại trong bản sao. Đã tắt bản thử sau khi xong.
  - Kịch bản API 22/22 đạt:
    - tạo cuốc (VAT, trừ 17%, công nợ);
    - sửa cước; phiên bản cũ bị 409; thu vượt cước gốc bị chặn;
    - TƯƠI rồi hoàn tác; chi phí qua `/expenses` và `/manage/expenses`;
    - thanh toán bảng kê; đổi trạng thái hàng loạt;
    - tiền phơi (tạo, hoàn, hoàn vượt bị chặn, hủy hoàn); trạng thái EIR; giá dầu;
    - khóa sổ chặn sửa cuốc, chi phí, giá dầu, tạo cuốc; kế toán không mở khóa được;
    - nhân bản rồi xóa; không xóa được cuốc đã thu hoặc có phơi;
    - phân quyền thư ký/kế toán; thêm khách hàng, nhà xe; tạo backup.
  - Excel: hoàn tác đợt T1-26 (1.066 → 989 cuốc) rồi nhập lại từ `KẾ HOẠCH 2026(M).xlsx` được 77 cuốc, cước gốc 338.200.000 (khớp số chuẩn tháng 1). Nhập lần 2 báo `already_imported`, không tạo trùng. Hoàn tác đợt T11 bị chặn vì đã có cuốc sửa sau nhập (đúng quy tắc).
  - Giao diện (bản thử):
    - Form "Tạo chuyến": 2.500.000 → VAT 200.000, trừ 17% 459.000, sau trừ 2.241.000, chênh lệch 1.941.000 (đã trừ phí nâng 200.000 và tiền đường 100.000). Phơi 300.000 theo dõi riêng. Máy chủ lưu khớp.
    - "Nhập chi phí" 150.000: chênh lệch giảm ngay.
  - Lỗi đã sửa:
    1. `expense.service.js` không xóa cache tháng. Chi phí nhập ở màn Chuyến xe đã lưu nhưng bảng giám đốc và báo cáo vẫn hiện số cũ, tới lần sửa khác mới thấy.
    2. `undoChange` (sửa thường) ghi nguyên dòng đã tính (107 trường: chênh lệch, `additional_expenses`, phơi...) vào lớp phủ, làm cuốc "đóng băng" (chi phí/phơi nhập sau không được tính). Nay chỉ ghi trường nhập tay qua `validate`. Online chưa có lần hoàn tác nào, nên không có cuốc nào bị (đã kiểm: 0/233 lớp phủ).
    3. `savePaymentStatusBatch`/`clearContainerTypeBatch` tính cuốc "bỏ qua" vào `failed`. Lớp chống trùng thấy `failed > 0` liền hoàn tác cả lô, nhưng phản hồi vẫn báo `ok: N`. Nay bỏ qua tính riêng vào `skipped`. Lớp chống trùng khi hoàn tác cả lô trả 409, `success: false`, `rolled_back: true`, `ok: 0`. Các lần chạy online trước (233 TƯƠI, 777 cont, 20 cont) đều 0 lỗi/0 bỏ qua nên không bị ảnh hưởng.
    4. `PUT /trips/:id/eir-status` nhận cả giá trị rác. Nay chỉ nhận CHUA_TRA/DA_TRA, CHUA_TT/DA_TT, sai thì trả 400 (trước trả 500).
    5. Excel: chọn sheet bằng tên đã trim (`T11-2026`) không tìm được sheet `T11-2026 `; commit thiếu `preview_id` báo lỗi SQLite khó hiểu.
  - Test `writeFlows20261128.test.mjs` 7/7, gộp vào `test:fixes`. Sửa `fixes20261125` dòng 237: `failed` 2 → 1, thêm `skipped` 1 (quy ước mới). Chạy lại: `npm test` 49/49 + durable 11/11; `test:fixes` 15/15 + 10/10 + 7/7; `test:security`, `test:auth` 17 + 13, `test:collections` 16/16, `codexVerification33Cases` 32/32, `excelImportDates` đều đạt (tạm đổi tên `server/.env` khi chạy).
  - Phát hiện, CHƯA sửa (chờ chủ dự án):
    - ĐÃ SỬA 28/11/2026 (chủ dự án đồng ý "Có, sửa về 2026"): 16 dòng sheet T7-2026 (dòng 78–92, 94) trong Excel gõ năm 2027.
      - Sửa trên bản chạy máy qua `PUT /manage/trips/:id` (saveEntity: kiểm phiên bản, khóa sổ, ghi lịch sử), từng cuốc một. Lý do ghi: "Excel nguồn T7-2026 dòng N gõ nhầm năm 2027; sửa thành 2026...". Sửa thử dòng 79 trước, kiểm tra xong mới sửa 15 dòng còn lại; 16/16 trả 200.
      - Kết quả: 0 cuốc năm 2027; tháng 7/2026 lọc theo ngày đủ 126 cuốc (khớp sheet T7). Tổng 1.065 cuốc, cước gốc 5.676.255.000, đã thu 4.421.465.000, còn phải thu 1.254.790.000, trạng thái thu không đổi. Ngoài ngày chạy, 0 cuốc đổi trường nào khác. Có 16 dòng lịch sử. Supabase: thêm `delta:416`–`delta:431`, mỗi dòng 4–5 KB.
      - Giữ nguyên: `raw_data` (vẫn ghi ngày gốc 2027 của file) và mã cuốc `C2027...` (mã định danh, không đổi để không lệch tham chiếu). File Excel gốc vẫn ghi 2027; nếu nhập lại sheet T7 thì cần sửa file trước.
    - Form "Nhập chi phí" chỉ liệt kê 50 cuốc mới nhất theo ngày (16 cuốc "2027" đứng đầu).
    - Chi phí loại "Vé BOT" nhập qua form này được tính vào "phát sinh" chứ không vào cột tiền đường (chênh lệch vẫn đúng, chỉ khác dòng hiển thị).

## Việc còn mở
- 01/12/2026 18:30 KST: CHUYỂN VỀ RENDER.
  - Render tự mở lại, chạy bản cũ `3da60f3` song song với bản trên máy (2 nơi cùng đọc Supabase). Kiểm tra: `main` vẫn r414, Render chưa ghi gì.
  - Các bước đã làm:
    1. tắt bản trên máy;
    2. `npm run durable:compact`: main = r431, 0 delta (bản cũ trên Render từ đó không thể ghi đè vì revision 414 không khớp);
    3. Render Manual Deploy "Deploy latest commit" = `389ca02`;
    4. live lúc 18:34; log Render: "Khôi phục thành công … (revision: 431; gốc r431 + 0 delta)", lịch daily bật;
    5. tắt Tunnel và `giu_may_thuc.ps1`.
  - Supabase: main r431, daily:2026-11-28, daily:2026-12-01.
  - Đã đối chiếu trên Render (phiên giám đốc, chỉ đọc):
    - 1.065 cuốc; cước gốc 5.676.255.000; đã thu 4.421.465.000; còn phải thu 1.254.790.000;
    - trạng thái DA_TT 598, TUOI 233, CHUA_TT 232, X 2;
    - 0 cuốc năm 2027; tháng 7/2026 có 126 cuốc;
    - tháng 1: 77 cuốc, 338.200.000 / 27.056.000 / 365.256.000 / 62.093.520 / 303.162.480 (khớp chuẩn);
    - đồng hồ băng thông: normal, 1 MB; bản sao lưu theo ngày: 01/12 và 28/11.
  - Commit CLAUDE.md (docs) chưa push. Push main sẽ làm Render tự deploy lại, nên để chủ dự án quyết.
- 01/12/2026 ~09:30 KST (đăng nhập dashboard Render, chỉ xem): Billing đã sang kỳ tháng 12, bandwidth 0 MB / 5 GB, giờ chạy 0/750, chưa có thẻ ($0). Nhưng dịch vụ vẫn "Workspace suspended. You've used the 5 GB of free bandwidth… Add a card or upgrade". Không có nút Resume; chỉ có "Remove usage limits" (cần thẻ, có thể phát sinh phí) và "Upgrade workspace". Kỳ mới mới bắt đầu 00:00 UTC (09:00 KST), có thể Render mở lại sau vài giờ; chưa có tài liệu chính thức xác nhận. Chưa bấm gì. Bản trên máy vẫn là nơi ghi duy nhất.
- 01/12/2026 09:22 KST (00:22 UTC): Render vẫn "Service Suspended" (503). Web trên máy và Tunnel đã tắt (app khởi động lại); tiến trình `giu_may_thuc.ps1` đã dừng (exit 4) từ 29/11. Đã chạy lại web (khôi phục r431) và Tunnel; link mới `https://girlfriend-organize-breeds-posts.trycloudflare.com`. Dashboard Render cần chủ dự án đăng nhập lại để xem có phải bấm Resume không.
- 29/11/2026 12:41: thêm `C:/WED_HOACHTOAN/giu_may_thuc.ps1` (SetThreadExecutionState ES_CONTINUOUS|ES_SYSTEM_REQUIRED, lặp 60 giây), chạy nền để máy không ngủ khi để không qua đêm; không đổi cài đặt Windows. Máy là laptop: gập màn hình hoặc bấm Sleep vẫn ngủ. Hết dùng thì tắt tiến trình hoặc xóa file.
- 29/11/2026 12:24 (giờ máy): app Claude khởi động lại nên tab web và Tunnel tắt; Render vẫn 503. Đã chạy lại (tab "web local 5055", "cloudflare tunnel"). Link mới `https://presented-interior-passenger-madonna.trycloudflare.com`. Đã bật giữ máy thức qua app (chỉ chống ngủ khi để không; gập máy hoặc chọn Sleep vẫn ngủ).
- 29/11/2026, kiểm tra và gộp phiếu "lịch sử, test, sao lưu" của Codex (`bf6d306`, `1956920`, `389ca02`; main = `389ca02`, bản trên máy đang chạy).
  - Việc 6: chụp bù sao lưu kiểm tra mỗi 30 phút (log: "kiểm tra bù sau 2 phút và mỗi 30 phút").
  - Việc 5: test quản lý khu vực/ảnh EIR. Codex tìm và sửa một lỗi phân quyền thật: quản lý khu A chuyển được chi phí cũ (trip_id NULL) sang cuốc khu B. Nay chặn; ảnh `/uploads/eir` kiểm tra khu; tải ảnh kiểm cuốc/khóa sổ trước multer; lỗi trả 4xx. Online chưa có tài khoản AREA_MANAGER nên không ảnh hưởng người dùng hiện tại.
  - Việc 4: lịch sử `changes1` (chỉ trường nhập tay đổi + `after_version`), lịch sử cũ vẫn hoàn tác được. Thay đổi nghiệp vụ: xóa cuốc `source_type=EXCEL` luôn là HỦY (giữ `_raw_*`, khôi phục được), không xóa cứng.
  - Claude chạy đủ test với SheetJS thật (Codex không chạy được): `npm test` 49/49 + daily 18; `test:fixes` (gồm history compact 10/10, history presentation 7); `test:security` (gồm khu vực/EIR 8 nhóm); `auth` 17 + 13; `collections` 17; 33 ca 32/32; `excelImportDates`.
  - Bản sao dữ liệu thật:
    - sửa cước một cuốc → lịch sử 392 byte, hoàn tác tổng về y nguyên;
    - hủy cuốc Excel C20260227-010 → 1.064 cuốc, khôi phục → 1.065, tổng y nguyên;
    - hoàn tác một dòng lịch sử kiểu cũ (sửa ngày 2027) chạy đúng;
    - màn Lịch sử hiển thị "Cước vào gốc — chưa VAT: 9000000 → 9100000" và cả dòng cũ, không lỗi JS.
- 29/11/2026, kiểm tra và gộp phiếu 1-2-3 của Codex (`f049c3c`, `f07d4df`, `7af2c0a`) cùng `1b6bd5a` (xem trước Excel không hỏng khi thiếu file mẫu tháng 1; Codex không chạy được test với SheetJS thật).
  - Review: phần chi phí dùng chung bảng đổi loại chi phí; "dòng nền" bảo toàn khoản cũ trong cùng transaction; 409 nếu tổng chi tiết lớn hơn số trên cuốc. Dữ liệu thật: 0 cuốc lệch ở 9 thành phần, nên không tạo dòng nền và không chặn nhầm.
  - Test đủ: `npm test` 49/49 + daily 17; `test:fixes` (15 + 10 + 8 + 7 + cảnh báo ngày + làm tròn + chi phí 13); `security`; `auth` 17 + 13; `collections` 17 (gồm số tháng 1); 33 ca 32/32; `excelImportDates`.
  - Bản sao dữ liệu thật:
    - xem trước file Excel thật cảnh báo đúng 16 dòng T7-2026 (78–94);
    - tháng 1 cộng theo dòng ra 27.056.000 / 365.256.000 / 62.093.520 / 303.162.480;
    - BOT 50.000 trên C20260101-002: tiền đường 1.100.000 → 1.150.000, phát sinh không đổi, xóa về như cũ;
    - form tìm được C20260105-001 (ngoài 50 cuốc gần nhất).
  - Nhánh `codex/bandwidth-2026-11-29` (Codex làm trùng phần băng thông, từ bản cũ): KHÔNG gộp; bản trong main (`9aff5e7`) đã chạy thật.
- 29/11/2026: máy chủ dự án ngủ khoảng 33 phút → lịch sao lưu 23:59 bị lỡ (node-cron "missed execution"); Quick Tunnel bị Cloudflare xóa ("Tunnel not found"). Đã chạy lại: web `1b6bd5a` khôi phục r431; link Tunnel mới `https://spirituality-delicious-lit-manual.trycloudflare.com`. Cần tắt chế độ ngủ của máy trong thời gian chạy tạm.
- ĐÃ GIAO CODEX 29/11/2026: `GIAO_VIEC_CODEX_LICHSU_TEST_SAOLUU_2026-11-29.md`, gồm:
  - (6) chụp bù sao lưu định kỳ khi lỡ giờ;
  - (5) test AREA_MANAGER và ảnh EIR;
  - (4) thu gọn `director_history` (lưu trường đổi + `after_version`, vẫn hoàn tác được định dạng cũ).

  Nhánh `codex/lichsu-test-saoluu-2026-11-29`.
- ĐÃ GIAO CODEX 29/11/2026: phiếu `GIAO_VIEC_CODEX_EXCEL_LAMTRON_CHIPHI_2026-11-29.md`:
  1. cảnh báo ngày lệch năm/tháng so với tên sheet khi xem trước Excel;
  2. bỏ làm tròn VAT trên tổng ở client (`DirectorDebtsView.jsx` 357–358, 544);
  3. form Nhập chi phí: tìm mọi cuốc; vé BOT vào `toll_fee`, không ghi đè số cũ.
  Codex làm trên nhánh `codex/excel-lamtron-chiphi-2026-11-29`; Claude kiểm tra rồi mới gộp.
- KIỂM TRA KẾT QUẢ CODEX 29/11/2026:
  - **Sao lưu theo ngày**:
    - Codex đã làm trên nhánh `codex/daily-snapshots-2026-11-28` (commit `02e40f5`), CHƯA merge vào `main`, chưa chạy trên bản thật.
    - Claude review: chỉ dùng dòng `daily:*`, không đụng `main`/`delta:*`; liệt kê không tải payload; chụp sau hàng đợi ghi; xóa bản cũ chỉ theo `daily:*`; script xuất chạy tiến trình riêng, chỉ ghi file mới, kiểm checksum.
    - Claude chạy đủ test trên nhánh (Codex không chạy được vì không tải được `xlsx`): `npm test` 49/49 + delta 11/11 + daily 17/17; `test:fixes` 15+10+7; `test:security`; `test:auth` 17+13; `test:collections` 16/16; `codexVerification33Cases` 32/32 (cần build client); `excelImportDates` đạt.
    - Truy vấn `like.daily:*` (liệt kê/xóa) thử chỉ đọc trên Supabase thật: 200.
    - Ghi chú: cột dung lượng chỉ có cho bản chụp trong phiên hiện tại; bản cũ hiện "—".
  - **Giảm băng thông**: Codex chưa làm. Theo yêu cầu chủ dự án ("phần nào codex chưa làm bạn hoàn thiện nốt và chạy thử"), Claude làm ngày 29/11/2026.
- 29/11/2026, hoàn thiện và chạy thử:
  - Gộp nhánh sao lưu theo ngày vào `main` (fast-forward `02e40f5`, `42b2855`).
  - `9aff5e7` — giảm băng thông:
    - cache API `private, no-cache` + ETag + Vary; các đường nhạy cảm/lỗi/ghi vẫn `no-store`;
    - `/assets` immutable;
    - client gộp gọi trùng 10 giây;
    - đồng hồ băng thông (bảng `bandwidth_usage`, API `/health/bandwidth`, thẻ "Băng thông tháng này" cho giám đốc, dải thông báo, ngưỡng 60/80/95%, chế độ tiết kiệm);
    - test `bandwidth20261129` 7/7;
    - `securityBoundaries` cập nhật theo quy tắc cache mới (kiểm `private, no-cache` + Vary và auth `no-store`).
  - Đo trên bản sao (cổng 5066, không Supabase):
    - vòng 5 tab lần 2 còn 15 KB (trước 1.970 KB);
    - người khác tạo cuốc thì màn Chuyến xe cập nhật (không hiện số cũ);
    - hạn mức giả 0,5 MB: hiện dải "Sắp hết hạn mức", có người ghi thì không tự tải lại mà hiện nút "Tải dữ liệu mới", bấm thì tải.
  - `fff2c3f`: `initDatabase` luôn thêm `import_batches.file_hash`. Thiếu cột này làm `durable:export-day` từ chối snapshot thật (Codex chưa thử được trên dữ liệu thật).
  - Chạy bản thật (máy + Tunnel) bằng code mới:
    - khôi phục r431 (gốc r414 + 17 delta);
    - sau 2 phút tự chụp `daily:2026-11-28` r431 1.461 KB lên Supabase;
    - `durable:export-day -- 2026-11-28` ra `server/data/restore/hoachtoan_2026-11-28.db`: 1.065 cuốc, cước gốc 5.676.255.000, đã thu 4.421.465.000, còn phải thu 1.254.790.000, khớp;
    - qua Tunnel, vòng 5 tab lần 2 còn 13 KB, không lỗi.
  - Toàn bộ test đạt: `npm test` 49/49 + delta 11/11 + daily 17/17; `test:fixes` 15 + 10 + 8 + 7; `test:security`; `test:auth` 17 + 13; `test:collections` 16/16; `codexVerification33Cases` 32/32; `excelImportDates`; client build.
  - File xuất `server/data/restore/hoachtoan_2026-11-28.db` chứa dữ liệu thật (đã gitignore). Chủ dự án tự quyết giữ hay xóa.
- ĐÃ GIAO CODEX 29/11/2026: mục 3 của kế hoạch chống vượt hạn mức (cache API `private, no-cache` + ETag/304, bỏ tải trùng `/business/debts`, `/assets` immutable, đồng hồ băng thông 60/80/95%). Phiếu: `GIAO_VIEC_CODEX_GIAM_BANG_THONG_2026-11-29.md`. Làm sau phiếu sao lưu theo ngày; cần xong trước khi chuyển về Render.
- KẾ HOẠCH 28/11/2026: `KE_HOACH_CHONG_VUOT_HAN_MUC_RENDER_2026-11-28.md`. Không thêm thẻ Render (chỉ có thể bị ngừng, không bị tính tiền); chỉ tiêu 3 GB/tháng. Đo thực tế: một vòng 5 tab khoảng 2 MB vì API trả `no-store`, ETag/304 có sẵn nhưng không dùng được. Cần sửa (cache API, bỏ tải trùng, đồng hồ băng thông) trước khi chuyển về Render; các bước chuyển ở mục 4 của kế hoạch.
- ĐÃ GIAO CODEX 28/11/2026: sao lưu theo ngày (`daily:YYYY-MM-DD` trong `hoachtoan_state`, giữ 30 ngày, script xuất một ngày ra file `.db`). Phiếu: `GIAO_VIEC_CODEX_SAO_LUU_THEO_NGAY_2026-11-28.md` (có trong repo).
- Trong lúc ghi, event loop vẫn trễ vài giây vì phải chụp và nén cả DB (khoảng 10 MB JSON) mỗi lần. Hướng tốt hơn về lâu dài: ghi snapshot theo kiểu tăng dần, hoặc dùng Postgres làm DB chính.
- `director_history` lưu toàn bộ before/after (khoảng 7 KB mỗi lần sửa), làm snapshot phình dần. Nên cân nhắc chuyển lịch sử cũ ra kho lưu riêng.
- ĐÃ SỬA (`9039e32`): `batchPayTrips` ghi `eir_paid_status` thay vì `customer_payment_status`. Đã rà dữ liệu online: chưa từng có lần thu gộp nào, nên không cần sửa dữ liệu.
- ĐÃ SỬA (`15a6f50`): `source_sheet` có khoảng trắng ở cuối, ở cả T3, T7 và T11.
- ĐÃ SỬA (`1650972`): 777 cuốc cont trống bị gán 40DC trên online, có ghi lịch sử.
- ĐÃ SỬA 27/11/2026 (`df4b8ee`): 20 cuốc `20'`/`40'` thành 20/40. Giữ nguyên theo quyết định của chủ dự án: `KẸP`, `X`, biển số ở cột loại cont.
- Render đang tạm ngừng vì hết băng thông; web chạy tạm trên máy + Tunnel. Không để hai nơi cùng ghi lên Supabase.

## Tóm tắt gửi Codex
Ngày 26/11/2026, online đã đổi 233 cuốc CHUA_TT sang TUOI theo quy tắc "cột TƯƠI trống hoặc TƯƠI = đã thanh toán". Còn phải thu 1.254.790.000 tính theo cước gốc. `main` hiện ở `5eae177`: endpoint sửa hàng loạt trạng thái thu, và snapshot Supabase nén gzip (`gz1:`), không rollback về trước commit này. Việc mở: `director_history` làm snapshot phình; event loop trễ vài giây khi ghi. `9039e32`: `batchPayTrips` nay ghi `customer_payment_status = DA_TT` qua `saveEntity` (không đổi `eir_paid_status`); danh sách chưa thu lọc theo `customer_payment_status`. `1650972`: 777 cuốc online cont trống bị gán 40DC đã về trống qua `POST /manage/trips/batch-clear-container-type` (có lịch sử rút gọn); tiền và trạng thái thu không đổi; còn loại cont lạ (`20'`, `40'`, `KẸP`, `X`) chưa chuẩn hóa. 27/11/2026: Render tạm ngừng (hết băng thông, do mỗi lần ghi gửi snapshot khoảng 1,4 MB); web chạy tạm trên máy chủ dự án qua Cloudflare Quick Tunnel, dùng cùng Supabase. Không để Render và bản trên máy ghi cùng lúc. Đã chuẩn hóa 20 cuốc `20'`/`40'` thành 20/40 (`df4b8ee`, Supabase r412–r414); `KẸP`/`X`/biển số giữ nguyên. 28/11/2026 (`d4750db`): snapshot ghi tăng dần (dòng `delta:<revision>`, tự gộp sau 200 lần hoặc 3 MB) và nén gzip phản hồi. Trước khi bật lại Render: tắt bản trên máy, chạy `npm run durable:compact`, rồi bảo đảm Render deploy `d4750db` trở lên. 28/11/2026 (`8898af3`): test thao tác ghi trên bản sao, sửa 5 lỗi (cache chi phí, hoàn tác đóng băng lớp phủ, lô hàng loạt hoàn tác mà báo thành công, EIR nhận giá trị rác, Excel tên sheet/preview_id). Có 16 dòng Excel T7 gõ năm 2027, chưa sửa. 16 cuốc T7 gõ nhầm năm 2027 đã sửa về 2026 (có lịch sử, tiền không đổi); file Excel gốc vẫn ghi 2027. 29/11/2026: gộp sao lưu theo ngày của Codex (đã chạy thật: `daily:2026-11-28`, xuất khớp số liệu), Claude làm phần giảm băng thông (`9aff5e7`, vòng 5 tab còn 13–15 KB) và sửa thiếu cột `file_hash` (`fff2c3f`).
