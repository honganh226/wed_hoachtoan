import { randomUUID } from 'node:crypto';
import { db } from '../db/database.js';
import { isValidCalendarDate } from '../utils/tripFinancials.js';
import { recordAuditLog, AUDIT_ACTIONS } from './audit.service.js';
import { excelMonthService } from './excelMonthService.js';

const keyFor = name => name.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleUpperCase('vi');

const CREDIT_FROM = ['MONTH_END', 'TRIP_DATE'];

export function readCustomerTerms() {
  const rows = db.prepare("SELECT record_id, value FROM director_records WHERE entity='customer_terms'").all();
  const terms = new Map(rows.map(row => {
    const v = JSON.parse(row.value);
    return [row.record_id, { ...v, credit_from: v.credit_from || 'MONTH_END' }];
  }));
  return name => terms.get(keyFor(name)) ?? {
    credit_days: null, credit_from: 'MONTH_END', promise_date: null, promise_note: '', _version: null
  };
}

function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}

export function saveCustomerTerms(input, user, ipAddress) {
  const { customer_name, credit_days, credit_from = 'MONTH_END', promise_date, promise_note = '', version } = input ?? {};
  if (typeof customer_name !== 'string' || !customer_name.trim()) fail('Cần nhập tên khách hàng');
  if (credit_days !== null && (!Number.isInteger(credit_days) || credit_days < 0 || credit_days > 365)) {
    fail('Số ngày được nợ phải là số nguyên từ 0 đến 365 hoặc để trống');
  }
  if (!CREDIT_FROM.includes(credit_from)) fail('Mốc tính hạn trả không hợp lệ');
  if (promise_date !== null && (!isValidCalendarDate(promise_date) || promise_date !== promise_date.trim())) {
    fail('Ngày hẹn không hợp lệ');
  }
  if (typeof promise_note !== 'string' || [...promise_note.trim()].length > 200) {
    fail('Ghi chú hẹn trả tối đa 200 ký tự');
  }
  const key = keyFor(customer_name);
  return db.transaction(() => {
    const { customers } = excelMonthService.getDebtsData().receivables;
    const customer = customers.find(c => keyFor(c.customer_name) === key);
    if (!customer) fail('Không tìm thấy khách hàng trong bảng công nợ', 404);
    const old = customer.terms;
    if (version !== old._version) fail('Dữ liệu đã thay đổi. Vui lòng tải lại trước khi lưu.', 409);
    const next = { credit_days, credit_from, promise_date, promise_note: promise_note.trim(), _version: randomUUID() };
    db.prepare(`INSERT INTO director_records(entity, record_id, value) VALUES('customer_terms', ?, ?)
      ON CONFLICT(entity, record_id) DO UPDATE SET value=excluded.value`).run(key, JSON.stringify(next));
    const audit = recordAuditLog({
      userId: user.userId || user.id, username: user.username, ipAddress,
      action: old._version ? AUDIT_ACTIONS.UPDATE : AUDIT_ACTIONS.CREATE,
      tableName: 'customer_terms', recordId: key, oldValues: old, newValues: next
    });
    if (!audit) throw Error('Không ghi được lịch sử hạn nợ');
    return { customer_name: customer.customer_name, ...next };
  })();
}
