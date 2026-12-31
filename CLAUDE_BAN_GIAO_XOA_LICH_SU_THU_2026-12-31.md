# Bàn giao: tự xóa 1 dòng lịch sử thử (31/12/2026)

Nhánh `pc/2026-12-30`. **Chưa lên web**, chờ chủ dự án đồng ý. Codex viết, build1 kiểm, MAIN duyệt và chạy lại test.

- `server/src/db/init.js`: `removeTestHistory()` chạy cuối `initDatabase`. Xóa đúng 1 dòng `director_history` loại `trips`, ngày 28/11/2026 (UTC), lý do "Kiểm thử cách lưu mới (delta), không đổi giá trị". Khớp hơn 1 dòng thì không xóa. Không đụng `trips`, `audit_logs`, `import_batches`; không đổi schema.
- Test mới `removeTestHistory.test.mjs` 5/5 (nối vào `test:collections`); unit, collections, security, auth, fixes, snapshot, `npm test` đều exit 0 trên Node 24. Chưa chạy Node 22.
- Khi lên web: dòng này mất ngay lúc khởi động; trong kho Supabase mất ở lần gộp delta kế tiếp; bản sao lưu ngày cũ còn giữ tới khi hết 30 ngày.
- Bước tiếp: chủ dự án đồng ý thì đưa lên web như thường lệ. Chuyến `C20261107-003` chưa ai xác nhận là thử, không đụng.
- Tóm tắt gửi Codex: bản vá đã ghép nguyên vẹn, không sửa thêm.
