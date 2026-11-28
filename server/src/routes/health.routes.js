/**
 * Route kiểm tra sức khỏe server (Health Check)
 * GET /api/v1/health - Kiểm tra server và database đang hoạt động
 */
import { Router } from 'express';
import { successResponse } from '../utils/response.js';
import db from '../db/database.js';
import { durabilityStatus } from '../services/durableState.service.js';
import { bandwidthStatus } from '../services/bandwidthMeter.service.js';

const router = Router();

/**
 * GET /api/v1/health
 * Endpoint kiểm tra hệ thống - dùng cho frontend ping kết nối
 */
// Đồng hồ băng thông tháng này: giám đốc xem đầy đủ, vai trò khác chỉ thấy chế độ (để hiện thông báo).
router.get('/bandwidth', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!req.user) return res.status(401).json({ success: false, error: 'Chưa đăng nhập.' });
  const status = bandwidthStatus();
  if (req.user.role !== 'DIRECTOR') return successResponse(res, { mode: status.mode, month: status.month }, 'Chế độ băng thông');
  return successResponse(res, status, 'Băng thông tháng này');
});

router.get('/live', (_req, res) => successResponse(res, {server:'online'}, 'Máy chủ đang chạy.'));

router.get('/', (req, res) => {
  const cloud = durabilityStatus();
  if (cloud.configured && !cloud.ready) {
    res.setHeader('Retry-After', '5');
    return res.status(503).json({success:false,code:'SERVICE_STARTING',data:{server:'online',database:'restoring'},error:'Máy chủ đang khôi phục dữ liệu; sẽ tự thử kết nối lại.'});
  }
  try {
    // Kiểm tra database bằng truy vấn đơn giản
    const dbCheck = db.prepare('SELECT 1 AS ok').get();
    const journalMode = db.pragma('journal_mode', { simple: true });

    return successResponse(res, {
      server: 'online',
      database: dbCheck?.ok === 1 ? 'online' : 'error',
      journalMode,
      timestamp: new Date().toISOString(),
      version: '1.0.0',
      environment: process.env.NODE_ENV || 'development',
    }, 'Hệ thống hoạt động bình thường');
  } catch (err) {
    return res.status(503).json({
      success: false,
      data: null,
      error: `Database không phản hồi: ${err.message}`,
    });
  }
});

export default router;
