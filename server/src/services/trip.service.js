/**
 * ============================================================
 * TRIPS CONTROLLER & SERVICE - WED_HOACHTOAN
 * ============================================================
 * Tác nghiệp quản lý chuyến xe (MVP Core):
 * - Tạo chuyến mới (Task 3.1)
 * - Tự động điền giá cước mẫu, lương lái xe theo tuyến
 * - Gắn mã VAT [V] hoặc [NV], tính toán tiền thuế và tổng doanh thu
 * - Nhân bản chuyến hôm qua (Duplicate trip)
 * - Cập nhật chuyến kèm Audit Log & Check Khóa sổ kỳ (Task 2.3)
 * - Xóa chuyến kèm Audit Log & Check Khóa sổ kỳ
 * ============================================================
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/database.js';
import { recordAuditLog, AUDIT_ACTIONS } from '../services/audit.service.js';
import { assertPeriodOpen, assertTripOpen, isPeriodLocked } from '../services/periodLock.service.js';
import { TRIP_STATUSES, VAT_TYPES, EIR_STATUSES, EIR_PAID_STATUSES } from '../db/schema.js';
import { validateIso6346 } from '../utils/iso6346.js';
import { broadcastPLUpdate } from './plEngine.service.js';
import { calculateFareBreakdown, calculateFuelCost, calculateTripFinancials, normalizeContainerType, toIntVnd, isValidCalendarDate, getVietnamTodayIso } from '../utils/tripFinancials.js';
import { getFuelPriceForDate } from './fuelPrice.service.js';
import { createEirAdvance } from './eirAdvance.service.js';
import { invalidateExcelMonthCache } from './excelMonthService.js';
import { activeTrips } from './tripLedger.js';
import { listEntity, saveEntity } from './directorData.service.js';
if(!db.prepare('PRAGMA table_info(expenses)').all().some(c=>c.name==='source_component'))db.exec('ALTER TABLE expenses ADD COLUMN source_component TEXT');

/**
 * Sinh mã cuốc xe tự động theo ngày: C{YYYYMMDD}-{STT 3 số}
 * Ví dụ: C20261008-001
 */
export function generateTripCode(tripDate) {
  const dateStr = tripDate.replace(/-/g, '');
  const prefix = `C${dateStr}-`;
  
  const lastTrip = db.prepare(`
    SELECT trip_code FROM trips 
    WHERE trip_code LIKE ? 
    ORDER BY trip_code DESC LIMIT 1
  `).get(`${prefix}%`);

  let nextSeq = 1;
  if (lastTrip && lastTrip.trip_code) {
    const parts = lastTrip.trip_code.split('-');
    if (parts.length === 2) {
      const parsed = parseInt(parts[1], 10);
      if (!isNaN(parsed)) {
        nextSeq = parsed + 1;
      }
    }
  }

  return `${prefix}${String(nextSeq).padStart(3, '0')}`;
}

/**
 * Lấy đơn giá cước mẫu theo tuyến
 */
export function getRouteDefaultPrice(routeIdOrName) {
  if (!routeIdOrName) return null;
  const route = db.prepare(`
    SELECT * FROM routes 
    WHERE id = ? OR route_name = ? OR route_code = ?
    LIMIT 1
  `).get(routeIdOrName, routeIdOrName, routeIdOrName);
  return route || null;
}

/**
 * Tạo mới một cuốc xe
 */
export function createTrip(options) {
  return db.transaction(() => createTripInTransaction(options))();
}
function createTripInTransaction({ tripData, user, ipAddress = null }) {
  const {
    trip_date,
    vehicle_id,
    driver_id,
    route_id,
    customer_id,
    customer_name,
    pickup_location,
    dropoff_location,
    vat_type = VAT_TYPES.V,
    trip_revenue = 0,
    driver_salary = 0,
    container_number = '',
    container_size = '40',
    notes = '',
    is_subcontractor = 0,
    subcontractor_id = null,
    subcontractor_name = '',
    subcontractor_cost = 0,
    toll_fee = 0,
    port_fee = 0,
    parking_fee = 0,
    handling_fee = 0,
    meal_allowance = 0,
    fuel_liters = 0,
    other_costs = 0,
    other_expenses = [],
    customer_payment_status = 'CHUA_TT',
    subcontractor_payment_status = 'CHUA_TT',
    group_id = null,
    source_type = 'MANUAL',
    area_id = null
  } = tripData;

  if (!trip_date || !isValidCalendarDate(trip_date)) throw new Error('Ngày chạy phải có dạng YYYY-MM-DD hợp lệ trong lịch thực tế');
  for(const field of ['trip_revenue','subcontractor_cost','toll_fee','port_fee','parking_fee','handling_fee','meal_allowance','other_costs','fuel_liters']) {
    const value=tripData[field];if(value!=null&&value!==''&&(!Number.isFinite(Number(value))||Number(value)<0))throw Error('Số tiền/lượng không hợp lệ: '+field);
  }
  assertPeriodOpen(trip_date);

  // Tra cứu thông tin xe & tài xế
  let vehiclePlate = tripData.vehicle_plate || '';
  if (vehicle_id) {
    const v = db.prepare('SELECT plate_number FROM vehicles WHERE id = ?').get(vehicle_id);
    if (v) vehiclePlate = v.plate_number;
  } else if (!vehiclePlate && is_subcontractor) {
    vehiclePlate = 'XE NGOÀI';
  }

  let driverName = tripData.driver_name || '';
  let resolvedAreaId = area_id;
  if (driver_id) {
    const d = db.prepare('SELECT full_name, area_id FROM drivers WHERE id = ?').get(driver_id);
    if (d) {
      driverName = d.full_name;
      if (!resolvedAreaId) resolvedAreaId = d.area_id;
    }
  }

  // Tra cứu thông tin nhà thầu phụ / nhà xe
  let finalSubName = subcontractor_name || '';
  if (subcontractor_id && !finalSubName) {
    const s = db.prepare('SELECT name FROM subcontractors WHERE id = ?').get(subcontractor_id);
    if (s) finalSubName = s.name;
  }

  // Tra cứu thông tin tuyến
  let routeName = tripData.route_name || '';
  let autoRevenue = parseInt(trip_revenue, 10) || 0;
  let autoDriverSalary = parseInt(driver_salary, 10) || 0;

  if (route_id) {
    const r = db.prepare('SELECT route_name, default_price, default_driver_pay FROM routes WHERE id = ?').get(route_id);
    if (r) {
      routeName = r.route_name;
      if (tripData.trip_revenue == null && r.default_price) autoRevenue = r.default_price;
      if (tripData.driver_salary == null && r.default_driver_pay) autoDriverSalary = r.default_driver_pay;
    }
  }

  // Tra cứu khách hàng
  let finalCustomerName = customer_name || '';
  if (customer_id && !finalCustomerName) {
    const c = db.prepare('SELECT name FROM customers WHERE id = ?').get(customer_id);
    if (c) finalCustomerName = c.name;
  }
  if (!finalCustomerName) finalCustomerName = 'KHÁCH LẺ';

  // Chuẩn hóa tiền cước theo quy tắc ngày 28/10/2026:
  // Cước gốc là chưa VAT -> +8% VAT -> -17% nội bộ
  const rawBaseFare = tripData.base_revenue !== undefined && tripData.base_revenue !== null
    ? Number(tripData.base_revenue)
    : tripData.cuoc_goc !== undefined && tripData.cuoc_goc !== null
    ? Number(tripData.cuoc_goc)
    : Number(autoRevenue) || 0;

  const fareCalc = calculateFareBreakdown(rawBaseFare);
  const numRevenue = fareCalc.cuoc_goc;
  const vatAmount = fareCalc.vat_amount;
  const totalRevenue = fareCalc.cuoc_co_vat;
  const deductionAmount = fareCalc.khoan_tru_17;
  const revenueAfterDeduction = fareCalc.cuoc_sau_tru_17;

  // Tách nâng và hạ (4 ô độc lập: nơi nâng, phí nâng, nơi hạ, phí hạ)
  const liftOnLocation = String(tripData.lift_on_location ?? pickup_location ?? '').trim() || null;
  const liftOffLocation = String(tripData.lift_off_location ?? dropoff_location ?? '').trim() || null;
  const numLiftOn = Math.max(0, toIntVnd(tripData.lift_on_fee ?? tripData.phi_nang ?? 0));
  const numLiftOff = Math.max(0, toIntVnd(tripData.lift_off_fee ?? tripData.phi_ha ?? 0));
  const hasSplitLift = numLiftOn > 0 || numLiftOff > 0;
  // Chỉ giữ port_fee cũ nếu chưa có phí nâng/hạ tách riêng (chống cộng trùng)
  const numPort = hasSplitLift ? 0 : Math.max(0, toIntVnd(port_fee));
  const portClassStatus = !hasSplitLift && numPort > 0 ? 'NEEDS_CLASSIFICATION' : (hasSplitLift ? 'CLASSIFIED' : 'NONE');

  // Tính các khoản chi phí chi tiết
  const numSubCost = is_subcontractor ? Math.round(Number(subcontractor_cost) || 0) : 0;
  const numToll = Math.round(Number(toll_fee) || 0);
  const numParking = Math.round(Number(parking_fee) || 0);
  const numHandling = Math.round(Number(handling_fee) || 0);
  const numMeal = Math.round(Number(meal_allowance) || 0);
  const numFuelLiters = Math.max(0, Number(fuel_liters) || 0);

  // Tra cứu đơn giá dầu của đúng ngày chạy (trip_date)
  const dailyFuelPrice = tripData.fuel_unit_price !== undefined && tripData.fuel_unit_price !== null && Number(tripData.fuel_unit_price) > 0
    ? toIntVnd(tripData.fuel_unit_price)
    : getFuelPriceForDate(trip_date);
  const fuelCalc = calculateFuelCost(numFuelLiters, dailyFuelPrice);

  // Xử lý danh sách chi phí khác
  let extraOtherCosts = 0;
  if (Array.isArray(other_expenses) && other_expenses.length > 0) {
    extraOtherCosts = other_expenses.reduce((sum, item) => sum + (Math.round(Number(item.amount) || 0)), 0);
  }
  const numOtherCosts = (Math.round(Number(other_costs) || 0)) + extraOtherCosts;

  // Chuẩn hóa loại container (bảo toàn 40FR, 40RF, 45, 20DC, 40DC, 40HC và giá trị nguồn chưa rõ)
  const contNorm = normalizeContainerType(
    tripData.container_type_raw || tripData.container_type || container_size,
    container_size
  );

  // Tính toán 7 chỉ tiêu tài chính chuyến
  const fin = calculateTripFinancials({
    baseFare: numRevenue,
    subcontractorCost: numSubCost,
    tollFee: numToll,
    liftOnFee: numLiftOn,
    liftOffFee: numLiftOff,
    legacyPortFee: numPort,
    fuelLiters: numFuelLiters,
    fuelUnitPrice: fuelCalc.fuel_unit_price,
    parkingFee: numParking,
    handlingFee: numHandling,
    mealAllowance: numMeal,
    otherCosts: numOtherCosts,
  });

  const totalDirectCosts = fin.chi_phi_cong_ty;
  const tempProfit = fin.chenh_lech_sau_tru_17;

  const tripId = uuidv4();
  const tripCode = generateTripCode(trip_date);
  const now = new Date().toISOString();
  const paymentTerms = String(tripData.payment_terms || '').trim() || null;
  const sttSource = tripData.stt_source != null ? parseInt(tripData.stt_source, 10) : null;

  // Insert trip vào DB
  const stmt = db.prepare(`
    INSERT INTO trips (
      id, trip_code, trip_date, vehicle_id, vehicle_plate, driver_id, driver_name,
      route_id, route_name, customer_id, customer_name, area_id,
      pickup_location, dropoff_location, vat_type, trip_revenue, vat_amount,
      total_revenue, base_revenue, vat_rate, deduction_rate, deduction_amount, revenue_after_deduction,
      lift_on_location, lift_on_fee, lift_off_location, lift_off_fee, port_fee_classification_status,
      fuel_unit_price, fuel_cost, container_type_raw, payment_terms, stt_source,
      driver_salary, status, is_subcontractor, subcontractor_id,
      subcontractor_name, subcontractor_cost, toll_fee, port_fee, parking_fee,
      handling_fee, meal_allowance, fuel_liters, other_costs,
      customer_payment_status, subcontractor_payment_status, group_id, source_type,
      eir_status, eir_paid_status, is_locked, notes, created_by,
      created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, 0.08, 0.17, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, 0, ?, ?,
      ?, ?
    )
  `);

  // Tạo khoản Tiền phơi trả hộ chủ hàng (nếu có nhập phoi_advance / eir_advances)
  const savedPhoiAdvances = [];
  const rawPhoiList = Array.isArray(tripData.eir_advances)
    ? tripData.eir_advances
    : (Number(tripData.phoi_advance_amount || tripData.tien_phoi || 0) > 0 || tripData.phoi_raw_source_value)
    ? [{
        advance_amount: tripData.phoi_advance_amount ?? tripData.tien_phoi ?? 0,
        advance_date: tripData.phoi_advance_date || trip_date,
        reference_code: tripData.phoi_reference_code || '',
        raw_source_value: tripData.phoi_raw_source_value || '',
        is_non_financial_note: Boolean(tripData.phoi_is_non_financial_note),
        payment_term_type: tripData.phoi_payment_term_type || (tripData.phoi_is_tuoi ? 'TUOI' : (tripData.phoi_due_date ? 'HEN_NGAY' : 'CHUA_DAT')),
        due_date: tripData.phoi_due_date || null,
        notes: tripData.phoi_notes || '',
      }]
    : [];

  for (const item of rawPhoiList) assertPeriodOpen(String(item.advance_date || trip_date).trim());
  stmt.run(
    tripId, tripCode, trip_date, vehicle_id || null, vehiclePlate, driver_id || null, driverName,
    route_id && db.prepare('SELECT id FROM routes WHERE id=?').get(route_id) ? route_id : null, routeName, customer_id || null, finalCustomerName, resolvedAreaId || null,
    liftOnLocation, liftOffLocation, vat_type, numRevenue, vatAmount,
    totalRevenue, numRevenue, deductionAmount, revenueAfterDeduction,
    liftOnLocation, numLiftOn, liftOffLocation, numLiftOff, portClassStatus,
    fuelCalc.fuel_unit_price, fuelCalc.fuel_cost, contNorm.container_code || container_size || '', paymentTerms, sttSource,
    Math.round(Number(autoDriverSalary) || 0), TRIP_STATUSES.NEW,
    is_subcontractor ? 1 : 0, subcontractor_id || null, finalSubName || null, numSubCost,
    numToll, numPort, numParking, numHandling, numMeal, numFuelLiters, numOtherCosts,
    customer_payment_status, subcontractor_payment_status, group_id || null, source_type,
    EIR_STATUSES.CHUA_TRA, EIR_PAID_STATUSES.CHUA_TT, notes || null, user?.username || 'SYSTEM',
    now, now
  );

  // Lưu chi tiết các khoản chi phí vào bảng expenses để báo cáo chi phí đồng bộ
  const expenseEntries = [];
  if (numToll > 0) expenseEntries.push({ type: 'TOLL_BOT', amount: numToll, note: 'Phí cầu đường / cao tốc', comp: 'toll_fee' });
  if (numLiftOn > 0) expenseEntries.push({ type: 'LIFT_ON', amount: numLiftOn, note: `Phí nâng${liftOnLocation ? ' tại ' + liftOnLocation : ''}`, comp: 'lift_on_fee' });
  if (numLiftOff > 0) expenseEntries.push({ type: 'LIFT_OFF', amount: numLiftOff, note: `Phí hạ${liftOffLocation ? ' tại ' + liftOffLocation : ''}`, comp: 'lift_off_fee' });
  if (numPort > 0) expenseEntries.push({ type: 'LIFT_ON', amount: numPort, note: 'Phí cảng / nâng hạ (chưa tách)', comp: 'port_fee' });
  if (numParking > 0) expenseEntries.push({ type: 'PARKING', amount: numParking, note: 'Phí bến bãi / đỗ xe', comp: 'parking_fee' });
  if (numHandling > 0) expenseEntries.push({ type: 'HANDLING', amount: numHandling, note: 'Tiền bốc xếp', comp: 'handling_fee' });
  if (numMeal > 0) expenseEntries.push({ type: 'MEAL_ALLOWANCE', amount: numMeal, note: 'Phụ cấp ăn / chuyến', comp: 'meal_allowance' });
  if (numSubCost > 0) expenseEntries.push({ type: 'SUBCONTRACTOR', amount: numSubCost, note: `Cước thuê xe ngoài: ${finalSubName}`, comp: 'subcontractor_cost' });
  if (fuelCalc.fuel_cost > 0) expenseEntries.push({ type: 'FUEL', amount: fuelCalc.fuel_cost, note: `Tiền dầu (${numFuelLiters}L × ${fuelCalc.fuel_unit_price.toLocaleString('vi-VN')}đ)`, comp: 'fuel_cost' });

  if (Array.isArray(other_expenses)) {
    for (const exp of other_expenses) {
      const amt = Math.round(Number(exp.amount) || 0);
      if (amt > 0) {
        expenseEntries.push({ type: 'OTHER', amount: amt, note: exp.name || exp.note || 'Chi phí khác', comp: 'other_costs' });
      }
    }
  }
  if (!expenseEntries.some(e=>e.type==='OTHER') && numOtherCosts > 0) {
    expenseEntries.push({ type: 'OTHER', amount: numOtherCosts, note: 'Chi phí khác', comp: 'other_costs' });
  }

  for (const exp of expenseEntries) {
    const expId = uuidv4();
    db.prepare(`
      INSERT INTO expenses (
        id, trip_id, vehicle_id, expense_type, category, amount,
        expense_date, note, receipt_url, is_anomaly, created_at, updated_at, source_component
      ) VALUES (?, ?, ?, ?, 'VARIABLE', ?, ?, ?, NULL, 0, ?, ?, ?)
    `).run(
      expId, tripId, vehicle_id || null, exp.type, exp.amount,
      trip_date, exp.note, now, now, exp.comp
    );
  }

  // Thêm Container(s) vào bảng containers
  const savedContainers = [];
  const containerListToInsert = [];

  if (Array.isArray(tripData.containers) && tripData.containers.length > 0) {
    tripData.containers.forEach((c, idx) => {
      const cNorm = normalizeContainerType(c.container_type || c.container_size, c.container_size);
      containerListToInsert.push({
        container_number: c.container_number ? c.container_number.trim().toUpperCase() : null,
        container_size: cNorm.container_size || c.container_size || (tripData.is_multi_container ? '20' : '40'),
        container_type: cNorm.container_kind || c.container_type || 'DC',
        is_second_cont: c.is_second_cont ? 1 : (idx > 0 ? 1 : 0),
        pickup_yard: c.pickup_yard || liftOnLocation || null,
        dropoff_yard: c.dropoff_yard || liftOffLocation || null,
        lift_on_fee: idx === 0 ? (Math.round(Number(c.lift_on_fee) || 0) || numLiftOn) : Math.round(Number(c.lift_on_fee) || 0),
        lift_off_fee: idx === 0 ? (Math.round(Number(c.lift_off_fee) || 0) || numLiftOff) : Math.round(Number(c.lift_off_fee) || 0),
        cargo_weight: Math.round(Number(c.cargo_weight) || 0),
        notes: c.notes || null
      });
    });
  } else if (container_number || liftOnLocation || liftOffLocation || contNorm.container_code) {
    containerListToInsert.push({
      container_number: container_number ? container_number.trim().toUpperCase() : null,
      // container_size chỉ trống khi nguồn trống (nhập Excel); form nhập tay mặc định '40' qua tham số
      container_size: contNorm.container_size || container_size || '',
      container_type: contNorm.container_kind || (contNorm.container_code || container_size ? 'DC' : ''),
      is_second_cont: 0,
      pickup_yard: liftOnLocation || null,
      dropoff_yard: liftOffLocation || null,
      lift_on_fee: numLiftOn,
      lift_off_fee: numLiftOff,
      cargo_weight: 0,
      notes: notes || null
    });
  }

  for (const c of containerListToInsert) {
    const cId = uuidv4();
    db.prepare(`
      INSERT INTO containers (
        id, trip_id, container_number, container_size, container_type,
        is_second_cont, pickup_yard, dropoff_yard, lift_on_fee, lift_off_fee,
        cargo_weight, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cId, tripId, c.container_number, c.container_size, c.container_type,
      c.is_second_cont, c.pickup_yard, c.dropoff_yard, c.lift_on_fee, c.lift_off_fee,
      c.cargo_weight, c.notes, now, now
    );
    savedContainers.push({ id: cId, ...c });
  }

  for (const phoiItem of rawPhoiList) {
    const amt = toIntVnd(phoiItem.advance_amount);
    const rawSource = String(phoiItem.raw_source_value || '').trim();
    if (amt > 0 || rawSource || phoiItem.is_non_financial_note) {
      const createdAdv = createEirAdvance({
        trip_id: tripId,
        customer_name: finalCustomerName,
        advance_amount: amt,
        advance_date: phoiItem.advance_date || trip_date,
        reference_code: phoiItem.reference_code || '',
        raw_source_value: rawSource,
        is_non_financial_note: Boolean(phoiItem.is_non_financial_note || (amt === 0 && rawSource)),
        payment_term_type: phoiItem.payment_term_type || (phoiItem.is_tuoi ? 'TUOI' : (phoiItem.due_date ? 'HEN_NGAY' : 'CHUA_DAT')),
        due_date: phoiItem.due_date || null,
        notes: phoiItem.notes || '',
        actor: user?.username || 'SYSTEM',
      });
      savedPhoiAdvances.push(createdAdv);
    }
  }

  // Tự động lưu địa điểm nâng / hạ mới vào danh mục ports nếu chưa có
  for (const loc of [liftOnLocation, liftOffLocation]) {
    if (loc && loc.length >= 2) {
      const existsPort = db.prepare('SELECT id FROM ports WHERE UPPER(name) = UPPER(?)').get(loc);
      if (!existsPort) {
        try {
          db.prepare('INSERT INTO ports (id, code, name, port_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
            uuidv4(),
            `P-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 100)}`,
            loc,
            'PORT',
            now,
            now
          );
        } catch (_e) { /* ignore unique code collision */ }
      }
    }
  }

  if(other_expenses.length)db.prepare('UPDATE trips SET raw_data=? WHERE id=?').run(JSON.stringify({other_expenses}),tripId);
  invalidateExcelMonthCache();

  // Ghi Audit Log
  recordAuditLog({
    userId: user?.userId || user?.id,
    username: user?.username || 'SYSTEM',
    action: AUDIT_ACTIONS.CREATE,
    tableName: 'trips',
    recordId: tripId,
    oldValues: null,
    newValues: {
      trip_code: tripCode,
      trip_date,
      vehicle_plate: vehiclePlate,
      driver_name: driverName,
      route_name: routeName,
      customer_name: finalCustomerName,
      total_revenue: totalRevenue,
      vat_type,
      containers_count: savedContainers.length,
      is_multi_container: savedContainers.length > 1 ? 1 : 0
    },
    reason: `Tạo mới chuyến xe ${tripCode}${savedContainers.length > 1 ? ' (Kẹp 2x20 cont)' : ''}`,
    ipAddress
  });

  const primaryCont = savedContainers.find(c => c.is_second_cont === 0) || savedContainers[0];
  const secondCont = savedContainers.find(c => c.is_second_cont === 1);

  // Phát tín hiệu cập nhật P&L Real-time SSE
  broadcastPLUpdate('TRIP_CREATED', {
    trigger: 'CREATE_TRIP',
    reason: `Tạo mới chuyến xe ${tripCode} (${totalRevenue.toLocaleString('vi-VN')}₫)`
  });

  return {
    id: tripId,
    trip_code: tripCode,
    trip_date,
    is_subcontractor: is_subcontractor ? 1 : 0,
    subcontractor_name: finalSubName || null,
    vehicle_plate: vehiclePlate,
    driver_name: driverName,
    route_name: routeName,
    customer_name: finalCustomerName,
    base_revenue: numRevenue,
    cuoc_goc: numRevenue,
    trip_revenue: numRevenue,
    vat_amount: vatAmount,
    vat_8: vatAmount,
    total_revenue: totalRevenue,
    cuoc_co_vat: totalRevenue,
    deduction_amount: deductionAmount,
    khoan_tru_17: deductionAmount,
    revenue_after_deduction: revenueAfterDeduction,
    cuoc_sau_tru_17: revenueAfterDeduction,
    vat_type,
    lift_on_location: liftOnLocation,
    lift_on_fee: numLiftOn,
    lift_off_location: liftOffLocation,
    lift_off_fee: numLiftOff,
    subcontractor_cost: numSubCost,
    toll_fee: numToll,
    port_fee: numPort,
    parking_fee: numParking,
    handling_fee: numHandling,
    meal_allowance: numMeal,
    fuel_liters: numFuelLiters,
    fuel_unit_price: fuelCalc.fuel_unit_price,
    fuel_cost: fuelCalc.fuel_cost,
    is_fuel_price_missing: fuelCalc.is_fuel_price_missing,
    other_costs: numOtherCosts,
    total_direct_costs: totalDirectCosts,
    chi_phi_cong_ty: totalDirectCosts,
    temp_profit: tempProfit,
    chenh_lech_sau_tru_17: fin.chenh_lech_sau_tru_17,
    chenh_lech_truoc_tru_goc: fin.chenh_lech_truoc_tru_goc,
    chenh_lech_truoc_tru_co_vat: fin.chenh_lech_truoc_tru_co_vat,
    customer_payment_status,
    subcontractor_payment_status,
    payment_terms: paymentTerms,
    container_type_raw: contNorm.container_code || container_size || '',
    container_number: primaryCont?.container_number || null,
    second_container_number: secondCont?.container_number || null,
    is_multi_container: !!secondCont,
    containers: savedContainers,
    eir_advances: savedPhoiAdvances
  };
}

/**
 * Nhân bản cuốc xe hôm qua (Duplicate Trip)
 * Lưu ý: KHÔNG sao chép trạng thái đã thanh toán hoặc đã hoàn phơi.
 */
export function duplicateTrip({ sourceTripId, targetDate, user, ipAddress = null }) {
  const source = db.prepare('SELECT * FROM trips WHERE id = ?').get(sourceTripId);
  if (!source) throw new Error('Không tìm thấy chuyến xe gốc để nhân bản');

  const container = db.prepare('SELECT * FROM containers WHERE trip_id = ? AND is_second_cont = 0 LIMIT 1').get(sourceTripId);

  const newTripData = {
    trip_date: targetDate || getVietnamTodayIso(),
    vehicle_id: source.vehicle_id,
    vehicle_plate: source.vehicle_plate,
    driver_id: source.driver_id,
    driver_name: source.driver_name,
    route_id: source.route_id,
    route_name: source.route_name,
    customer_id: source.customer_id,
    customer_name: source.customer_name,
    area_id: source.area_id,
    pickup_location: source.pickup_location,
    dropoff_location: source.dropoff_location,
    lift_on_location: source.lift_on_location || source.pickup_location,
    lift_on_fee: source.lift_on_fee || 0,
    lift_off_location: source.lift_off_location || source.dropoff_location,
    lift_off_fee: source.lift_off_fee || 0,
    vat_type: source.vat_type,
    base_revenue: source.base_revenue || source.trip_revenue,
    trip_revenue: source.base_revenue || source.trip_revenue,
    driver_salary: source.driver_salary,
    container_number: '', // Không copy số cont để tránh trùng số
    container_size: container?.container_size || '',
    container_type_raw: source.container_type_raw || container?.container_size || '',
    notes: `Nhân bản từ ${source.trip_code}`,
    is_subcontractor: source.is_subcontractor,
    subcontractor_id: source.subcontractor_id,
    subcontractor_name: source.subcontractor_name,
    subcontractor_cost: source.subcontractor_cost,
    toll_fee: source.toll_fee,
    port_fee: source.port_fee,
    parking_fee: source.parking_fee,
    handling_fee: source.handling_fee,
    meal_allowance: source.meal_allowance,
    fuel_liters: source.fuel_liters,
    other_costs: source.other_costs,
    customer_payment_status: 'CHUA_TT', // Không sao chép trạng thái đã thu
    subcontractor_payment_status: 'CHUA_TT'
  };

  return createTrip({ tripData: newTripData, user, ipAddress });
}

// Đồng bộ đúng các cột đã ghi, kể cả tên tương ứng trong bảng kê.
const overlayAliases = {
  base_revenue: ['cuoc_goc', 'cuoc_vao'], toll_fee: ['tien_duong'],
  subcontractor_cost: ['cuoc_ra'], fuel_liters: ['dau_liters'], notes: ['notes_r'],
  lift_on_fee: ['phi_nang'], lift_off_fee: ['phi_ha'], container_type_raw: ['container_size'],
  total_revenue: ['cuoc_co_vat', 'total_revenue_with_vat'], vat_amount: ['vat_8'],
  deduction_amount: ['khoan_tru_17'], revenue_after_deduction: ['cuoc_sau_tru_17'], fuel_cost: ['tien_dau']
};

export function syncTripOverlay(trip, keys, resetPayment, resetSub = false) {
  const row = db.prepare("SELECT value FROM director_records WHERE entity='trips' AND record_id=?").get(trip.id);
  if (!row) return;
  const patch = JSON.parse(row.value);
  for (const key of keys) {
    for (const name of [key, ...(overlayAliases[key] || [])]) {
      if (Object.hasOwn(patch, name)) patch[name] = trip[key];
    }
  }
  if (resetPayment) {
    patch.customer_payment_status = trip.customer_payment_status;
    patch.received_amount = ['DA_TT','TUOI'].includes(trip.customer_payment_status) ? trip.trip_revenue : 0;
    if (!['DA_TT','TUOI'].includes(trip.customer_payment_status)) patch.customer_paid_date = null;
    patch.offset_amount = trip.customer_payment_status === 'DOI_TRU' ? trip.trip_revenue : 0;
  }
  if (resetSub) patch.sub_paid_amount = trip.subcontractor_payment_status === 'DA_TT' ? trip.subcontractor_cost : 0;
  db.prepare("UPDATE director_records SET value=? WHERE entity='trips' AND record_id=?").run(JSON.stringify(patch), trip.id);
}

/**
 * Cập nhật chuyến xe (có check Period Lock và Audit Log)
 */
export function updateTrip({ tripId, updateData, user, reason = '', ipAddress = null }) {
  const oldTrip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
  if (!oldTrip) throw new Error('Không tìm thấy chuyến xe cần cập nhật');
  if (user?.role === 'AREA_MANAGER' && (!user.areaId || oldTrip.area_id !== user.areaId)) {
    throw Object.assign(Error('Chuyến xe ngoài khu vực được phép.'), { status: 403 });
  }

  // Nếu người dùng đổi ngày chuyến, kiểm tra tính hợp lệ và khóa sổ
  if (updateData.trip_date && updateData.trip_date !== oldTrip.trip_date) {
    if (!isValidCalendarDate(updateData.trip_date)) {
      throw new Error(`Ngày chạy mới không hợp lệ trong lịch thực tế: ${updateData.trip_date}`);
    }
  }

  const now = new Date().toISOString();
  const patched = { ...updateData };
  const computed = {};
  if (patched.customer_payment_status !== undefined && !['DA_TT','TUOI'].includes(patched.customer_payment_status)
      && (patched.status ?? oldTrip.status) === TRIP_STATUSES.PAID) {
    patched.status = TRIP_STATUSES.COMPLETED;
  }

  // Nếu có cập nhật cước gốc (base_revenue / cuoc_goc / trip_revenue), tự động tính lại VAT 8%, tổng có VAT và trừ 17%
  if (patched.base_revenue !== undefined || patched.cuoc_goc !== undefined || patched.trip_revenue !== undefined) {
    const rawBase = patched.base_revenue ?? patched.cuoc_goc ?? patched.trip_revenue;
    const fareCalc = calculateFareBreakdown(rawBase);
    patched.base_revenue = fareCalc.cuoc_goc;
    patched.trip_revenue = fareCalc.cuoc_goc;
    computed.vat_amount = fareCalc.vat_amount;
    computed.total_revenue = fareCalc.cuoc_co_vat;
    computed.deduction_amount = fareCalc.khoan_tru_17;
    computed.revenue_after_deduction = fareCalc.cuoc_sau_tru_17;
  }

  // Nếu đổi ngày chạy hoặc lượng dầu, tính lại tiền dầu theo giá dầu ngày chạy
  if (patched.trip_date !== undefined || patched.fuel_liters !== undefined) {
    const targetDate = patched.trip_date || oldTrip.trip_date;
    const targetLiters = patched.fuel_liters !== undefined ? Number(patched.fuel_liters) : Number(oldTrip.fuel_liters || 0);
    const price = getFuelPriceForDate(targetDate);
    const fuelCalc = calculateFuelCost(targetLiters, price);
    computed.fuel_unit_price = fuelCalc.fuel_unit_price;
    computed.fuel_cost = fuelCalc.fuel_cost;
  }

  if (patched.pickup_location !== undefined && patched.lift_on_location === undefined) patched.lift_on_location = patched.pickup_location;
  if (patched.dropoff_location !== undefined && patched.lift_off_location === undefined) patched.lift_off_location = patched.dropoff_location;
  if (patched.lift_on_location !== undefined && patched.pickup_location === undefined) {
    patched.pickup_location = patched.lift_on_location;
  }
  if (patched.lift_off_location !== undefined && patched.dropoff_location === undefined) {
    patched.dropoff_location = patched.lift_off_location;
  }
  if (patched.lift_on_fee !== undefined || patched.lift_off_fee !== undefined) {
    const nextLiftOn = patched.lift_on_fee !== undefined ? toIntVnd(patched.lift_on_fee) : toIntVnd(oldTrip.lift_on_fee);
    const nextLiftOff = patched.lift_off_fee !== undefined ? toIntVnd(patched.lift_off_fee) : toIntVnd(oldTrip.lift_off_fee);
    if (nextLiftOn > 0 || nextLiftOff > 0) {
      computed.port_fee_classification_status = 'CLASSIFIED';
    }
  }

  const fields = [];
  const params = [];

  const allowedFields = [
    'trip_date', 'vehicle_id', 'vehicle_plate', 'driver_id', 'driver_name',
    'route_id', 'route_name', 'customer_id', 'customer_name', 'area_id',
    'pickup_location', 'dropoff_location', 'vat_type', 'trip_revenue',
    'base_revenue',
    'lift_on_location', 'lift_on_fee', 'lift_off_location', 'lift_off_fee',
    'container_type_raw', 'payment_terms', 'stt_source',
    'driver_salary', 'status',
    'is_subcontractor', 'subcontractor_id', 'subcontractor_name', 'subcontractor_cost',
    'toll_fee', 'port_fee', 'parking_fee', 'handling_fee', 'meal_allowance',
    'fuel_liters', 'other_costs', 'customer_payment_status', 'subcontractor_payment_status',
    'group_id', 'eir_status', 'eir_paid_status', 'notes'
  ];

  const written = [];
  for (const key of [...allowedFields, ...Object.keys(computed)]) {
    if (Object.hasOwn(computed, key)) patched[key] = computed[key];
    if (patched[key] !== undefined) {
      written.push(key);
      fields.push(`${key} = ?`);
      let val = patched[key];
      if (['trip_revenue', 'vat_amount', 'total_revenue', 'base_revenue', 'deduction_amount', 'revenue_after_deduction', 'lift_on_fee', 'lift_off_fee', 'fuel_cost', 'driver_salary', 'subcontractor_cost'].includes(key)) {
        val = Math.round(Number(val) || 0);
      }
      params.push(val);
    }
  }

  if (fields.length === 0) {
    return oldTrip;
  }

  fields.push('updated_at = ?');
  params.push(now);
  params.push(tripId);

  let updatedTrip = null;
  let phoiCustomerSyncSummary = null;

  const tx = db.transaction(() => {
    assertTripOpen(db.prepare('SELECT trip_date, is_locked FROM trips WHERE id=?').get(tripId));
    assertPeriodOpen(patched.trip_date);
    const replacements = [];
    const componentTypes = {
      toll_fee: 'TOLL_BOT',
      port_fee: 'LIFT_ON',
      lift_on_fee: 'LIFT_ON',
      lift_off_fee: 'LIFT_OFF',
      parking_fee: 'PARKING',
      handling_fee: 'HANDLING',
      meal_allowance: 'MEAL_ALLOWANCE',
      subcontractor_cost: 'SUBCONTRACTOR',
      other_costs: 'OTHER',
      fuel_cost: 'FUEL',
    };
    for (const [component, type] of Object.entries(componentTypes)) {
      if (!written.includes(component)) continue;
      const entries = db.prepare('SELECT * FROM expenses WHERE trip_id=? AND source_component=?').all(tripId, component);
      const amount = Math.round(Number(patched[component]) || 0);
      if (entries.reduce((sum, e) => sum + e.amount, 0) === amount) continue;
      for (const entry of entries) assertPeriodOpen(entry.expense_date);
      replacements.push({ component, type, amount });
    }

    // Xử lý khoản phơi trả hộ khi đổi tên chủ hàng của chuyến (Task B05)
    // - Khoản đã hoàn (DA_HOAN / TƯƠI / balance_due === 0) hoặc ghi chú không tài chính: LUÔN giữ nguyên chủ hàng cũ.
    // - Khoản đang mở (balance_due > 0): Mặc định giữ nguyên chủ hàng cũ và cảnh báo rõ; chỉ chuyển sang chủ hàng mới khi có xác nhận rõ ràng (sync_open_advances_customer = true hoặc phoi_customer_sync_mode = 'SYNC_OPEN').
    // - Tuyệt đối không nuốt lỗi đồng bộ bằng catch rỗng.
    if (patched.customer_name && patched.customer_name !== oldTrip.customer_name) {
      const linkedAdvances = db.prepare('SELECT * FROM eir_advances WHERE trip_id = ? ORDER BY created_at ASC').all(tripId);
      const openAdvances = [];
      const closedAdvances = [];

      for (const adv of linkedAdvances) {
        const balance = Math.max(0, toIntVnd(adv.advance_amount) - toIntVnd(adv.refunded_amount));
        const isOpen = !adv.is_non_financial_note && balance > 0 && adv.refund_status !== 'DA_HOAN';
        if (isOpen) openAdvances.push(adv);
        else closedAdvances.push(adv);
      }

      const rawSyncMode = String(updateData.phoi_customer_sync_mode || '').trim().toUpperCase();
      const shouldSyncOpen =
        rawSyncMode === 'SYNC_OPEN' ||
        rawSyncMode === 'TRANSFER_OPEN' ||
        updateData.sync_open_advances_customer === true ||
        updateData.transfer_open_advances === true;

      if (shouldSyncOpen) {
        for (const adv of openAdvances) assertPeriodOpen(adv.advance_date);
        for (const adv of openAdvances) {
          db.prepare(`
            UPDATE eir_advances
            SET customer_name = ?, updated_at = ?
            WHERE id = ? AND is_non_financial_note = 0 AND (advance_amount - refunded_amount) > 0 AND refund_status != 'DA_HOAN'
          `).run(patched.customer_name, now, adv.id);

          db.prepare(`
            INSERT INTO eir_advance_history (
              id, advance_id, trip_id, action, old_values, new_values, note, actor, created_at
            ) VALUES (?, ?, ?, 'SYNC_CUSTOMER', ?, ?, ?, ?, ?)
          `).run(
            uuidv4(),
            adv.id,
            tripId,
            JSON.stringify({
              customer_name: adv.customer_name,
              trip_customer_name: oldTrip.customer_name,
              refund_status: adv.refund_status,
              balance_due: Math.max(0, toIntVnd(adv.advance_amount) - toIntVnd(adv.refunded_amount)),
            }),
            JSON.stringify({
              customer_name: patched.customer_name,
              trip_customer_name: patched.customer_name,
              refund_status: adv.refund_status,
              balance_due: Math.max(0, toIntVnd(adv.advance_amount) - toIntVnd(adv.refunded_amount)),
            }),
            `Xác nhận chuyển khoản phơi đang mở theo chuyến ${oldTrip.trip_code}: ${adv.customer_name} -> ${patched.customer_name}`,
            user?.username || 'SYSTEM',
            now
          );
        }
      } else {
        for (const adv of openAdvances) {
          db.prepare(`
            INSERT INTO eir_advance_history (
              id, advance_id, trip_id, action, old_values, new_values, note, actor, created_at
            ) VALUES (?, ?, ?, 'KEEP_CUSTOMER_ON_TRIP_CHANGE', ?, ?, ?, ?, ?)
          `).run(
            uuidv4(),
            adv.id,
            tripId,
            JSON.stringify({
              customer_name: adv.customer_name,
              trip_customer_name: oldTrip.customer_name,
              refund_status: adv.refund_status,
            }),
            JSON.stringify({
              customer_name: adv.customer_name,
              trip_customer_name: patched.customer_name,
              refund_status: adv.refund_status,
            }),
            `Đổi chủ hàng chuyến ${oldTrip.trip_code} (${oldTrip.customer_name} -> ${patched.customer_name}): mặc định giữ nguyên chủ hàng cũ (${adv.customer_name}) cho khoản phơi đang mở`,
            user?.username || 'SYSTEM',
            now
          );
        }
      }

      if (linkedAdvances.length > 0) {
        phoiCustomerSyncSummary = {
          mode: shouldSyncOpen ? 'SYNC_OPEN' : 'KEEP_OLD',
          open_advances_count: openAdvances.length,
          closed_advances_count: closedAdvances.length,
          open_advances_synced_count: shouldSyncOpen ? openAdvances.length : 0,
          open_advances_kept_count: shouldSyncOpen ? 0 : openAdvances.length,
          closed_advances_kept_count: closedAdvances.length,
          warning: shouldSyncOpen
            ? `Đã chuyển ${openAdvances.length} khoản phơi đang mở sang chủ hàng mới "${patched.customer_name}". Giữ nguyên chủ hàng cũ cho ${closedAdvances.length} khoản phơi đã hoàn.`
            : `Mặc định giữ nguyên chủ hàng cũ cho ${openAdvances.length} khoản phơi đang mở và ${closedAdvances.length} khoản phơi đã hoàn khi đổi chủ hàng chuyến từ "${oldTrip.customer_name}" sang "${patched.customer_name}".`,
        };
      }
    }

    db.prepare(`UPDATE trips SET ${fields.join(', ')} WHERE id = ?`).run(...params);
    for (const { component, type, amount } of replacements) {
      db.prepare('DELETE FROM expenses WHERE trip_id=? AND source_component=?').run(tripId, component);
      if (amount) {
        db.prepare(
          "INSERT INTO expenses(id,trip_id,vehicle_id,expense_type,category,amount,expense_date,note,is_anomaly,created_at,updated_at,source_component) VALUES(?,?,?,?,'VARIABLE',?,?,?,0,?,?,?)"
        ).run(
          uuidv4(),
          tripId,
          oldTrip.vehicle_id,
          type,
          amount,
          patched.trip_date || oldTrip.trip_date,
          'Điều chỉnh ' + component,
          now,
          now,
          component
        );
      }
    }

    updatedTrip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
    syncTripOverlay(updatedTrip, written,
      updatedTrip.customer_payment_status !== oldTrip.customer_payment_status,
      updatedTrip.subcontractor_payment_status !== oldTrip.subcontractor_payment_status);

    // Ghi Audit Log
    recordAuditLog({
      userId: user?.userId || user?.id,
      username: user?.username || 'SYSTEM',
      action: AUDIT_ACTIONS.UPDATE,
      tableName: 'trips',
      recordId: tripId,
      oldValues: oldTrip,
      newValues: updatedTrip,
      reason: reason || `Cập nhật thông tin chuyến xe ${oldTrip.trip_code}`,
      ipAddress,
    });
  });

  tx();
  invalidateExcelMonthCache();

  // Phát tín hiệu cập nhật P&L Real-time SSE
  broadcastPLUpdate('TRIP_UPDATED', {
    trigger: 'UPDATE_TRIP',
    reason: `Cập nhật thông tin chuyến xe ${oldTrip.trip_code}`,
  });

  if (phoiCustomerSyncSummary && updatedTrip) {
    return {
      ...updatedTrip,
      phoi_customer_sync: phoiCustomerSyncSummary,
      phoi_customer_warning: phoiCustomerSyncSummary.warning,
    };
  }

  return updatedTrip;
}

/**
 * Lấy danh sách containers gắn với một chuyến xe (bao gồm cả cont kẹp thứ 2)
 */
export function getTripContainers(tripId) {
  const contList = db.prepare(`
    SELECT * FROM containers 
    WHERE trip_id = ? 
    ORDER BY is_second_cont ASC, created_at ASC
  `).all(tripId);

  return contList.map(c => {
    const isoCheck = c.container_number ? validateIso6346(c.container_number) : null;
    return {
      ...c,
      iso_validation: isoCheck
    };
  });
}

/**
 * Thêm hoặc kẹp thêm container cho chuyến xe (Task 3.2)
 */
export function addTripContainer({ tripId, containerData, user, ipAddress = null }) {
  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
  if (!trip) throw new Error('Không tìm thấy chuyến xe');

  if (trip.is_locked === 1 || isPeriodLocked(trip.trip_date)) {
    throw new Error(`Kỳ kế toán tháng [${trip.trip_date.slice(0, 7)}] đã bị KHÓA SỔ.`);
  }

  const existingConts = db.prepare('SELECT * FROM containers WHERE trip_id = ?').all(tripId);
  if (existingConts.length >= 2) {
    throw new Error('Chuyến xe đã có tối đa 2 container (cont kẹp 2x20\'). Không thể kẹp thêm.');
  }

  const isSecondCont = existingConts.length > 0 ? 1 : (containerData.is_second_cont ? 1 : 0);
  const cleanNumber = containerData.container_number ? containerData.container_number.trim().toUpperCase() : null;

  const contId = uuidv4();
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO containers (
      id, trip_id, container_number, container_size, container_type,
      is_second_cont, pickup_yard, dropoff_yard, lift_on_fee, lift_off_fee,
      cargo_weight, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    contId, tripId, cleanNumber,
    isSecondCont ? '20' : (containerData.container_size || '20'),
    containerData.container_type || 'DC',
    isSecondCont,
    containerData.pickup_yard || trip.pickup_location || null,
    containerData.dropoff_yard || trip.dropoff_location || null,
    Math.round(Number(containerData.lift_on_fee) || 0),
    Math.round(Number(containerData.lift_off_fee) || 0),
    Math.round(Number(containerData.cargo_weight) || 0),
    containerData.notes || null,
    now, now
  );

  const newCont = db.prepare('SELECT * FROM containers WHERE id = ?').get(contId);

  // Ghi Audit Log
  recordAuditLog({
    userId: user?.userId || user?.id,
    username: user?.username || 'SYSTEM',
    action: AUDIT_ACTIONS.CREATE,
    tableName: 'containers',
    recordId: contId,
    oldValues: null,
    newValues: newCont,
    reason: `Kẹp thêm container [${cleanNumber || 'N/A'}] (2x20') cho chuyến ${trip.trip_code}`,
    ipAddress
  });

  return {
    ...newCont,
    iso_validation: cleanNumber ? validateIso6346(cleanNumber) : null
  };
}

/**
 * Xóa container khỏi chuyến (ví dụ hủy cont kẹp)
 */
export function removeTripContainer({ tripId, containerId, user, ipAddress = null }) {
  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId);
  if (!trip) throw new Error('Không tìm thấy chuyến xe');

  if (trip.is_locked === 1 || isPeriodLocked(trip.trip_date)) {
    throw new Error(`Kỳ kế toán tháng [${trip.trip_date.slice(0, 7)}] đã bị KHÓA SỔ.`);
  }

  const cont = db.prepare('SELECT * FROM containers WHERE id = ? AND trip_id = ?').get(containerId, tripId);
  if (!cont) throw new Error('Không tìm thấy container cần xóa');

  db.prepare('DELETE FROM containers WHERE id = ?').run(containerId);

  // Ghi Audit Log
  recordAuditLog({
    userId: user?.userId || user?.id,
    username: user?.username || 'SYSTEM',
    action: AUDIT_ACTIONS.DELETE,
    tableName: 'containers',
    recordId: containerId,
    oldValues: cont,
    newValues: null,
    reason: `Xóa container ${cont.container_number || ''} khỏi chuyến ${trip.trip_code}`,
    ipAddress
  });

  return { success: true, removedContainerId: containerId };
}

/**
 * ============================================================
 * TASK 4.5: THANH TOÁN GỘP THEO BẢNG KÊ (BATCH PAYMENT)
 * ============================================================
 */

/**
 * Lấy danh sách các chuyến xe chưa thanh toán, gom nhóm theo Khách Hàng
 * Dùng để cấp dữ liệu cho Modal Thanh Toán Bảng Kê
 */
export function getUnpaidTripsByCustomer({ customerName = null, user = null } = {}) {
  let query = `
    SELECT t.*,
           GROUP_CONCAT(c.container_number, ', ') as container_numbers,
           MIN(c.pickup_yard) as pickup_yard,
           MIN(c.dropoff_yard) as dropoff_yard
    FROM ${activeTrips} t
    LEFT JOIN containers c ON t.id = c.trip_id
    WHERE t.fare_due > 0
  `;
  const params = [];

  if (customerName) {
    query += ` AND t.customer_name = ?`;
    params.push(customerName);
  }

  // RBAC scope nếu là quản lý khu vực
  if (user && user.role === 'AREA_MANAGER' && user.areaId) {
    query += ` AND t.area_id = ?`;
    params.push(user.areaId);
  }

  query += ` GROUP BY t.id ORDER BY t.customer_name ASC, t.trip_date DESC, t.trip_code DESC`;

  const unpaidTrips = db.prepare(query).all(...params);

  // Gom nhóm theo khách hàng
  const customerMap = new Map();

  for (const trip of unpaidTrips) {
    const cName = trip.customer_name || 'Khách Vãng Lai / Chưa Đặt Tên';
    if (!customerMap.has(cName)) {
      customerMap.set(cName, {
        customer_name: cName,
        customer_id: trip.customer_id || null,
        total_trips: 0,
        total_receivable: 0,
        trips: []
      });
    }

    const group = customerMap.get(cName);
    group.total_trips += 1;
    group.total_receivable += trip.fare_due;
    group.trips.push({
      id: trip.id,
      trip_code: trip.trip_code,
      trip_date: trip.trip_date,
      vehicle_plate: trip.vehicle_plate,
      driver_name: trip.driver_name,
      route_name: trip.route_name,
      vat_type: trip.vat_type,
      balance: trip.fare_due,
      total_revenue: Math.round(Number(trip.trip_revenue) || 0),
      total_revenue_with_vat: Math.round(Number(trip.total_revenue) || 0),
      eir_status: trip.eir_status,
      eir_paid_status: trip.eir_paid_status,
      customer_payment_status: trip.customer_payment_status,
      container_number: trip.container_numbers,
      notes: trip.notes,
      is_locked: trip.is_locked
    });
  }

  const result = Array.from(customerMap.values()).sort((a, b) => b.total_receivable - a.total_receivable);

  return {
    total_unpaid_customers: result.length,
    total_unpaid_trips: unpaidTrips.length,
    total_receivable: result.reduce((sum, c) => sum + c.total_receivable, 0),
    customers: result
  };
}

/**
 * Thanh toán gộp cả lô nhiều chuyến xe (Batch Payment)
 * @param {Object} params
 * @param {string[]} params.tripIds - Danh sách ID các chuyến cần thanh toán
 * @param {string} [params.customerName] - Tên khách hàng đối chiếu
 * @param {string} [params.paymentDate] - Ngày ghi nhận thanh toán (YYYY-MM-DD)
 * @param {string} [params.paymentNote] - Số UNC, số hóa đơn hoặc ghi chú bảng kê
 * @param {string} [params.paymentMethod] - BANK_TRANSFER | CASH
 * @param {Object} [params.user] - Người thực hiện
 * @param {string} [params.ipAddress] - IP client
 */
export function batchPayTrips({
  tripIds = [],
  customerName = null,
  paymentDate = null,
  paymentNote = '',
  paymentMethod = 'BANK_TRANSFER',
  user = null,
  ipAddress = null
}) {
  if (!Array.isArray(tripIds) || tripIds.length === 0) {
    throw new Error('Vui lòng chọn ít nhất 1 chuyến xe để thanh toán');
  }

  const today = getVietnamTodayIso();
  const effectiveDate = paymentDate ?? today;
  if (!isValidCalendarDate(effectiveDate) || effectiveDate !== effectiveDate.trim()) throw Error('Ngày khách trả tiền không hợp lệ');
  if (effectiveDate > today) throw Error('Ngày khách trả tiền không được ở tương lai');
  const now = new Date().toISOString();

  // Tra cứu toàn bộ chuyến trong danh sách
  const placeholders = tripIds.map(() => '?').join(',');
  const trips = db.prepare(`SELECT * FROM trips WHERE id IN (${placeholders})`).all(...tripIds);

  if (trips.length !== tripIds.length) {
    throw new Error(`Một số chuyến xe không tìm thấy trong hệ thống (${trips.length}/${tripIds.length})`);
  }

  // Kiểm tra khóa sổ kỳ kế toán
  const lockedTrips = trips.filter(t => t.is_locked === 1 || isPeriodLocked(t.trip_date));
  if (lockedTrips.length > 0) {
    const lockedCodes = lockedTrips.map(t => `${t.trip_code} (${t.trip_date})`).join(', ');
    throw new Error(`Không thể thanh toán do có chuyến nằm trong kỳ đã KHÓA SỔ: ${lockedCodes}`);
  }

  // Trạng thái thu khách nằm ở customer_payment_status trên bảng công nợ (lớp phủ director_records),
  // không phải eir_paid_status (đó là trạng thái thanh toán tiền phơi).
  // Cuốc đã thu / tươi / đối trừ, hoặc có khoản đối trừ, không được thu gộp để khỏi ghi đè số đã có.
  const ledger = new Map(listEntity('trips').map(r => [String(r.id), r]));
  const blocked = [];
  for (const t of trips) {
    const row = ledger.get(String(t.id));
    if (!row) blocked.push(`${t.trip_code}: không có trên bảng công nợ`);
    else if (['DA_TT', 'TUOI', 'DOI_TRU'].includes(row.customer_payment_status)) blocked.push(`${t.trip_code}: đã ở trạng thái ${row.customer_payment_status}`);
    else if (toIntVnd(row.offset_amount) > 0) blocked.push(`${t.trip_code}: có khoản đối trừ, cần sửa từng cuốc`);
  }
  if (blocked.length > 0) {
    throw new Error(`Không thể thanh toán gộp: ${blocked.join('; ')}`);
  }

  // Tổng tiền thu đợt này = phần cước gốc còn thiếu của từng cuốc (khách không trả VAT)
  const totalAmount = trips.reduce((sum, t) => {
    const row = ledger.get(String(t.id));
    return sum + Math.max(0, toIntVnd(row.cuoc_goc) - toIntVnd(row.received_amount));
  }, 0);

  // Tạo ID định danh cho đợt thanh toán bảng kê
  const batchId = uuidv4();
  const batchCode = `BATCH-${effectiveDate.replace(/-/g, '')}-${Date.now().toString().slice(-4)}`;

  // Thực thi cập nhật lô trong Database Transaction
  const batchReason = `Thanh toán gộp ${batchCode} theo ${paymentNote || 'bảng kê định kỳ'}`;
  const executeBatch = db.transaction(() => {
    // saveEntity: đặt DA_TT, received_amount = cước gốc, đồng bộ bảng trips, kiểm khóa sổ, ghi lịch sử.
    for (const t of trips) {
      const row = ledger.get(String(t.id));
      saveEntity('trips', row.id, { customer_payment_status: 'DA_TT', customer_paid_date: effectiveDate }, row._version, user, batchReason);
    }
    const updateStmt = db.prepare('UPDATE trips SET status = ?, updated_at = ? WHERE id = ?');
    for (const t of trips) {
      updateStmt.run(TRIP_STATUSES.PAID, now, t.id);
    }

    // Ghi Audit Log cho cả lô thanh toán
    recordAuditLog({
      userId: user?.userId || user?.id,
      username: user?.username || 'SYSTEM',
      action: AUDIT_ACTIONS.BATCH_PAYMENT,
      tableName: 'trips',
      recordId: batchId,
      oldValues: trips.map(t => ({
        id: t.id,
        trip_code: t.trip_code,
        status: t.status,
        customer_payment_status: ledger.get(String(t.id)).customer_payment_status,
        received_amount: ledger.get(String(t.id)).received_amount,
        customer_paid_date: ledger.get(String(t.id)).customer_paid_date,
        trip_revenue: t.trip_revenue
      })),
      newValues: {
        batch_id: batchId,
        batch_code: batchCode,
        trip_count: trips.length,
        total_amount: totalAmount,
        customer_name: customerName || (trips[0]?.customer_name ?? 'Nhiều KH'),
        payment_date: effectiveDate,
        payment_method: paymentMethod,
        payment_note: paymentNote,
        trip_ids: tripIds,
        applied_status: TRIP_STATUSES.PAID,
        applied_customer_payment_status: 'DA_TT'
      },
      reason: `Thanh toán gộp ${trips.length} chuyến [${customerName || trips[0]?.customer_name || 'Bảng Kê'}] theo ${paymentNote || 'Bảng kê định kỳ'} - Tổng tiền: ${totalAmount.toLocaleString('vi-VN')}₫`,
      ipAddress
    });
  });

  executeBatch();

  // Phát tín hiệu cập nhật P&L Real-time SSE
  broadcastPLUpdate('BATCH_PAYMENT_COMPLETED', {
    trigger: 'BATCH_PAYMENT',
    batchId,
    batchCode,
    tripCount: trips.length,
    totalAmount,
    customerName: customerName || trips[0]?.customer_name,
    reason: `Thanh toán gộp bảng kê ${trips.length} chuyến (${totalAmount.toLocaleString('vi-VN')}₫)`
  });

  return {
    batch_id: batchId,
    batch_code: batchCode,
    trip_count: trips.length,
    total_amount: totalAmount,
    paid_trip_ids: tripIds,
    customer_name: customerName || trips[0]?.customer_name,
    payment_date: effectiveDate,
    payment_note: paymentNote,
    payment_method: paymentMethod
  };
}

/**
 * Nhập nhiều cuốc xe đồng thời trong một giao dịch an toàn (Batch Trip Creation)
 */
export function createBatchTrips({ trips, tripsData, user, ipAddress = null }) {
  const data = trips || tripsData;
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Danh sách cuốc xe trống');
  }

  const results = {
    total: data.length,
    inserted: 0,
    failed: 0,
    trips: [],
    errors: []
  };

  db.exec('BEGIN TRANSACTION;');
  try {
    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      try {
        if (!row.trip_date) throw new Error('Thiếu ngày chạy xe');
        if (!row.customer_name && !row.customer_id) throw new Error('Thiếu tên khách hàng / chủ hàng');

        // Kiểm tra đối chiếu chống trùng lặp cuốc
        const plate = row.vehicle_plate || '';
        const cust = row.customer_name || '';
        const cont = (row.container_number || '').trim().toUpperCase();

        let checkQuery = 'SELECT id, trip_code FROM trips WHERE trip_date = ? AND vehicle_plate = ? AND customer_name = ?';
        const checkParams = [row.trip_date, plate, cust];

        if (cont) {
          checkQuery = `
            SELECT t.id, t.trip_code 
            FROM trips t
            LEFT JOIN containers c ON t.id = c.trip_id
            WHERE t.trip_date = ? AND t.vehicle_plate = ? AND t.customer_name = ? AND c.container_number = ?
          `;
          checkParams.push(cont);
        }

        const existing = db.prepare(checkQuery).get(...checkParams);

        if (existing && !row.allow_duplicate) {
          results.failed++;
          results.errors.push({
            index: i,
            row,
            reason: `Cuốc có khả năng trùng với ${existing.trip_code} (Cùng ngày ${row.trip_date}, xe ${plate}, khách ${cust}${cont ? ', cont ' + cont : ''})`
          });
          continue;
        }

        const created = createTrip({
          tripData: { ...row, source_type: row.source_type || 'BATCH' },
          user,
          ipAddress
        });
        results.inserted++;
        results.trips.push(created);
      } catch (rowErr) {
        if (rowErr.status === 423) throw rowErr;
        results.failed++;
        results.errors.push({ index: i, row, reason: rowErr.message });
      }
    }
    if(results.failed){db.exec('ROLLBACK;');results.inserted=0;results.trips=[];results.rolled_back=true;return results;}
    db.exec('COMMIT;');
  } catch (txErr) {
    db.exec('ROLLBACK;');
    throw txErr;
  }

  if (results.inserted > 0) {
    broadcastPLUpdate('TRIP_CREATED', {
      trigger: 'BATCH_TRIP_CREATED',
      reason: `Nhập nhiều cuốc: Đã thêm ${results.inserted} cuốc xe`
    });
  }

  return results;
}


