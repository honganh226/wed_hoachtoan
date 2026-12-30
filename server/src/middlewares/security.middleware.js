import { apiPath } from '../utils/apiPath.js';
import { authenticateToken } from './auth.middleware.js';
import { requireRole } from './rbac.middleware.js';
import { db } from '../db/database.js';

const financialStaff = requireRole('DIRECTOR', 'ACCOUNTANT', 'AREA_MANAGER');

// Băng thông (29/11/2026): GET dữ liệu nghiệp vụ đã đăng nhập cho phép trình duyệt giữ bản riêng
// và hỏi lại bằng ETag (nhận 304 vài trăm byte khi dữ liệu không đổi) thay vì tải lại toàn bộ.
// Đường dẫn nhạy cảm, mọi phương thức ghi và mọi phản hồi lỗi vẫn no-store.
const NO_STORE_PREFIXES = ['/auth', '/backup', '/pl/events', '/ai', '/eport', '/audit-logs', '/health'];
export function isCacheableApiRead(method, route) {
  if (!['GET', 'HEAD'].includes(method)) return false;
  if (/\/eir-photo(\/|$)|\/download(\/|$)/.test(route)) return false; // ảnh EIR, file tải về
  return !NO_STORE_PREFIXES.some(p => route === p || route.startsWith(p + '/'));
}
export function applyApiCachePolicy(req, res, route) {
  if (!isCacheableApiRead(req.method, route)) {
    res.setHeader('Cache-Control', 'no-store');
    return;
  }
  res.setHeader('Cache-Control', 'private, no-cache');
  res.vary('Authorization');
  const writeHead = res.writeHead;
  res.writeHead = function (statusCode, ...rest) {
    if (Number(statusCode) >= 400) {
      this.setHeader('Cache-Control', 'no-store');
      this.removeHeader('ETag');
    }
    return writeHead.call(this, statusCode, ...rest);
  };
}

// Authenticate before entering the durable write queue, including legacy routes.
export function protectApi(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  const route = apiPath(req);
  if ((['GET','HEAD'].includes(req.method) && ['/health','/health/live'].includes(route)) || (req.method === 'POST' && route === '/auth/login')) return next();
  authenticateToken(req, res, () => {
    applyApiCachePolicy(req, res, route);
    if (process.env.NODE_ENV === 'production' && (route === '/data/seed' || route.startsWith('/pl/test-'))) {
      return res.status(404).json({success:false,error:'Chức năng không khả dụng.'});
    }
    if (req.user.role === 'AREA_MANAGER') {
      if (!req.user.areaId) return res.status(403).json({success:false,error:'Tài khoản chưa được gán khu vực.'});
      const tripMatch = route.match(/^\/(?:trips|(?:expenses|advances)\/trip|business\/trip)\/([^/]+)(?:\/|$)/);
      const read = ['GET', 'HEAD'].includes(req.method);
      const staticTrip = read ? /^\/trips\/(routes|default-price|pending-eir|unpaid-summary|validate-container)$/.test(route)
        : req.method === 'POST' && ['/trips/batch','/trips/batch-pay'].includes(route);
      if (tripMatch && !staticTrip) {
        const trip = db.prepare('SELECT area_id FROM trips WHERE id=?').get(decodeURIComponent(tripMatch[1]));
        if (!trip || trip.area_id !== req.user.areaId) return res.status(403).json({success:false,error:'Chuyến xe ngoài khu vực được phép.'});
      }
      const driverMatch = route.match(/^\/kpi\/driver\/([^/]+)$/);
      if (driverMatch) {
        const driver = db.prepare('SELECT area_id FROM drivers WHERE id=?').get(decodeURIComponent(driverMatch[1]));
        if (!driver || driver.area_id !== req.user.areaId) return res.status(403).json({success:false,error:'Tài xế ngoài khu vực được phép.'});
      }
      if (req.method !== 'GET' && (route === '/trips' || (tripMatch && ['PUT','PATCH'].includes(req.method)))) req.body.area_id = req.user.areaId;
      if (req.method === 'POST' && route === '/trips/batch' && Array.isArray(req.body?.trips)) {
        for (const trip of req.body.trips) { if (trip && typeof trip === 'object') trip.area_id = req.user.areaId; }
      }
      const expenseMatch = route.match(/^\/expenses\/([^/]+)$/);
      if (expenseMatch && !(read && ['analytics','types'].includes(expenseMatch[1])) && !(req.method === 'POST' && route === '/expenses/evaluate')) {
        const expense = db.prepare('SELECT t.area_id FROM expenses e JOIN trips t ON t.id=e.trip_id WHERE e.id=?').get(decodeURIComponent(expenseMatch[1]));
        if (!expense || expense.area_id !== req.user.areaId) return res.status(403).json({success:false,error:'Chi phí ngoài khu vực được phép.'});
      }
      const advanceMatch = route.match(/^\/advances\/([^/]+)(?:\/settle)?$/);
      if (advanceMatch && !(read && route === '/advances/summary')) {
        const advance = db.prepare('SELECT t.area_id FROM trip_advances a JOIN trips t ON t.id=a.trip_id WHERE a.id=?').get(decodeURIComponent(advanceMatch[1]));
        if (!advance || advance.area_id !== req.user.areaId) return res.status(403).json({success:false,error:'Tạm ứng ngoài khu vực được phép.'});
      }
      if (!['GET','HEAD'].includes(req.method) && /^\/(expenses|advances)(?:\/|$)/.test(route)) {
        const tripId = req.body?.trip_id || req.body?.tripId;
        const driverId = req.body?.driver_id || req.body?.driverId;
        const trip = tripId ? db.prepare('SELECT area_id FROM trips WHERE id=?').get(tripId) : null;
        const driver = driverId ? db.prepare('SELECT area_id FROM drivers WHERE id=?').get(driverId) : null;
        const needsReference = route === '/expenses' || route === '/advances';
        if ((needsReference && !trip && !driver) || (tripId && !trip) || (driverId && !driver) || (trip && trip.area_id !== req.user.areaId) || (driver && driver.area_id !== req.user.areaId)) {
          return res.status(403).json({success:false,error:'Phát sinh ngoài khu vực được phép.'});
        }
      }
    }
    if (/^\/excel(\/|$)/.test(route) || route === '/expenses/analytics') return requireRole('DIRECTOR','ACCOUNTANT')(req,res,next);
    if (/^\/(payroll|kpi|expenses|advances|trips)(\/|$)/.test(route) || ['/data/summary','/data/trips'].includes(route)) return financialStaff(req, res, next);
    if (route === '/data/eport' || route === '/auth/demo-accounts') return requireRole('DIRECTOR')(req, res, next);
    next();
  });
}

export function corsOptions(req, callback) {
  const origin = req.headers.origin;
  const configured = [process.env.CLIENT_ORIGIN, process.env.RENDER_EXTERNAL_URL]
    .filter(Boolean).flatMap(value => value.split(',')).map(value => value.trim().replace(/\/$/, ''));
  const allowed = new Set(configured);
  allowed.add(`https://${req.get('host')}`);
  if (process.env.NODE_ENV !== 'production') {
    allowed.add(`http://${req.get('host')}`);
    for (const host of ['localhost', '127.0.0.1']) {
      for (const port of [5173, 5174, 5000]) allowed.add(`http://${host}:${port}`);
    }
  }
  if (origin && !allowed.has(origin)) {
    const error = new Error('Website nguồn không được phép truy cập API.');
    error.status = 403;
    return callback(error);
  }
  callback(null, {
    origin: origin || false,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'If-Match'],
  });
}
