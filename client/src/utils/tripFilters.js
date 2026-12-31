import { calculateTripFinancials, toIntVnd } from './tripFinancials.js';

// Helper bỏ dấu tiếng Việt để tìm kiếm thông minh
export function removeVietnameseTones(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

// Helper lọc chuyến dùng chung cho cả đếm nút xem nhanh và danh sách hiển thị
export function filterTripsByCriteria(
  trips,
  { vehicleFilter = 'ALL', statusFilter = 'ALL', warningFilter = 'ALL', searchTerm = '' } = {}
) {
  const normSearch = removeVietnameseTones(searchTerm);

  return trips.filter((t) => {
    // A. Lọc phương tiện / xe ngoài
    if (vehicleFilter !== 'ALL') {
      if (vehicleFilter === 'INTERNAL_ALL') {
        if (t.is_subcontractor) return false;
      } else if (vehicleFilter === 'NGOAI' || vehicleFilter === 'SUBCONTRACTOR_ALL') {
        if (!t.is_subcontractor) return false;
      } else {
        // Lọc theo biển số hoặc nhà xe cụ thể (khử ký tự đặc biệt để '15H12345' khớp '15H-123.45')
        const cleanTarget = String(vehicleFilter).toUpperCase().replace(/[^A-Z0-9]/g, '');
        const cleanPlate = String(t.vehicle_plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const normSub = removeVietnameseTones(t.subcontractor_name || '');
        const normTarget = removeVietnameseTones(vehicleFilter);

        const plateMatch = cleanPlate.includes(cleanTarget);
        const subMatch = normSub.includes(normTarget);

        if (!plateMatch && !subMatch) return false;
      }
    }

    // B. Lọc trạng thái thanh toán (đọc từ cờ chuẩn)
    if (statusFilter !== 'ALL') {
      if (statusFilter === 'OFFSET' && !t.is_offset) return false;
      if (statusFilter === 'TUOI' && !t.is_tuoi) return false;
      if (statusFilter === 'PAID' && !t.is_customer_paid) return false;
      if (statusFilter === 'UNPAID' && (t.is_customer_paid || t.is_offset)) return false;
    }

    // C. Lọc cảnh báo nghiệp vụ
    if (warningFilter !== 'ALL') {
      if (warningFilter === 'MISSING_FUEL' && !t.is_fuel_price_missing) return false;
      if (warningFilter === 'MISSING_CONT' && String(t.container_number || '').trim() !== '') return false;
      if (warningFilter === 'GROUP' && !t.is_grouped) return false;
    }

    // D. Tìm kiếm tiếng Việt thông minh (Luôn tìm trên ID thật từ API, tìm theo STT riêng)
    if (normSearch) {
      const normClean = normSearch.replace(/[^a-z0-9]/g, '');

      // 1. Luôn tìm trên ID/mã chuyến thực tế từ API (ví dụ 't1-2026-003', 't1-2026-064')
      const realId = String(t.id || '').toLowerCase();
      const realIdClean = realId.replace(/[^a-z0-9]/g, '');
      const idMatch =
        realId.includes(normSearch) ||
        (normClean.length >= 3 && realIdClean.includes(normClean));

      // 2. Tìm theo STT nguồn là khả năng bổ sung riêng, không tự dựng ID giả từ STT
      let sttMatch = false;
      if (t.stt !== undefined && t.stt !== null) {
        const sttStr = String(t.stt);
        sttMatch =
          normSearch === `stt ${sttStr}` ||
          normSearch === `stt:${sttStr}` ||
          normSearch === `#${sttStr}` ||
          normSearch === `cuoc ${sttStr}` ||
          normSearch === `chuyen ${sttStr}` ||
          (normSearch === sttStr && normSearch.length <= 2);
      }

      const custName = removeVietnameseTones(t.customer_name);
      const routeName = removeVietnameseTones(t.route_name);
      const vehPlate = removeVietnameseTones(t.vehicle_plate);
      const vehPlateClean = vehPlate.replace(/[^a-z0-9]/g, '');
      const subName = removeVietnameseTones(t.subcontractor_name);
      const contNum = removeVietnameseTones(t.container_number);
      const contNumClean = contNum.replace(/[^a-z0-9]/g, '');
      const contSize = removeVietnameseTones(t.container_size);
      const driverName = removeVietnameseTones(t.driver_name);

      const match =
        idMatch ||
        sttMatch ||
        custName.includes(normSearch) ||
        routeName.includes(normSearch) ||
        vehPlate.includes(normSearch) ||
        (normClean && vehPlateClean.includes(normClean)) ||
        subName.includes(normSearch) ||
        contNum.includes(normSearch) ||
        (normClean && contNumClean.includes(normClean)) ||
        contSize.includes(normSearch) ||
        driverName.includes(normSearch);

      if (!match) return false;
    }

    return true;
  });
}

/**
 * Hàm ánh xạ dữ liệu chuẩn dùng chung cho lọc, hiển thị, tính tiền và sắp xếp.
 * Tuân thủ nghiêm ngặt hợp đồng dữ liệu từ /api/v1/business/trips và /api/v1/business/groups.
 */
export function mapTripData(raw = {}, groupsMap = new Map()) {
  const isSubcontractor = Boolean(raw.is_subcontractor);
  const isInternal = !isSubcontractor;
  const vehiclePlate = String(raw.vehicle_plate || raw.bks_raw || '').trim();
  const subcontractorName = String(raw.subcontractor_name || '').trim();

  // Dầu cấp theo lít và đơn giá theo ngày chạy
  const fuelLiters = Math.max(0, Number(raw.dau_liters ?? raw.fuel_liters ?? 0));
  const fuelUnitPrice = raw.fuel_unit_price !== undefined && raw.fuel_unit_price !== null && raw.fuel_unit_price !== ''
    ? Number(raw.fuel_unit_price)
    : null;
  const fuelCost = raw.tien_dau ?? raw.fuel_cost ?? (fuelUnitPrice ? Math.round(fuelLiters * fuelUnitPrice) : 0);
  const isFuelPriceMissing = Boolean(fuelLiters > 0 && !fuelUnitPrice && (raw.is_fuel_price_missing ?? true));

  // Nhóm ô gộp chi phí dùng chung
  const isGrouped = Boolean(raw.is_grouped || raw.group_id);
  const groupId = raw.group_id || raw.group_key || null;
  const group = groupId ? groupsMap.get(groupId) : null;
  const allocationStatus = raw.allocation_status || (group ? group.allocation_mode : (isGrouped ? 'UNALLOCATED' : 'SINGLE'));
  const isUnallocatedGroup = isGrouped && (allocationStatus === 'UNALLOCATED');

  // Chi phí phát sinh / chi phí khác
  const otherCosts = toIntVnd(raw.other_costs || raw.phat_sinh || 0);

  // Trạng thái thanh toán chuẩn từ các cờ API
  const isOffset = Boolean(
    raw.is_offset ||
    raw.customer_payment_status === 'DOI_TRU' ||
    String(raw.payment_status_p || '').toUpperCase().includes('ĐỐI TRỪ')
  );
  const paymentStatus = String(raw.customer_payment_status || raw.payment_timing_q || '').trim().toUpperCase();
  const isTuoi = !isOffset && paymentStatus !== 'X' && Boolean(raw.is_tuoi || ['TUOI', 'TƯƠI'].includes(paymentStatus));
  const isPaid = !isOffset && paymentStatus !== 'X' && Boolean(
    raw.is_customer_paid ||
    isTuoi ||
    paymentStatus === 'DA_TT' ||
    String(raw.payment_status_p || '').toUpperCase().includes('ĐÃ THANH TOÁN') ||
    String(raw.payment_status_p || '').toUpperCase().includes('ĐÃ TT')
  );

  // Tính toán tài chính chuẩn xác 7 chỉ số
  const fin = calculateTripFinancials({
    baseFare: raw.cuoc_goc ?? raw.cuoc_vao ?? raw.base_revenue ?? 0,
    subcontractorCost: raw.cuoc_ra ?? raw.subcontractor_cost ?? 0,
    tollFee: raw.tien_duong ?? raw.toll_fee ?? 0,
    liftOnFee: raw.lift_on_fee ?? raw.phi_nang ?? 0,
    liftOffFee: raw.lift_off_fee ?? raw.phi_ha ?? 0,
    legacyPortFee: raw.port_fee ?? 0,
    fuelLiters: fuelLiters,
    fuelUnitPrice: fuelUnitPrice,
    parkingFee: raw.parking_fee ?? 0,
    handlingFee: raw.handling_fee ?? 0,
    mealAllowance: raw.meal_allowance ?? 0,
    otherCosts: otherCosts,
    allocatedGroupCost: isGrouped ? (raw.allocated_shared_cost ?? null) : null,
    isUnallocatedGroup: isUnallocatedGroup,
    is_grouped: isGrouped,
    group_id: groupId,
  });

  return {
    ...raw,
    is_subcontractor: isSubcontractor,
    is_internal_vehicle: isInternal,
    vehicle_plate: vehiclePlate,
    subcontractor_name: subcontractorName,
    dau_liters: fuelLiters,
    fuel_liters: fuelLiters,
    fuel_unit_price: fuelUnitPrice,
    fuel_cost: fuelCost,
    is_fuel_price_missing: isFuelPriceMissing,
    is_grouped: isGrouped,
    group_id: groupId,
    group: group,
    allocation_status: allocationStatus,
    is_unallocated_group: isUnallocatedGroup,
    other_costs: otherCosts,
    phat_sinh: otherCosts,
    is_customer_paid: isPaid,
    is_offset: isOffset,
    is_tuoi: isTuoi,
    financials: fin,
  };
}
