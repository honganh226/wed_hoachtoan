import { randomUUID } from 'node:crypto';
import { db } from '../db/database.js';
import { recordAuditLog, AUDIT_ACTIONS } from './audit.service.js';
import { isPeriodLocked } from './periodLock.service.js';

const TYPE_TO_COMPONENT = Object.freeze({
  TOLL_BOT: 'toll_fee', TOLL: 'toll_fee', PORT_LIFT: 'port_fee',
  LIFT_ON: 'lift_on_fee', LIFT_OFF: 'lift_off_fee', PARKING: 'parking_fee',
  HANDLING: 'handling_fee', MEAL_ALLOWANCE: 'meal_allowance',
  SUBCONTRACTOR: 'subcontractor_cost', OTHER: 'other_costs',
});
export const expenseSourceComponent = type => Object.hasOwn(TYPE_TO_COMPONENT, type) ? TYPE_TO_COMPONENT[type] : null;
const COMPONENT_OVERLAY = { toll_fee: 'tien_duong', subcontractor_cost: 'cuoc_ra',
  lift_on_fee: 'lift_on_fee', lift_off_fee: 'lift_off_fee', port_fee: 'port_fee',
  parking_fee: 'parking_fee', handling_fee: 'handling_fee', meal_allowance: 'meal_allowance', other_costs: 'other_costs' };

export function assertExpenseTripOpen(tripId) {
  if (!tripId) return;
  const trip = db.prepare('SELECT * FROM trips WHERE id=?').get(tripId);
  if (!trip) throw Error('Không tìm thấy chuyến xe liên quan.');
  if (trip.is_locked === 1 || isPeriodLocked(trip.trip_date)) {
    const error = Error('Chuyến hoặc kỳ kế toán liên quan đã khóa sổ; không thể sửa chi phí.');
    error.status = 423; throw error;
  }
}

// Called BEFORE the requested mutation, inside its transaction. No startup
// migration/reclassification: only preserve an unrepresented trip cost on touch.
export function preserveTripExpenseBase(tripId, component, user, timestamp = new Date().toISOString()) {
  if (!tripId || !Object.hasOwn(COMPONENT_OVERLAY, component)) return;
  assertExpenseTripOpen(tripId);
  const trip = db.prepare('SELECT * FROM trips WHERE id=?').get(tripId);
  const overlay = db.prepare("SELECT value FROM director_records WHERE entity='trips' AND record_id=?").get(tripId);
  const patch = overlay ? JSON.parse(overlay.value) : {};
  const current = Number(patch[COMPONENT_OVERLAY[component]] ?? trip[component] ?? 0);
  const represented = Number(db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE trip_id=? AND source_component=?').get(tripId, component).total);
  if (represented > current) {
    const error = Error('Tổng chi phí chi tiết lớn hơn thành phần trên chuyến. Kiểm tra đối chiếu trước khi nhập tiếp.');
    error.status = 409; throw error;
  }
  const amount = current - represented;
  if (amount <= 0) return;
  const expenseType = Object.keys(TYPE_TO_COMPONENT).find(type => TYPE_TO_COMPONENT[type] === component);
  const id = randomUUID();
  db.prepare(`INSERT INTO expenses(id,trip_id,vehicle_id,expense_type,category,amount,expense_date,note,source_component,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id, tripId, trip.vehicle_id, expenseType, 'VARIABLE', amount, trip.trip_date,
    'Bảo toàn khoản chi phí đã có trên chuyến trước lần nhập/sửa chi tiết này.', component, timestamp, timestamp);
  const created = db.prepare('SELECT * FROM expenses WHERE id=?').get(id);
  recordAuditLog({ userId: user?.userId || null, username: user?.username || 'SYSTEM',
    action: AUDIT_ACTIONS.CREATE, tableName: 'expenses', recordId: id,
    oldValues: null, newValues: created, reason: 'Bảo toàn thành phần chi phí chuyến; không phát sinh thêm tiền.' });
}

export function syncTripExpenseComponent(tripId, sourceComponent, timestamp = new Date().toISOString()) {
  if (!tripId) return;
  const dbTrip = db.prepare('SELECT id FROM trips WHERE id = ?').get(tripId);
  if (!dbTrip) return;

  if (Object.hasOwn(COMPONENT_OVERLAY, sourceComponent)) {
    const total = db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE trip_id = ? AND source_component = ?').get(tripId, sourceComponent).total;
    db.prepare(`UPDATE trips SET ${sourceComponent} = ?, updated_at = ? WHERE id = ?`).run(total, timestamp, tripId);

    const overlayKey = COMPONENT_OVERLAY[sourceComponent];
    const overlay = db.prepare("SELECT value FROM director_records WHERE entity = 'trips' AND record_id = ?").get(tripId);
    if (overlay) {
      const patch = JSON.parse(overlay.value);
      patch[overlayKey] = total;
      if (overlayKey === 'lift_on_fee') patch.phi_nang = total;
      if (overlayKey === 'lift_off_fee') patch.phi_ha = total;
      db.prepare("UPDATE director_records SET value = ? WHERE entity = 'trips' AND record_id = ?").run(JSON.stringify(patch), tripId);
    }
  }
}
