/**
 * Gộp các delta trên Supabase vào bản gốc `main` (28/11/2026).
 * Dùng khi chuyển nơi chạy (máy local <-> Render) hoặc trước khi chạy code cũ chỉ đọc `main`.
 * TẮT máy chủ đang chạy trước, rồi chạy:  cd server; node src/scripts/compactDurableState.js
 */
import 'dotenv/config';
import { initializeDurableState, forceCompaction, durabilityStatus } from '../services/durableState.service.js';

const ok = await initializeDurableState();
if (!ok) {
  console.error('Không khôi phục được dữ liệu từ Supabase; không gộp.');
  process.exit(1);
}
try {
  const result = await forceCompaction();
  const s = durabilityStatus();
  console.log(result.compacted
    ? `Đã gộp: bản gốc main = r${s.baseRevision}, còn ${s.deltaCount} delta.`
    : `Không cần gộp: main đã là bản mới nhất (r${s.revision}).`);
  process.exit(0);
} catch (err) {
  console.error('Gộp thất bại:', err.message);
  process.exit(1);
}
