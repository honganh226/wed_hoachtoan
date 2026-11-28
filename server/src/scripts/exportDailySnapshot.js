import 'dotenv/config';
import { exportDailySnapshot } from '../services/dailySnapshotExport.service.js';

try {
  if (process.argv.length < 3 || process.argv.length > 4) throw Error('Cách gọi: npm run durable:export-day -- YYYY-MM-DD [file_mới.db]');
  const result = await exportDailySnapshot(process.argv[2], process.argv[3]);
  console.log(`Đã xuất ${result.date} r${result.revision}: ${result.filepath}`);
  console.log(`Số cuốc: ${result.trips}; cước gốc: ${result.baseFare}; đã thu: ${result.received}; đối trừ: ${result.offset}; còn phải thu: ${result.receivable} VND.`);
  console.log(`Phân bổ nhóm: ${result.allocationsPath}`);
  console.log('Đây là file riêng để đối chiếu; chưa thay đổi dữ liệu đang chạy.');
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
