import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { readUploadedWorkbook } from '../services/excelReader.service.js';
import { ExcelImportService } from '../services/excelImportService.js';
import { previewSync, applySync, undoSync } from '../services/excelSync.service.js';
import { successResponse, errorResponse, serverErrorResponse } from '../utils/response.js';
import { authenticateToken } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/rbac.middleware.js';
import { USER_ROLES } from '../db/schema.js';
import { db } from '../db/database.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 } // 25MB
});

const router = Router();
const uploadLimiter = rateLimit({windowMs:60000,max:30,standardHeaders:true,legacyHeaders:false,keyGenerator:req=>req.user.id,message:{success:false,error:'Bạn tải file quá nhanh. Vui lòng đợi một phút.'}});
db.exec("CREATE TABLE IF NOT EXISTS import_previews(id TEXT PRIMARY KEY,owner TEXT NOT NULL,payload TEXT NOT NULL,created_at INTEGER NOT NULL)");
if(!db.prepare('PRAGMA table_info(import_batches)').all().some(c=>c.name==='file_hash'))db.exec('ALTER TABLE import_batches ADD COLUMN file_hash TEXT');

router.use(authenticateToken);
router.use(requireRole([USER_ROLES.DIRECTOR, USER_ROLES.ACCOUNTANT, USER_ROLES.AREA_MANAGER]));

/**
 * POST /api/v1/excel/preview
 * Tải file Excel lên để phân tích, xem trước và đối chiếu chống trùng
 */
router.post('/preview', uploadLimiter, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return errorResponse(res, 'Vui lòng chọn tệp Excel (.xlsx, .xls) để tải lên', 400);
    }
    const workbook = await readUploadedWorkbook(req.file.buffer, req.file.originalname);
    const preview = ExcelImportService.parseAndPreview({
      workbook,
      buffer: req.file.buffer,
      filename: req.file.originalname,
      mapping: req.body.mapping ? JSON.parse(req.body.mapping) : null,
      sheetName: req.body.sheet_name || req.body.sheetName || null
    });
    const previewId=crypto.randomUUID();
    try {
      db.prepare('DELETE FROM import_previews WHERE created_at < ?').run(Date.now() - 3600000);
    } catch (_) {}
    db.prepare('INSERT INTO import_previews VALUES(?,?,?,?)').run(previewId,req.user.username,JSON.stringify(preview),Date.now());
    return successResponse(res, {...preview,preview_id:previewId}, 'Phân tích tệp Excel thành công');
  } catch (err) {
    if (err.message && !err.message.includes('SqliteError')) {
      return errorResponse(res, err.message, err.status === 429 ? 429 : 400);
    }
    return serverErrorResponse(res, err);
  }
});

/**
 * POST /api/v1/excel/commit
 * Xác nhận nhập các dòng đã kiểm tra vào cơ sở dữ liệu
 */
router.post('/commit', (req, res) => {
  try {
    if(typeof req.body?.preview_id!=='string'||!req.body.preview_id)return errorResponse(res,'Thiếu mã bản xem trước. Tải lại file rồi bấm Xem trước.',400);
    const stored=db.prepare('SELECT * FROM import_previews WHERE id=? AND owner=?').get(req.body.preview_id,req.user.username);
    if(!stored||Date.now()-stored.created_at>24*60*60*1000)return errorResponse(res,'Bản xem trước hết hạn. Tải lại file.',400);
    const preview=JSON.parse(stored.payload);
    const {filename,sheet_name:sheetName}=preview;
    const rows=preview.rows.filter(r=>!r.duplicate_candidate||req.body.confirm_duplicates===true);
    if(!rows.length)return successResponse(res,{inserted_count:0,already_imported:true},'Không có dòng mới; các dòng nghi trùng được giữ để đối chiếu.');
    const ipAddress = req.ip || req.connection.remoteAddress;
    const result = ExcelImportService.commitImport({
      rows,
      filename: filename || 'import_file.xlsx',
      sheetName: sheetName || 'Sheet1',
      user: req.user,
      ipAddress,
      confirmDuplicates: req.body.confirm_duplicates === true
    });
    try {
      db.prepare('DELETE FROM import_previews WHERE id = ?').run(req.body.preview_id);
    } catch (_) {}
    if (!result.inserted_count) {
      return successResponse(res, result, 'Không có dòng mới để nhập (các dòng đã có từ đợt trước).', 200);
    }
    return successResponse(res, result, `Đã nhập thành công ${result.inserted_count} cuốc xe vào hệ thống`, 201);
  } catch (err) {
    if (err.message && !err.message.includes('SqliteError')) {
      return errorResponse(res, err.message, [423, 429].includes(err.status) ? err.status : 400);
    }
    return serverErrorResponse(res, err);
  }
});

function sendSyncError(res, err) {
  if (err && err.message && !err.message.includes('SqliteError')) {
    const status = [400, 403, 404, 409, 410, 423, 429].includes(err.status) ? err.status : 400;
    return res.status(status).json({
      success: false, error: err.message, code: err.code || 'SYNC_ERROR', data: err.data ?? null,
    });
  }
  return res.status(500).json({ success: false, error: 'Lỗi máy chủ nội bộ.', code: 'SYNC_ERROR', data: null });
}

/**
 * POST /api/v1/excel/sync/preview
 * Đọc toàn bộ sheet tháng trong file Excel, kiểm tra và so khớp với dữ liệu web hiện tại
 */
router.post(
  '/sync/preview',
  requireRole([USER_ROLES.DIRECTOR, USER_ROLES.ACCOUNTANT]),
  uploadLimiter,
  upload.single('file'),
  async (req, res) => {
    try {
      if (!req.file) {
        return errorResponse(res, 'Vui lòng chọn tệp Excel (.xlsx, .xls) để tải lên', 400);
      }
      const data = await previewSync({
        buffer: req.file.buffer,
        filename: req.file.originalname,
        user: req.user,
      });
      return successResponse(res, data, 'Đối chiếu tệp Excel thành công');
    } catch (err) {
      return sendSyncError(res, err);
    }
  }
);

/**
 * POST /api/v1/excel/sync/apply
 * Áp dụng đồng bộ một sheet tháng vào hệ thống
 */
router.post(
  '/sync/apply',
  requireRole([USER_ROLES.DIRECTOR, USER_ROLES.ACCOUNTANT]),
  (req, res) => {
    try {
      const { plan_id, sheet, run_id, attempt_id, confirm = false, choices = {} } = req.body || {};
      const ipAddress = req.ip || req.connection?.remoteAddress || null;
      const data = applySync({
        plan_id,
        sheet,
        run_id,
        attempt_id,
        confirm: confirm === true,
        choices: choices && typeof choices === 'object' ? choices : {},
        user: req.user,
        ipAddress,
      });
      return successResponse(res, data, 'Đồng bộ sheet Excel thành công');
    } catch (err) {
      return sendSyncError(res, err);
    }
  }
);

/**
 * POST /api/v1/excel/sync/undo
 * Hoàn tác một đợt đồng bộ Excel (chỉ DIRECTOR)
 */
router.post(
  '/sync/undo',
  requireRole(USER_ROLES.DIRECTOR),
  (req, res) => {
    try {
      const { batch_id } = req.body || {};
      const data = undoSync({ batchId: batch_id, user: req.user });
      return successResponse(res, data, 'Đã hoàn tác đợt đồng bộ Excel thành công');
    } catch (err) {
      return sendSyncError(res, err);
    }
  }
);

/**
 * GET /api/v1/excel/batches
 * Lấy lịch sử các đợt nhập file
 */
router.get('/batches', (req, res) => {
  try {
    const batches = db.prepare('SELECT * FROM import_batches ORDER BY created_at DESC LIMIT 20').all().map(b => {
      let sync = null;
      try {
        const notes = b.notes ? JSON.parse(b.notes) : null;
        if (notes?.sync) {
          sync = {
            run_id: notes.sync.run_id ?? null,
            added: Number(notes.sync.added || 0),
            updated: Number(notes.sync.updated || 0),
          };
        }
      } catch (_) {}
      return { ...b, sync };
    });
    return successResponse(res, batches, 'Lấy lịch sử đợt nhập thành công');
  } catch (err) {
    if (err.message && !err.message.includes('SqliteError')) {
      return errorResponse(res, err.message, [423, 429].includes(err.status) ? err.status : 400);
    }
    return serverErrorResponse(res, err);
  }
});

/**
 * POST /api/v1/excel/batches/:id/rollback
 * Hoàn tác có kiểm soát một đợt nhập (xóa các chuyến xe của đợt nhập nếu chưa khóa sổ)
 */
router.post('/batches/:id/rollback', requireRole(USER_ROLES.DIRECTOR), (req, res) => {
  try {
    // Đợt "tự cập nhật" gồm cả chuyến đã sửa: phải hoàn tác trọn đợt, không chỉ gỡ chuyến mới.
    const batch = db.prepare('SELECT notes FROM import_batches WHERE id = ?').get(req.params.id);
    let isSync = false;
    try { isSync = Boolean(JSON.parse(batch?.notes || '{}')?.sync); } catch (_) {}
    if (isSync) {
      const done = undoSync({ batchId: req.params.id, user: req.user });
      return successResponse(res, { success: true, batch_id: req.params.id, deleted_trips: done.removed, restored_trips: done.restored }, 'Đã hoàn tác đợt nhập Excel');
    }
    const result = ExcelImportService.rollbackBatch({
      batchId: req.params.id,
      user: req.user,
      force: req.body?.force === true
    });
    return successResponse(res, result, 'Đã hoàn tác đúng đợt nhập');
  } catch (err) {
    if (err.message && !err.message.includes('SqliteError')) {
      return errorResponse(res, err.message, [423, 429].includes(err.status) ? err.status : 400);
    }
    return serverErrorResponse(res, err);
  }
});

export default router;
