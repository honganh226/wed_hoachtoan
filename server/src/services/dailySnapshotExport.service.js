// This module never imports database.js: exporting must not open the running database.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isValidCalendarDate } from '../utils/tripFinancials.js';

const serverDir = fileURLToPath(new URL('../../', import.meta.url));
function canonical(file) {
  const absolute = path.resolve(file);
  let parent = absolute;
  const parts = [];
  while (!fs.existsSync(parent)) { parts.unshift(path.basename(parent)); parent = path.dirname(parent); }
  const real = path.join(fs.realpathSync(parent), ...parts);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

export async function exportDailySnapshot(day, outputPath) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '') || !isValidCalendarDate(day)) throw Error('Ngày xuất phải hợp lệ, dạng YYYY-MM-DD.');
  const target = path.resolve(outputPath || path.join(serverDir, 'data/restore', `hoachtoan_${day}.db`));
  const forbidden = [process.env.DB_PATH, path.join(serverDir, 'data/hoachtoan.db'), '/app/data/hoachtoan.db']
    .filter(Boolean).flatMap(file => [file, file + '-wal', file + '-shm', file + '-journal']);
  if (process.env.GROUP_ALLOCATIONS_PATH) forbidden.push(process.env.GROUP_ALLOCATIONS_PATH);
  if ([target, target + '.allocations.json'].some(file => forbidden.map(canonical).includes(canonical(file)))) {
    throw Error('Không được xuất vào DB_PATH, file SQLite phụ hoặc phân bổ nhóm đang dùng.');
  }
  if (fs.existsSync(target) || fs.existsSync(target + '.allocations.json')) throw Error('File đích đã tồn tại; chọn đường dẫn mới.');
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const temp = fs.mkdtempSync(path.join(path.dirname(target), '.daily-export-'));
  const dbPath = path.join(temp, 'export.db');
  const allocationsPath = path.join(temp, 'allocations.json');
  fs.writeFileSync(dbPath, '', { flag: 'wx', mode: 0o600 });
  let linkedDb = false, linkedAllocations = false;
  try {
    const summary = await new Promise((resolve, reject) => {
      const loaderFlags = process.execArgv.filter(arg => arg === '--experimental-test-module-mocks' || arg.startsWith('--import='));
      const child = spawn(process.execPath, [...loaderFlags, fileURLToPath(new URL('../scripts/exportDailySnapshot.worker.js', import.meta.url)), day], {
        cwd: serverDir,
        env: { ...process.env, DB_PATH: dbPath, GROUP_ALLOCATIONS_PATH: allocationsPath, HOACHTOAN_EXPORT_DIR: temp },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-32768); });
      child.stderr.resume(); // never forward potentially sensitive database diagnostics
      child.once('error', reject);
      child.once('close', code => {
        if (code !== 0) return reject(Error('Không xuất được snapshot: kiểm tra ngày, cấu hình Supabase, khóa mã hóa và schema.'));
        const line = stdout.split('\n').findLast(line => line.startsWith('DAILY_EXPORT_RESULT '));
        try { resolve(JSON.parse(line.slice('DAILY_EXPORT_RESULT '.length))); }
        catch { reject(Error('Script xuất không trả về số liệu đối chiếu hợp lệ.')); }
      });
    });
    fs.chmodSync(dbPath, 0o600);
    fs.chmodSync(allocationsPath, 0o600);
    // link fails atomically if a destination appeared meanwhile, including a symlink.
    fs.linkSync(dbPath, target); linkedDb = true;
    fs.linkSync(allocationsPath, target + '.allocations.json'); linkedAllocations = true;
    return { ...summary, filepath: target, allocationsPath: target + '.allocations.json' };
  } catch (err) {
    if (linkedDb) fs.unlinkSync(target);
    if (linkedAllocations) fs.unlinkSync(target + '.allocations.json');
    throw err;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
