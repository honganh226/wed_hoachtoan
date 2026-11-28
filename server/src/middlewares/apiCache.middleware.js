import { bandwidthStatus } from '../services/bandwidth.service.js';

const businessRead = /^\/(?:business|manage|trips|data|expenses|advances|payroll|kpi|period-lock|audit-logs|help)(?:\/|$)/;
export function apiCachePolicy(req, res, next) {
  const isApi = /^\/api\/v1(?:\/|$)/.test((req.originalUrl || req.url).split('?')[0]);
  if (isApi) { res.setHeader('Cache-Control', 'no-store'); res.vary('Authorization'); }
  const jsonResponse = res.json;
  res.json = function (body) {
    if (body?.success === false) res.locals.apiErrorEnvelope = true;
    return jsonResponse.call(this, body);
  };
  const send = res.send;
  res.send = function (...args) {
    if (!isApi) {
      if (res.statusCode >= 400) res.setHeader('Cache-Control', 'no-store');
      return send.apply(this, args);
    }
    const route = (req.originalUrl || req.url).split('?')[0].replace(/^\/api\/v1/, '');
    const json = String(res.getHeader('Content-Type') || '').includes('application/json');
    const revalidate = req.method === 'GET' && req.user && json && !res.locals.apiErrorEnvelope && res.statusCode >= 200 && res.statusCode < 300 && businessRead.test(route);
    res.setHeader('Cache-Control', revalidate ? 'private, no-cache' : 'no-store');
    if (req.user) {
      const mode = bandwidthStatus();
      res.setHeader('X-Bandwidth-Mode', mode.savingMode ? 'saving' : 'normal');
      res.setHeader('X-Bandwidth-Critical', mode.critical ? 'true' : 'false');
    }
    return send.apply(this, args);
  };
  next();
}

export function staticCacheHeaders(res, file) {
  const hashedAsset = /[/\\]assets[/\\].+-[a-zA-Z0-9_-]{8,}\.(?:js|css|woff2?|png|svg|webp|jpg)$/.test(file);
  res.setHeader('Cache-Control', hashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache');
}
