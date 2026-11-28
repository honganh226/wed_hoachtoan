export const COMPACT_HISTORY_FORMAT = 'changes1';

export function compactDirectorHistory(entity, id, before, after, fields, afterVersion) {
  const changes = {};
  for (const { key, type } of fields) {
    // cuoc_vao is the synchronized alias of the same editable base fare.
    if (entity === 'trips' && key === 'cuoc_vao') continue;
    const normalize = value => value == null ? null : type === 'boolean' ? (value ? 1 : 0) : value;
    const oldValue = normalize(before?.[key]), newValue = normalize(after?.[key]);
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) changes[key] = [oldValue, newValue];
  }
  const identity = { id, entity };
  for (const key of ['trip_code', 'trip_date', 'customer_name', 'source_type', 'source_sheet', 'source_row']) {
    if (after?.[key] != null) identity[key] = after[key];
  }
  return { format: COMPACT_HISTORY_FORMAT, kind: before ? 'update' : 'create', identity, changes, after_version: afterVersion };
}
