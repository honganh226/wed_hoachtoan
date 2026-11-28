const decode = value => { try { return typeof value === 'string' ? JSON.parse(value) : value; } catch { return null; } };
export function historyFieldChanges(row, fields = []) {
  const before = decode(row.before_value), after = decode(row.after_value);
  if (after?.is_deleted || after?.bulk_fix) return [];
  const labels = new Map(fields.map(field => [field.key, field.label || field.key]));
  if (after?.format === 'changes1') return Object.entries(after.changes || {})
    .filter(([, pair]) => Array.isArray(pair) && pair.length === 2)
    .map(([key, pair]) => ({ key, label: labels.get(key) || key, before: pair[0], after: pair[1] }));
  const value = (record, field) => record?.[field.key] == null ? null : field.type === 'boolean' ? (record[field.key] ? 1 : 0) : record[field.key];
  return fields.filter(field => JSON.stringify(value(before, field)) !== JSON.stringify(value(after, field)))
    .map(field => ({ key: field.key, label: field.label || field.key, before: before?.[field.key] ?? null, after: after?.[field.key] ?? null }));
}
export function historyValue(value) {
  if (value == null) return '—';
  if (value === '') return '(trống)';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
