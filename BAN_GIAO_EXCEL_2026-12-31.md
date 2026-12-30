# Bàn giao 31/12/2026: đưa Excel lên là web tự cập nhật

Nền: `5a6789e` (nhánh `pc/2026-12-30`). Antigravity (Gemini) viết, build1 sửa và kiểm, MAIN duyệt và ghép. **Chưa lên web thật.** Quy tắc ở `CHUAN_FILE_KE_HOACH_2026.md`.

**File sửa**
- Mới: `server/src/services/excelSync.service.js` (so, ghi, hoàn tác), `server/src/utils/excelCheck.js` (đọc và kiểm từng ô), `client/src/components/ExcelSyncModal.jsx`, `server/src/tests/excelSync20261231.test.mjs`.
- Sửa: `excelImportService.js` (`listMonthSheets`, `parseSheetForSync`, lỗi theo ô), `directorData.service.js` (`saveTripsBatch`), `excel.routes.js`, `App.jsx`, `api.js`, `server/package.json`.

**API:** `POST /api/v1/excel/sync/preview` (file), `/sync/apply` (`plan_id, sheet, run_id, confirm, choices`), `/sync/undo` (`batch_id`, chỉ Giám đốc). Mã: 409 `NEED_CONFIRM`, 410 `PLAN_EXPIRED`, 423 khóa sổ. Kế hoạch giữ trong bộ nhớ 60 phút, máy chủ khởi động lại thì chọn lại file.

**Dữ liệu:** không thêm bảng hay cột. Thêm khóa `excel_base` trong `trips.raw_data` và ghi chú `sync` trong `import_batches.notes`. Mỗi tháng là một lần ghi trọn vẹn.

**Cần biết**
- Cách nhập cũ vẫn còn, mở từ dòng "File không theo khuôn này? Dùng cách nhập cũ". Cách cũ nay cũng chặn ô ghi sai mà trước đây lọt.
- `saveEntity` giữ nguyên cách chạy; phần ghi hàng loạt dùng tham số riêng.
- Quay về bản trước: không mất tiền hay chuyến. Bản cũ bỏ qua `excel_base`.
- Không ghép tự động khi chỉ giống STT hoặc số dòng; dòng như vậy được hỏi "chuyến cũ hay chuyến mới".

**MAIN duyệt và sửa thêm (31/12/2026)**
- Chèn dòng làm lệch STT rồi sửa số cont hoặc cước: bản đầu thêm thành chuyến mới (nhân đôi). Nay hỏi "chuyến cũ hay mới" khi dòng giống từ 3 trong 5 phần (ngày, khách, cont, tuyến, xe) với một chuyến chưa ghép; áp cả cho chuyến nhập tay cùng ngày.
- Nút hoàn tác ở màn nhập cũ nay gỡ trọn đợt mới, gồm cả chuyến đã sửa.
- Hoàn tác xong thì quay về màn chọn file, để không bấm nhầm "Áp dụng lựa chọn" ghi lại đợt vừa gỡ.
- Ghi chuyến khác vào đúng dòng cũ (đổi cả số cont lẫn cước): nay hỏi, không tự đè.
- build1 thử file thật trên bản chép với `2a116b1`: đưa lại không đổi gì, không nhân đôi, chỉ hỏi 13 khoản phơi. Chưa thử lại file thật sau chỗ sửa ở dòng trên.
- **Đã lên web 31/12/2026 04:47 KST theo chủ dự án duyệt, `main` = `3e3561f`.** Chưa đưa file thật lên web thật.
- Thử bằng 2 file Excel giả (Antigravity soạn, 3 tháng, 42 chuyến, 22 tình huống): nhận đúng, không nhân đôi. Sau đó chủ dự án duyệt sửa thêm:
  - Ô phơi ghi chữ có số tiền ("1tr2") nay bị giữ lại kèm gợi ý; "K MẤT" vẫn là ghi chú.
  - Chỉ nhắc, chuyến vẫn vào: cước dưới 1.000.000, cước ra cao hơn cước vào, ngày khác tháng của sheet, số cont trống hoặc sai dạng, ĐÃ TT gõ sai dấu, ĐÃ TT đi cùng "CHƯA", phơi khác phí nâng cộng phí hạ.
  - Chạy phần đọc file thật (chỉ đếm): 1.064 dòng, thêm khoảng 24 lời nhắc, không thêm dòng nào bị giữ.
- Vòng 2, Antigravity soạn thêm 24 ca (đảo dòng, đảo cột, chèn, xóa, tách chuyến...): lần đầu 22/24, sửa xong 24/24. Đã sửa: số phiếu ở ô phơi ("PNH-0701") không bị coi là tiền; chuyến đang được hỏi "cũ hay mới" không bị báo thêm là mất khỏi file.
- Thử ở `server/src/tests/excelSyncGhep20261231.test.mjs`. 32/32 file test (Node 24) và build đạt; đã bấm thử vai Giám đốc ở máy tính và 375px.
- **Chưa kiểm:** Node 22/Linux (GitHub chạy khi mở yêu cầu gộp), RAM trong container 512 MB (đo trên Windows cao nhất 431 MB), dữ liệu thật trên web. Lần đưa file đầu trên web thật nên làm lúc vắng người và xem RAM trên Render.

**Kiểm lại và sửa đợt 2 (31/12/2026, đã lên web 06:12 KST, `main` = `fce286c`)**
- Codex và Antigravity rà lại, Claude kiểm từng mục; sửa hết 12 mục máy chủ, 10 mục màn nhập Excel và 5 mục danh sách chuyến. Claude tìm thêm và Codex sửa: không gỡ được trọn khi vừa thêm chuyến vừa chọn phơi trong cùng lần nhập.
- API `sync/apply`: thêm `attempt_id` (gọi lại trả kết quả cũ), `run_batches` (các đợt của lần nhập), mã 409 `STALE` (web vừa đổi, kèm số mới).
- `import_batches.notes.sync` thêm `trip_versions`, `trip_before`, `undo_history_ids`; không thêm bảng hay cột. Đợt nhập cũ thiếu các mốc này giữ cách chặn cũ.
- Test: 33/33 file đạt, 3 bộ Excel 228 mục đạt; `excelSyncSua20261231.test.mjs` đã vào `test:collections`. Build đạt.
- Bấm thử vai Giám đốc, dữ liệu giả, máy tính và 375px: đứt mạng giữa chừng, web đổi giữa chừng, chọn phơi, hoàn tác trọn, hoàn tác một phần, đưa lại file đã sửa, tháng khóa sổ. Đều đúng.
- Bản sửa đầu đọc file thật trên máy này (chỉ đếm): như bản trước, 1.064 dòng, giữ lại 29.
- GitHub kiểm đạt (Linux, Node 22).
- **Chưa kiểm:** dữ liệu thật trên web, RAM trên Render, iPhone thật. Lần đưa file đầu nên làm lúc vắng người.

**Tóm tắt gửi Codex:** ghi nhiều chuyến một lúc dùng `saveTripsBatch`; đọc ô tiền trong Excel dùng `readNumericCell`; thêm trường đồng bộ thì sửa `SYNC_FIELDS` và `syncValues`.
