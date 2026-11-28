# Giao việc cho Codex: thu gọn lịch sử sửa đổi, test quản lý khu vực + ảnh EIR, chụp bù sao lưu khi máy ngủ

Người giao: Claude, theo yêu cầu chủ dự án ngày 29/11/2026 ("Kiểm tra rồi viết phiếu").
Repo: `honganh226/wed_hoachtoan`. **Bắt đầu từ `main` mới nhất (`1b6bd5a` trở về sau), chạy `git pull` trước khi làm.**
Đọc trước: `AGENTS.md`, `CLAUDE.md`, `CHUAN_NGHIEP_VU_EXCEL.md`.

**Quy tắc làm việc (quan trọng, lần trước bị trùng việc):**
- Chỉ làm đúng phiếu này. Phiếu "giảm băng thông" đã được Claude làm xong ở `9aff5e7`; nhánh `codex/bandwidth-2026-11-29` của Codex **không dùng nữa**, đừng tiếp tục hay gộp nhánh đó.
- Làm trên nhánh `codex/lichsu-test-saoluu-2026-11-29`, mỗi việc một commit. Không đẩy thẳng `main`: khi Render chạy lại, `main` tự deploy, nên Claude kiểm tra rồi mới gộp.
- Làm theo thứ tự **6 → 5 → 4**: hai việc đầu nhỏ, việc 4 rủi ro nhất làm sau cùng.

---

## Việc 6. Chụp bù sao lưu theo ngày khi máy ngủ hoặc lỡ giờ

**Vấn đề thật (29/11/2026):** bản chạy trên máy chủ dự án bị máy tính cho ngủ khoảng 33 phút. Lịch 23:59 bị lỡ (node-cron báo `missed execution`). Hiện tại chụp bù chỉ chạy **lúc khởi động**: máy ngủ rồi thức dậy, web vẫn chạy tiếp mà không chụp bù, nên mất bản sao lưu của ngày đó.

**Cần làm** (`server/src/services/dailySnapshot.service.js`, hàm `initDailySnapshotScheduler`):
- Ngoài lần kiểm tra sau 2 phút lúc khởi động, kiểm tra lại **định kỳ** (ví dụ 30 phút một lần; timer `unref`, dừng khi `stop()`). Nếu bản `daily:*` mới nhất cũ hơn 24 giờ thì chụp ngay.
- Chỉ gọi danh sách metadata (đã có `listDailySnapshots`, không tải payload). Không chụp trùng khi lịch 23:59 vừa chạy (`createDailySnapshot` đã chống chạy chồng bằng `dailyInFlight`).
- Giữ nguyên các điều kiện: chỉ chạy khi `ready`, đã cấu hình Supabase, không ở chế độ test.
- Băng thông: mỗi lần kiểm tra chỉ vài trăm byte; mỗi ngày tối đa 1 bản đầy đủ khoảng 1,4 MB như hiện nay.

**Test** (thêm vào `server/src/tests/dailySnapshot.test.mjs`; test đã có sẵn tham số `schedule/delay/now` để giả lập):
- Bản mới nhất cũ 25 giờ, kiểm tra định kỳ → chụp đúng 1 lần.
- Bản mới nhất cũ 2 giờ → không chụp.
- `stop()` hủy cả timer định kỳ.

---

## Việc 5. Test cho phần chưa có kiểm thử

Chỉ **viết test** (và sửa lỗi nếu test tìm ra). Ghi rõ trong bàn giao mọi lỗi tìm được và cách sửa.

**5a. Vai trò quản lý khu vực (`AREA_MANAGER`)** — xem `server/src/middlewares/security.middleware.js` (`protectApi`, đoạn lọc `areaId`) và các route `trips`, `expenses`, `advances`, `business`, `data/trips`. Tạo 2 khu vực, mỗi khu vài cuốc, 1 tài khoản quản lý mỗi khu (tài khoản thử trong DB tạm). Kiểm tra:
- Danh sách cuốc / chi tiết cuốc chỉ thấy khu của mình; xem cuốc khu khác → 403 hoặc 404.
- Thêm / sửa / xóa chi phí, tạm ứng, trạng thái EIR của cuốc khu khác → bị chặn.
- Tài khoản quản lý khu vực chưa gán khu → 403 (đã có quy tắc, cần test).
- Không vào được `/manage` (bảng giám đốc), `/backup`, `/period-lock/unlock`.
- Tìm cuốc trong form "Nhập chi phí" (`/data/trips?search=`) không lộ cuốc khu khác (Codex đã có 1 ca, mở rộng thêm).

**5b. Ảnh EIR** — `POST/DELETE /api/v1/trips/:id/eir-photo`, `PUT /trips/:id/eir-status` (`server/src/routes/trip.routes.js` khoảng dòng 319–410, `server/src/services/eir.service.js`):
- Tải ảnh PNG/JPEG hợp lệ (base64 và file) → lưu được, `eir_status` thành `DA_TRA`, xem lại được ảnh.
- File giả (HTML đổi đuôi `.png`), file quá lớn, cuốc không tồn tại → bị từ chối với lỗi 4xx rõ ràng (không 500).
- Xóa ảnh → `eir_status` về `CHUA_TRA`, file bị xóa khỏi thư mục uploads (dùng thư mục tạm trong test).
- Tháng đã khóa sổ → tải/xóa ảnh và đổi trạng thái đều bị chặn.
- Phản hồi ảnh và đường dẫn tải giữ `Cache-Control: no-store` (quy tắc băng thông ở `applyApiCachePolicy`).

---

## Việc 4. Thu gọn lịch sử sửa đổi (`director_history`)

**Số đo thật (28/11/2026):** 1.047 dòng, khoảng 1.991 KB chưa nén, trung bình khoảng 1,9 KB/dòng. Các dòng sửa thường lưu **cả dòng đã tính** ở before/after (khoảng 7 KB mỗi lần sửa). Bảng nằm trong snapshot Supabase và bản sao lưu theo ngày, nên càng sửa nhiều thì dữ liệu càng phình, tốn RAM trên Render (gói 512 MB).

**Cần làm** (`server/src/services/directorData.service.js`: `saveEntity`, `deleteEntity`, `undoChange`, `history`):
- Lần sửa **mới** chỉ lưu những gì cần để hiển thị và hoàn tác:
  - định danh dòng (`id`, `entity`, mã cuốc, ngày, khách, nguồn Excel nếu có);
  - **các trường thay đổi**, ở dạng `{trường: [cũ, mới]}`, chỉ gồm trường nhập tay (danh sách `fields` của entity), không gồm trường tính sẵn;
  - mã phiên bản của dòng sau khi sửa (`after_version`, cùng hàm `version()` đang dùng), để hoàn tác vẫn kiểm tra được "đã có sửa mới hơn chưa".
- **Hoàn tác** dòng định dạng mới:
  - đặt lại giá trị cũ của các trường đã đổi, **đi qua cùng đường ghi chuẩn** (kiểm khóa sổ, đồng bộ bảng `trips`, ghi lịch sử);
  - so `after_version` với phiên bản hiện tại, khác thì trả 409 như hiện nay;
  - giữ nguyên bản sửa 28/11/2026: không ghi cả dòng đã tính vào lớp phủ (xem test `writeFlows20261128`).
- **Dòng lịch sử cũ** (định dạng đầy đủ) vẫn hiển thị và hoàn tác được như trước. **Không migration, không viết lại dòng cũ.**
- Xóa/hủy cuốc: giữ đủ dữ liệu để khôi phục như hiện nay (`_raw_trip`, `_raw_containers`, `_raw_expenses`, `_raw_overlay`). Có thể bỏ các trường tính sẵn trong `before`, nhưng khôi phục phải ra đúng như trước khi xóa.
- Các dòng sửa hàng loạt đã rút gọn (`bulk_fix` loại cont, đổi trạng thái thu hàng loạt) giữ nguyên.
- Màn "Lịch sử thay đổi" (giao diện) phải hiển thị được cả hai định dạng: trường nào đổi, từ giá trị nào sang giá trị nào.

**Test bắt buộc:**
- Sửa 1 trường (ví dụ cước gốc) → dòng lịch sử mới **dưới 1 KB**, chỉ chứa trường đó; hoàn tác → giá trị cũ, chênh lệch và công nợ đúng như trước khi sửa.
- Sửa nhiều trường cùng lúc → hoàn tác đưa về đúng tất cả.
- Có sửa mới hơn sau mốc → hoàn tác mốc cũ trả 409.
- Dòng lịch sử định dạng cũ (tạo bằng code test giống dữ liệu thật) vẫn hoàn tác được.
- Xóa/hủy cuốc rồi khôi phục → đủ container, chi phí, lớp phủ.
- Tháng khóa sổ → hoàn tác bị chặn (423).
- Các test hiện có (`writeFlows20261128`, `fixes20261125`, `containerBlankFix`, `expenseComponents20261129`, `codexVerification33Cases`) vẫn đạt.

---

## Kiểm thử chung

- Chạy lại toàn bộ: `npm test`, `npm run test:fixes`, `test:security`, `test:auth`, `test:collections`, `node src/tests/codexVerification33Cases.test.mjs`, `node src/tests/excelImportDates.test.mjs`; `cd client; npm run build`.
- Môi trường của Codex không tải được `xlsx` (CDN 403): ghi rõ bộ nào không chạy được, không đổi phiên bản/checksum/TLS để lách. Claude sẽ chạy lại đầy đủ.
- Có `server/.env` thì tạm đổi tên khi chạy test.

## Ràng buộc

- Không sửa dữ liệu vận hành, không reset hay seed. Không đổi công thức tiền đã chốt.
- Không đổi cách lưu `main`/`delta:*`/`daily:*` (trừ việc 6 chỉ thêm kiểm tra định kỳ), không đổi cache API hay đồng hồ băng thông.
- Không nới phân quyền. Lỗi test 5a tìm ra thì sửa theo hướng **chặt hơn**.
- Không in hay commit `.env`, khóa, dữ liệu khách hàng. Commit bằng `git -c core.autocrlf=false`, giữ kiểu xuống dòng. Không force-push. Không báo "đã triển khai".

## Kết quả cần bàn giao

- Nhánh `codex/lichsu-test-saoluu-2026-11-29`, 3 commit (6, 5, 4).
- File `CODEX_LICHSU_TEST_SAOLUU_<ngày>.md`, ghi:
  - file đã sửa;
  - lỗi tìm được ở việc 5 và cách sửa;
  - kích thước dòng lịch sử trước/sau (việc 4);
  - kết quả từng bộ test;
  - phần chưa kiểm chứng.

## Tiêu chí hoàn thành

- [ ] Máy ngủ qua 23:59 rồi thức dậy: trong vòng khoảng 30 phút có bản `daily:*` bù.
- [ ] Quản lý khu vực không xem/sửa được cuốc khu khác; ảnh EIR tải/xem/xóa đúng, file giả bị chặn.
- [ ] Lần sửa mới tạo dòng lịch sử dưới 1 KB; hoàn tác đúng cho cả định dạng mới và cũ.
- [ ] Toàn bộ test đạt, có file bàn giao.
