// Express so khớp phần tĩnh không phân biệt hoa thường, giải mã tham số đúng một lần.
// Tách trước khi giải mã để %2F trong ID không tạo thêm thành phần đường dẫn.
export function decodePathPart(value) {
  try { return decodeURIComponent(value); }
  catch (err) { err.status = 400; throw err; }
}

export function apiPath(req) {
  const raw = req.path.replace(/\/+$/, '').split('/');
  const parts = raw.map(part => encodeURIComponent(decodePathPart(part).toLowerCase()));
  const [, resource, action] = parts;
  const read = ['GET', 'HEAD'].includes(req.method);
  const keep = i => { if (raw[i]) parts[i] = encodeURIComponent(decodePathPart(raw[i])); };

  if (resource === 'trips') {
    if (parts.length > 3 || (!read && req.method !== 'POST')) keep(2);
    if (action && parts[3] === 'containers') keep(4);
  } else if (resource === 'expenses' || resource === 'advances') {
    if (action === 'trip' && parts.length > 3 && (read || req.method === 'POST')) keep(3);
    else if (!read && req.method !== 'POST') keep(2);
  } else if (resource === 'manage') {
    if (action !== 'trips' || req.method !== 'POST' || parts.length > 4) keep(3);
  } else if (['business', 'kpi', 'excel', 'backup'].includes(resource)) {
    keep(3);
  }
  return parts.join('/') || '/';
}
