import { recordBandwidth } from '../services/bandwidth.service.js';

// Installed BEFORE compression: gzip writes to these original methods, so the
// counter sees encoded chunks (also SSE/aborted streams), not uncompressed JSON.
export function measureHttpBandwidth(_req, res, next) {
  const write = res.write, end = res.end;
  const count = (chunk, encoding) => {
    if (chunk != null && typeof chunk !== 'function') recordBandwidth('http',
      typeof chunk === 'string' ? Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : undefined) : chunk.byteLength);
  };
  res.write = function (chunk, encoding, ...args) { count(chunk, encoding); return write.call(this, chunk, encoding, ...args); };
  res.end = function (chunk, encoding, ...args) { count(chunk, encoding); return end.call(this, chunk, encoding, ...args); };
  next();
}
