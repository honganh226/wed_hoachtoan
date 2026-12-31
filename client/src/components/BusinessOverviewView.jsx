import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import {
  Search, AlertCircle, X, Loader2, RefreshCw, Fuel, Clock, Truck, Wallet,
  Receipt, TrendingUp, User, ChevronRight, BarChart3
} from 'lucide-react';
import { formatVnd, profitColor, signedVnd } from '../data/unifiedBusinessData.js';
import { filterTripsByCriteria, mapTripData } from '../utils/tripFilters.js';
import YearChart from './overview/YearChart.jsx';
import HouseFleet, { TruckSummary } from './overview/HouseFleet.jsx';
import {
  fetchBusinessOverviewApi,
  fetchBusinessTripsApi,
  fetchBusinessGroupsApi,
  fetchEirRemindersApi,
  fetchBusinessDebtsApi,
  fetchFleetVehiclesApi
} from '../services/api.js';
import { computeAggregateMetrics, computeTripFinancials, getTripAccountingMonth, withAllocatedCosts } from '../utils/tripFinancials.js';
import TripDetailDrawer from './TripDetailDrawer.jsx';
import FuelPriceManagementModal from './FuelPriceManagementModal.jsx';
import PhoiRefundModal from './PhoiRefundModal.jsx';
import { useModalEscape } from '../hooks/useModalEscape.js';
import { useReportPeriod } from '../utils/useReportPeriod.js';
import { getYearPeriodRange } from '../utils/reportYear.js';
import { todayInVietnam } from '../utils/businessDate.js';

function payableDue(payables) {
  return payables?.total_due ?? payables?.balance_due ?? payables?.total_remaining;
}

function periodKey(filter, start, end, year) {
  if (filter === 'range') return `range:${start}_${end}`;
  if (filter === 'single_day') return 'single_day:' + start;
  return `${year}:${filter}`;
}

// Chuyến tạo trên web có mã rất dài; chỉ hiện phần đầu cho dễ đọc.
const shortTripId = id => String(id ?? '').length > 24 ? String(id).slice(0, 8) : id;

const viDate = iso => String(iso || '').split('-').reverse().join('/');

export default function BusinessOverviewView({
  onNavigateTab,
  onAssistantContext,
  assistantFocus,
  onAssistantFocusConsumed
}) {
  const [tripsData, setTripsData] = useState([]);
  const [groupsData, setGroupsData] = useState([]);
  const [alertVehicles, setAlertVehicles] = useState([]);
  const [debtsData, setDebtsData] = useState(null);
  const [debtsLoading, setDebtsLoading] = useState(false);
  const [debtsError, setDebtsError] = useState(null);
  const [eirReminders, setEirReminders] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);
  const loadRequestRef = useRef(0);
  const debtsRequestRef = useRef(0);

  // 1. BỘ LỌC TOÀN TRANG: THỜI GIAN & PHẠM VI (SCOPE)
  const { year, years, setYear, dateFilter, setDateFilter } = useReportPeriod(tripsData);
  // Năm chỉ đổi kỳ khi đang chọn tháng/quý; kỳ khác thì đổi năm không phải tải lại công nợ
  const periodYear = /^(month|q)_/.test(dateFilter) ? year : '';
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');
  const [scopeFilter, setScopeFilter] = useState('ALL'); // 'ALL' | 'XE_NHA' | 'THUE_NGOAI'
  const scopeLabel = scopeFilter === 'ALL' ? 'Tất cả' : scopeFilter === 'XE_NHA' ? 'Xe nhà' : 'Thuê ngoài';
  const periodLabel = dateFilter.startsWith('month_') ? `Tháng ${Number(dateFilter.slice(6))}/${year}`
    : dateFilter.startsWith('q_') ? `Quý ${dateFilter.slice(2)}/${year}`
    : dateFilter === 'single_day' ? `Ngày ${viDate(rangeStart) || 'chưa chọn'}`
    : dateFilter === 'range' ? `${viDate(rangeStart) || 'Đầu kỳ'} – ${viDate(rangeEnd) || 'Cuối kỳ'}`
    : 'Tất cả các năm';

  const periodRef = useRef(null);
  periodRef.current = { dateFilter, rangeStart, rangeEnd, year: periodYear };

  // 2. KHUNG CHI TIẾT TẠI CHỖ (DRAWER NỘI BỘ VÀ CHUYẾN XE)
  const [drawer, setActiveDrawer] = useState(null);
  const [drawerSearch, setDrawerSearch] = useState('');
  const [selectedTrip, setSelectedTrip] = useState(null);
  const previousFocusRef = useRef(null);
  const drawerDialogRef = useRef(null);

  const [fuelModalOpen, setFuelModalOpen] = useState(false);
  const [phoiModalTarget, setPhoiModalTarget] = useState(null);
  const isFirstMountDebts = useRef(true);

  // Khóa định danh kỳ hiện tại để tránh race-condition và không bao giờ hiển thị công nợ kỳ cũ
  const currentPeriodKey = useMemo(
    () => periodKey(dateFilter, rangeStart, rangeEnd, periodYear),
    [dateFilter, rangeStart, rangeEnd, periodYear]
  );

  // Chuyển đổi bộ lọc thời gian thành khoảng ngày hợp lệ cho API
  const getPeriodRange = useCallback((filterKey, start, end, reportYear) => {
    if (filterKey === 'all') return {};
    if (filterKey === 'single_day') return { start_date: start, end_date: start };
    if (filterKey === 'range') {
      if (start && end) return { start_date: start, end_date: end };
      return {};
    }
    return getYearPeriodRange(filterKey, reportYear);
  }, []);

  // Tải dữ liệu công nợ theo đúng kỳ đang chọn
  const fetchDebtsForPeriod = useCallback(async (filterKey, start, end, reportYear) => {
    const requestId = ++debtsRequestRef.current;
    if ((filterKey === 'range' && (!start || !end)) || (filterKey === 'single_day' && !start)) {
      setDebtsLoading(false);
      setDebtsError(null);
      return;
    }
    const targetPeriodKey = periodKey(filterKey, start, end, reportYear);
    try {
      setDebtsLoading(true);
      setDebtsError(null);
      const range = getPeriodRange(filterKey, start, end, reportYear);
      const debtsRes = await fetchBusinessDebtsApi(range);
      if (requestId !== debtsRequestRef.current) return;
      if (debtsRes?.success && debtsRes.data?.receivables?.total_due != null && payableDue(debtsRes.data?.payables) != null) {
        setDebtsData({ ...debtsRes.data, _periodKey: targetPeriodKey });
        setDebtsError(null);
      } else {
        setDebtsError(debtsRes?.error?.message || (typeof debtsRes?.error === 'string' && debtsRes.error) || 'Chưa tải được công nợ');
      }
    } catch (e) {
      if (requestId !== debtsRequestRef.current) return;
      setDebtsError(e.message || 'Không thể kết nối máy chủ để tải công nợ');
    } finally {
      if (requestId === debtsRequestRef.current) setDebtsLoading(false);
    }
  }, [getPeriodRange]);

  // Thử lại tải công nợ theo kỳ hiện tại
  const reloadDebts = useCallback(() => {
    return fetchDebtsForPeriod(dateFilter, rangeStart, rangeEnd, periodYear);
  }, [fetchDebtsForPeriod, dateFilter, rangeStart, rangeEnd, periodYear]);

  // Keep the report mounted during realtime/polling refreshes. Only the first load blocks the view.
  const loadData = useCallback(async () => {
    const requestId = ++loadRequestRef.current;
    const period = periodRef.current;
    if (!hasLoadedRef.current) setLoading(true);
    else setRefreshing(true);
    setLoadError(null);
    try {
      const [ovRes, trRes, grRes, remRes, fleetRes] = await Promise.all([
        fetchBusinessOverviewApi({ period: 'month' }),
        fetchBusinessTripsApi(),
        fetchBusinessGroupsApi(),
        fetchEirRemindersApi().catch(() => ({ success: false })),
        fetchFleetVehiclesApi().catch(() => null),
        fetchDebtsForPeriod(period.dateFilter, period.rangeStart, period.rangeEnd, period.year)
      ]);
      if (requestId !== loadRequestRef.current) return;
      if (ovRes.success && trRes.success && grRes.success) {
        const vehicles = fleetRes?.data?.vehicles;
        setAlertVehicles(fleetRes?.success && Array.isArray(vehicles) ? vehicles.filter(v => v.hasAlert) : []);
        setTripsData(trRes.data.trips || []);
        setGroupsData(grRes.data || []);
        setEirReminders(remRes.success ? remRes.data : null);
        hasLoadedRef.current = true;
      } else {
        setLoadError(ovRes.error || trRes.error || grRes.error || 'Lỗi lấy dữ liệu kinh doanh.');
      }
    } catch (e) {
      if (requestId === loadRequestRef.current) setLoadError('Chưa cập nhật được dữ liệu. Vui lòng kiểm tra mạng và thử lại.');
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [fetchDebtsForPeriod]);

  useEffect(() => {
    loadData();
    return () => { loadRequestRef.current++; debtsRequestRef.current++; };
  }, [loadData]);

  // Đồng bộ tải lại công nợ khi người dùng chuyển đổi kỳ lọc thời gian
  useEffect(() => {
    if (isFirstMountDebts.current) {
      isFirstMountDebts.current = false;
      return;
    }
    fetchDebtsForPeriod(dateFilter, rangeStart, rangeEnd, periodYear);
  }, [dateFilter, rangeStart, rangeEnd, periodYear, fetchDebtsForPeriod]);

  // Kiểm tra dữ liệu công nợ có thuộc đúng kỳ đang xem hay không
  const isDebtsCurrent = useMemo(() => {
    return Boolean(
      debtsData &&
      debtsData._periodKey === currentPeriodKey
    );
  }, [debtsData, currentPeriodKey]);

  const needsDates = (dateFilter === 'range' && (!rangeStart || !rangeEnd))
    || (dateFilter === 'single_day' && !rangeStart);
  const effectiveDebts = !needsDates && isDebtsCurrent ? debtsData : null;

  // Lắng nghe thay đổi dữ liệu từ các cửa sổ khác
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') loadData();
    };
    window.addEventListener('business-data-changed', refresh);
    const timer = setInterval(refresh, 45000);
    return () => {
      window.removeEventListener('business-data-changed', refresh);
      clearInterval(timer);
    };
  }, [loadData]);

  // Tích hợp trợ lý AI Focus
  useEffect(() => {
    if (!assistantFocus || !tripsData.length) return;
    const trip = tripsData.find((r) => r.id === assistantFocus.id);
    if (trip) {
      const p = assistantFocus.period;
      if (p?.all) setDateFilter('all');
      else if (p?.startDate) {
        setRangeStart(p.startDate);
        setRangeEnd(p.endDate);
        setDateFilter('range');
      }
      setSelectedTrip(trip);
      onAssistantFocusConsumed?.();
    }
  }, [assistantFocus?.nonce, tripsData, onAssistantFocusConsumed, setDateFilter]);

  // Cập nhật ngữ cảnh cho Trợ lý AI
  useEffect(() => {
    const range = getPeriodRange(dateFilter, rangeStart, rangeEnd, year);
    const period = dateFilter === 'all' ? { all: true, label: periodLabel } : {
      startDate: range.start_date, endDate: range.end_date, label: periodLabel,
      kind: dateFilter === 'single_day' ? 'day' : dateFilter.startsWith('q_') ? 'quarter' : dateFilter === 'range' ? 'range' : 'month'
    };
    const entity = selectedTrip
      ? { kind: 'trip', value: selectedTrip.id }
      : null;
    onAssistantContext?.({ period, scope: scopeFilter, entity });
  }, [dateFilter, rangeStart, rangeEnd, year, getPeriodRange, periodLabel, scopeFilter, selectedTrip, onAssistantContext]);

  useModalEscape(Boolean(drawer) && !selectedTrip && !phoiModalTarget, () => closeDrawer());
  useEffect(() => {
    if (drawer) drawerDialogRef.current?.focus();
  }, [drawer]);

  const openDrawer = (drawerConfig, triggerEl = null) => {
    if (!drawer) previousFocusRef.current = triggerEl || document.activeElement;
    setDrawerSearch('');
    setActiveDrawer(drawerConfig);
  };

  const closeDrawer = () => {
    setActiveDrawer(null);
    setDrawerSearch('');
    if (previousFocusRef.current && typeof previousFocusRef.current.focus === 'function') {
      setTimeout(() => {
        try {
          previousFocusRef.current.focus();
        } catch (_) {}
      }, 50);
    }
  };

  // 1. Tập cuốc theo bộ lọc ngày (ưu tiên tháng hạch toán theo sheet chuẩn)
  const scopedTrips = useMemo(() => {
    return tripsData.filter((trip) => {
      if (
        dateFilter === 'range' &&
        ((rangeStart && trip.trip_date < rangeStart) || (rangeEnd && trip.trip_date > rangeEnd))
      )
        return false;
      if (dateFilter === 'all') return true;
      if (dateFilter === 'single_day') return Boolean(rangeStart) && trip.trip_date === rangeStart;
      if (dateFilter.startsWith('q_')) {
        const month = getTripAccountingMonth(trip);
        return month.startsWith(`${year}-`) && Math.ceil(Number(month.slice(5)) / 3) === Number(dateFilter.slice(2));
      }
      if (dateFilter.startsWith('month_')) {
        const m = dateFilter.slice(6);
        return getTripAccountingMonth(trip) === `${year}-${m}`;
      }
      return true;
    });
  }, [tripsData, dateFilter, rangeStart, rangeEnd, year]);

  const inScope = useCallback(t => {
    if (scopeFilter === 'XE_NHA') return !t.is_subcontractor;
    if (scopeFilter === 'THUE_NGOAI') return Boolean(t.is_subcontractor);
    return true;
  }, [scopeFilter]);
  const effectiveTrips = useMemo(() => scopedTrips.filter(inScope), [scopedTrips, inScope]);
  const chartTrips = useMemo(() => tripsData.filter(inScope), [tripsData, inScope]);

  // 3. Tính toán 7 chỉ tiêu tài chính chuẩn hóa cho effectiveTrips
  const metrics = useMemo(() => {
    let totalCuocGoc = 0;
    let totalVat8 = 0;
    let totalCuocCoVat = 0;
    let totalKhoanTru17 = 0;
    let totalCuocSauTru17 = 0;
    let totalChiPhiCongTy = 0;
    let totalToll = 0;
    let totalCuocRa = 0;
    let totalPhatSinh = 0;
    let totalPhiNang = 0;
    let totalPhiHa = 0;
    let totalFuelLiters = 0;
    let totalTienDau = 0;
    let missingFuelPriceTrips = 0;
    let totalPhoiTraHo = 0;
    let totalPhoiConPhaiThu = 0;

    effectiveTrips.forEach((trip) => {
      const t = withAllocatedCosts(trip);
      const f = computeTripFinancials({
        base_revenue: t.cuoc_goc ?? t.base_revenue ?? t.cuoc_vao ?? 0,
        lift_on_fee: t.phi_nang ?? t.lift_on_fee ?? 0,
        lift_off_fee: t.phi_ha ?? t.lift_off_fee ?? 0,
        port_fee: t.port_fee ?? 0,
        fuel_liters: t.dau_liters ?? t.dau_lit ?? t.fuel_liters ?? 0,
        fuel_unit_price: t.don_gia_dau ?? t.fuel_unit_price ?? null,
        fuel_cost: t.tien_dau ?? t.fuel_cost ?? null,
        toll_fee: t.tien_duong ?? t.toll_fee ?? 0,
        subcontractor_cost: t.cuoc_ra ?? t.subcontractor_cost ?? 0,
        other_costs: t.phat_sinh ?? t.other_costs ?? 0,
        phoi_advance_amount: t.phoi_tra_ho ?? t.phoi_advance_amount ?? 0,
        phoi_refunded_amount: t.phoi_da_hoan ?? t.phoi_refunded_amount ?? 0
      });

      totalCuocGoc += f.cuoc_goc;
      totalVat8 += f.vat_amount;
      totalCuocCoVat += f.cuoc_co_vat;
      totalKhoanTru17 += f.khoan_tru_17;
      totalCuocSauTru17 += f.cuoc_sau_tru_17;
      totalChiPhiCongTy += f.chi_phi_cong_ty;
      totalToll += f.tien_duong;
      totalCuocRa += f.cuoc_ngoai;
      totalPhatSinh += f.chi_phi_khac;
      totalPhiNang += f.phi_nang;
      totalPhiHa += f.phi_ha;
      totalFuelLiters += f.fuel_liters;
      totalTienDau += f.fuel_cost;
      if (f.is_fuel_price_missing) missingFuelPriceTrips += 1;
      totalPhoiTraHo += Number(t.phoi_total_advance ?? t.phoi_tra_ho ?? t.phoi_advance_amount ?? 0);
      totalPhoiConPhaiThu += Number(t.phoi_balance_due ?? t.phoi_con_phai_thu ?? 0);
    });

    const totalChenhLechSauTru17 = totalCuocSauTru17 - totalChiPhiCongTy;

    // Số hành trình
    let journeyCount = effectiveTrips.length;
    if (effectiveTrips.length > 0) {
      const singleCount = effectiveTrips.filter((t) => !t.is_grouped).length;
      const groupCount = new Set(effectiveTrips.filter((t) => t.is_grouped).map((t) => t.group_id)).size;
      journeyCount = singleCount + groupCount;
    }

    return {
      completedCount: effectiveTrips.length,
      journeyCount,
      totalCuocGoc,
      totalVat8,
      totalCuocCoVat,
      totalKhoanTru17,
      totalCuocSauTru17,
      totalChiPhiCongTy,
      totalChenhLechSauTru17,
      totalToll,
      totalCuocRa,
      totalPhatSinh,
      totalPhiNang,
      totalPhiHa,
      totalFuelLiters,
      totalTienDau,
      missingFuelPriceTrips,
      totalPhoiTraHo,
      totalPhoiConPhaiThu
    };
  }, [effectiveTrips]);

  // 4. Hiệu quả Đội xe nhà (Danh mục thực tế từ tập cuốc đang xem - Dynamic Fleet)
  const houseTrucks = useMemo(() => {
    const platesSet = new Set();
    scopedTrips
      .filter((t) => !t.is_subcontractor)
      .forEach((t) => {
        const p = String(t.vehicle_plate || t.so_xe || '').trim();
        if (p && p !== 'Xe ngoài' && p !== 'ĐÃ TT' && p !== 'MẸ ĐÃ TT') {
          platesSet.add(p);
        }
      });
    const housePlates = Array.from(platesSet).sort();

    return housePlates.map((plate) => {
      const trips = scopedTrips.filter(
        (t) => !t.is_subcontractor && String(t.vehicle_plate || t.so_xe || '').trim() === plate
      );
      const m = computeAggregateMetrics(trips);
      return {
        plate,
        trip_count: trips.length,
        cuoc_goc: m.totalCuocGoc,
        cuoc_sau_tru_17: m.totalCuocSauTru17,
        toll: m.totalToll,
        phat_sinh: m.totalPhatSinh,
        phi_nang: m.totalPhiNang,
        phi_ha: m.totalPhiHa,
        fuel_liters: m.totalFuelLiters,
        fuel_cost: m.totalTienDau,
        total_cost: m.totalChiPhiCongTy,
        diff: m.totalChenhLechSauTru17,
        trips
      };
    });
  }, [scopedTrips]);

  const houseTrucksTotal = useMemo(() => {
    return houseTrucks.reduce(
      (acc, cur) => {
        acc.trip_count += cur.trip_count;
        acc.cuoc_goc += cur.cuoc_goc;
        acc.cuoc_sau_tru_17 += cur.cuoc_sau_tru_17;
        acc.toll += cur.toll;
        acc.phat_sinh += cur.phat_sinh;
        acc.phi_nang += cur.phi_nang;
        acc.phi_ha += cur.phi_ha;
        acc.fuel_liters += cur.fuel_liters;
        acc.fuel_cost += cur.fuel_cost;
        acc.total_cost += cur.total_cost;
        acc.diff += cur.diff;
        return acc;
      },
      {
        trip_count: 0,
        cuoc_goc: 0,
        cuoc_sau_tru_17: 0,
        toll: 0,
        phat_sinh: 0,
        phi_nang: 0,
        phi_ha: 0,
        fuel_liters: 0,
        fuel_cost: 0,
        total_cost: 0,
        diff: 0
      }
    );
  }, [houseTrucks]);

  // 5. Danh sách các nhà xe đối tác thuê ngoài (Đọc từ API công nợ theo kỳ, không tự suy từ cờ cuốc xe)
  const subcontractorPartners = useMemo(() => {
    const map = new Map();
    const payableMap = new Map();
    const payables = effectiveDebts?.payables;
    const partners = payables?.subcontractors || payables?.subcontractor_payables;
    const hasPayablesData = Array.isArray(partners);

    if (hasPayablesData) {
      partners.forEach((s) => {
        payableMap.set(s.subcontractor_name || s.name, s);
      });
    }

    scopedTrips
      .filter((t) => t.is_subcontractor)
      .forEach((t) => {
        let name = t.subcontractor_name || t.vehicle_plate || 'Xe ngoài';
        if (name === 'ĐÃ TT' || name === 'MẸ ĐÃ TT') {
          name = t.vehicle_plate || 'Xe ngoài';
        }
        if (!map.has(name)) {
          const apiSub = payableMap.get(name);
          map.set(name, {
            name,
            trip_count: 0,
            cuoc_goc: 0,
            cuoc_sau_tru_17: 0,
            total_payable: 0,
            total_paid: hasPayablesData ? (apiSub ? Number(apiSub.total_paid || 0) : 0) : null,
            balance_due: hasPayablesData
              ? (apiSub ? Number(apiSub.balance_due ?? apiSub.total_remaining ?? 0) : 0)
              : null,
            has_api_debt: Boolean(apiSub),
            trips: []
          });
        }
        const item = map.get(name);
        item.trip_count += 1;
        const f = computeTripFinancials({
          base_revenue: t.cuoc_goc ?? t.base_revenue ?? t.cuoc_vao ?? 0,
          subcontractor_cost: t.cuoc_ra ?? t.subcontractor_cost ?? 0
        });
        item.cuoc_goc += f.cuoc_goc;
        item.cuoc_sau_tru_17 += f.cuoc_sau_tru_17;
        item.total_payable += f.cuoc_ngoai;
        item.trips.push(t);
      });

    return Array.from(map.values())
      .map((item) => {
        if (!hasPayablesData) {
          return {
            ...item,
            status: 'UNKNOWN',
            statusLabel: 'Chưa xác định — chưa tải được công nợ'
          };
        }

        let status = 'CHUA_TRA';
        let statusLabel = 'Chưa trả';
        if (item.total_payable > 0) {
          if (item.balance_due === 0 && item.total_paid > 0) {
            status = 'DA_TAT_TOAN';
            statusLabel = 'Đã tất toán';
          } else if (item.total_paid > 0 && item.balance_due > 0) {
            status = 'TRA_MOT_PHAN';
            statusLabel = 'Trả một phần';
          } else {
            status = 'CHUA_TRA';
            statusLabel = 'Chưa trả';
          }
        } else {
          status = 'KHONG_PHAT_SINH';
          statusLabel = 'Không phát sinh';
        }
        return {
          ...item,
          status,
          statusLabel
        };
      })
      .sort((a, b) => (b.balance_due ?? 0) - (a.balance_due ?? 0) || b.total_payable - a.total_payable);
  }, [scopedTrips, effectiveDebts]);

  const fuelTripsList = useMemo(() => effectiveTrips
    .filter(t => (t.dau_liters || t.dau_lit || t.fuel_liters || 0) > 0)
    .sort((a, b) => (b.dau_liters || 0) - (a.dau_liters || 0)), [effectiveTrips]);

  // Ánh xạ như màn Chuyến xe để lọc, giữ nguyên dữ liệu gốc cho các phép tính tiền.
  const work = useMemo(() => {
    const groups = new Map(groupsData.filter(g => g.group_key).map(g => [g.group_key, g]));
    const trips = effectiveTrips.map(t => mapTripData(t, groups));
    const pending = new Map();
    for (const t of trips) {
      if (!t.group_id || (t.allocation_status && !t.is_unallocated_group)) continue;
      if (!pending.has(t.group_id)) pending.set(t.group_id, []);
      pending.get(t.group_id).push(t);
    }
    const plates = new Set(trips.filter(t => !t.is_subcontractor).map(t => String(t.vehicle_plate || t.so_xe || '').trim()));
    return {
      UNPAID: filterTripsByCriteria(trips, { statusFilter: 'UNPAID' }),
      MISSING_CONT: filterTripsByCriteria(trips, { warningFilter: 'MISSING_CONT' }),
      MISSING_FUEL: filterTripsByCriteria(trips, { warningFilter: 'MISSING_FUEL' }),
      OFFSET: filterTripsByCriteria(trips, { statusFilter: 'OFFSET' }),
      vehicles: alertVehicles.filter(v => v.plate_number && plates.has(String(v.plate_number).trim())),
      pending
    };
  }, [effectiveTrips, groupsData, alertVehicles]);

  const advances = useMemo(() => {
    if (!eirReminders) return [];
    const trips = new Map(effectiveTrips.map(t => [String(t.id), t]));
    const found = new Map();
    for (const list of [eirReminders.overdue, eirReminders.due_today, eirReminders.upcoming,
      eirReminders.no_due_date || eirReminders.unscheduled, eirReminders.completed_recent]) {
      for (const advance of list || []) {
        const trip = trips.get(String(advance.trip_id));
        if (trip && advance.id && !found.has(advance.id)) found.set(advance.id, { trip, advance });
      }
    }
    return [...found.values()];
  }, [effectiveTrips, eirReminders]);

  // Giữ ngăn đang mở và đọc lại số liệu sau khi đồng bộ nền.
  const activeDrawer = useMemo(() => {
    if (!drawer) return null;
    switch (drawer.type) {
      case 'TRIPS':
      case 'REVENUE_BREAKDOWN':
        return { ...drawer, trips: effectiveTrips };
      case 'WORK_TRIPS':
        return { ...drawer, trips: work[drawer.filter] };
      case 'VEHICLE_TRIPS': {
        const truck = drawer.plate ? houseTrucks.find(t => t.plate === drawer.plate) : houseTrucksTotal;
        return { ...drawer, truck, trips: drawer.plate ? truck?.trips || [] : houseTrucks.flatMap(t => t.trips) };
      }
      case 'SUBCONTRACTORS_LIST':
        return { ...drawer, partners: subcontractorPartners };
      case 'PARTNER_TRIPS':
        return { ...drawer, trips: subcontractorPartners.find(p => p.name === drawer.name)?.trips || [] };
      case 'FUEL_TRIPS':
        return { ...drawer, trips: fuelTripsList };
      case 'GROUP_DETAIL': {
        const trips = work.pending.get(drawer.groupKey) || [];
        return { ...drawer, trips, group: trips[0]?.group };
      }
      default:
        return drawer;
    }
  }, [drawer, effectiveTrips, work, houseTrucks, houseTrucksTotal, subcontractorPartners, fuelTripsList]);

  // Đồng bộ selectedTrip khi dữ liệu chuyến được tải lại ngầm
  useEffect(() => {
    if (!selectedTrip || !tripsData.length) return;
    const fresh = tripsData.find((t) => String(t.id) === String(selectedTrip.id));
    if (fresh && fresh !== selectedTrip) {
      setSelectedTrip(fresh);
    }
  }, [tripsData, selectedTrip]);

  // Lọc danh sách trong Drawer hiện tại
  const filteredDrawerTrips = useMemo(() => {
    if (!activeDrawer?.trips) return [];
    if (!drawerSearch.trim()) return activeDrawer.trips;
    const q = drawerSearch.toLowerCase();
    return activeDrawer.trips.filter(
      (t) =>
        (t.id && String(t.id).toLowerCase().includes(q)) ||
        (t.trip_code && String(t.trip_code).toLowerCase().includes(q)) ||
        (t.customer_name && t.customer_name.toLowerCase().includes(q)) ||
        (t.vehicle_plate && t.vehicle_plate.toLowerCase().includes(q)) ||
        (t.subcontractor_name && t.subcontractor_name.toLowerCase().includes(q)) ||
        (t.container_number && t.container_number.toLowerCase().includes(q)) ||
        (t.route_name && t.route_name.toLowerCase().includes(q))
    );
  }, [activeDrawer, drawerSearch]);

  const filteredDrawerPartners = useMemo(() => {
    if (!activeDrawer?.partners) return [];
    if (!drawerSearch.trim()) return activeDrawer.partners;
    const q = drawerSearch.toLowerCase();
    return activeDrawer.partners.filter((p) => p.name.toLowerCase().includes(q));
  }, [activeDrawer, drawerSearch]);

  if (loading && !hasLoadedRef.current) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-16 flex flex-col items-center justify-center space-y-4 text-center">
        <Loader2 className="w-9 h-9 text-slate-800 animate-spin" />
        <div className="text-sm font-semibold text-slate-800">
          Đang tải dữ liệu kinh doanh và báo cáo điều hành...
        </div>
        <div className="text-xs text-slate-500">
          Chuẩn hóa cước gốc chưa VAT • VAT 8% • Khoản trừ nội bộ 17% • Tách nâng/hạ • Tiền dầu theo ngày
        </div>
      </div>
    );
  }

  if (loadError && !hasLoadedRef.current) {
    return (
      <div className="max-w-2xl mx-auto my-12 p-6 bg-white border border-rose-200 rounded-2xl shadow-sm text-center space-y-4">
        <AlertCircle className="w-10 h-10 text-rose-500 mx-auto" />
        <h3 className="text-base font-bold text-slate-900">Không thể tải dữ liệu kinh doanh</h3>
        <p className="text-xs text-slate-600">{loadError}</p>
        <button
          onClick={loadData}
          className="inline-flex items-center space-x-2 min-h-[44px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl shadow-sm transition-colors cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Thử lại</span>
        </button>
      </div>
    );
  }

  const fareDue = effectiveDebts?.receivables?.total_due;
  const payable = payableDue(effectiveDebts?.payables);
  const offset = effectiveDebts?.receivables?.total_offset;
  const unavailable = needsDates ? 'Chọn đủ ngày' : debtsError ? 'Chưa tải được' : 'Đang tải…';
  const debtValue = value => value == null ? unavailable : formatVnd(value);
  const openDebts = () => onNavigateTab('debts');
  const openGroup = groupKey => openDrawer({ type: 'GROUP_DETAIL', groupKey, title: `Nhóm ${groupKey}` });
  const tasks = [
    { filter: 'UNPAID', label: 'chuyến chưa thu' },
    { filter: 'MISSING_CONT', label: 'chuyến thiếu số cont' },
    { filter: 'MISSING_FUEL', label: 'chuyến chưa có giá dầu' },
    { count: work.vehicles.length, label: 'xe sắp hoặc đã quá hạn giấy tờ',
      action: () => openDrawer({ type: 'VEHICLES', title: 'Giấy tờ xe cần gia hạn' }) },
    { count: work.pending.size, label: 'nhóm chi phí gộp chưa phân bổ',
      action: () => work.pending.size === 1 ? openGroup(work.pending.keys().next().value)
        : openDrawer({ type: 'GROUPS', title: 'Nhóm chi phí gộp chưa phân bổ' }) },
    { filter: 'OFFSET', label: 'khoản đối trừ', count: scopeFilter === 'ALL' && offset != null
        ? (offset > 0 ? formatVnd(offset) : 0) : work.OFFSET.length,
      action: !work.OFFSET.length ? openDebts : undefined }
  ].filter(task => task.count ?? work[task.filter].length);

  const debtStatus = needsDates ? 'Chọn đủ ngày để xem công nợ.'
    : debtsError ? `${debtsError}${effectiveDebts ? ' Đang giữ số liệu gần nhất của kỳ này.' : ''}`
    : debtsLoading || !effectiveDebts ? (effectiveDebts ? 'Đang cập nhật công nợ, hiện giữ số cũ.' : 'Đang tải công nợ…')
    : '';

  return (
    <div className="ha-overview" data-testid="business-overview-content">
      <h1 className="sr-only">Tổng quan kinh doanh</h1>
      <div className="ov-filters">
        <label>Năm
          <select value={year} onChange={e => setYear(e.target.value)}>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <label>Kỳ
          <select value={dateFilter} onChange={e => {
            if (e.target.value === 'single_day' && !rangeStart) setRangeStart(todayInVietnam());
            setDateFilter(e.target.value);
          }}>
            <option value="all">Tất cả các năm</option>
            {[1, 2, 3, 4].map(q => <option key={q} value={`q_${q}`}>Quý {q}</option>)}
            {Array.from({ length: 12 }, (_, i) => {
              const m = String(12 - i).padStart(2, '0');
              return <option key={m} value={`month_${m}`}>Tháng {m}</option>;
            })}
            <option value="single_day">Một ngày</option>
            <option value="range">Khoảng ngày</option>
          </select>
        </label>
        <label>Phạm vi
          <select value={scopeFilter} onChange={e => setScopeFilter(e.target.value)}>
            <option value="ALL">Tất cả</option>
            <option value="XE_NHA">Xe nhà</option>
            <option value="THUE_NGOAI">Thuê ngoài</option>
          </select>
        </label>
        {(dateFilter === 'range' || dateFilter === 'single_day') && (
          <div className="ov-dates">
            <label>{dateFilter === 'range' ? 'Từ ngày' : 'Ngày'}
              <input type="date" value={rangeStart} onChange={e => setRangeStart(e.target.value)} />
            </label>
            {dateFilter === 'range' && (
              <label>Đến ngày
                <input type="date" value={rangeEnd} onChange={e => setRangeEnd(e.target.value)} />
              </label>
            )}
          </div>
        )}
        <div className="ov-tools">
          <small aria-live="polite">{periodLabel} · {scopeLabel}</small>
          <button onClick={() => setFuelModalOpen(true)} title="Giá dầu theo ngày">
            <Fuel size={18} /> Giá dầu
          </button>
          <button onClick={loadData} title="Làm mới dữ liệu" aria-label="Làm mới dữ liệu"
            aria-busy={refreshing || debtsLoading} disabled={refreshing}>
            <RefreshCw size={17} className={refreshing || debtsLoading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>
      {loadError && (
        <div role="status" className="ov-notice">{loadError} Đang giữ số liệu của lần tải thành công gần nhất.</div>
      )}

      <div className="ov-stats">
        <button className="ov-panel" onClick={() => openDrawer({ type: 'REVENUE_BREAKDOWN', title: 'Đối chiếu cước gốc' })}>
          <span><i><Wallet /></i>Cước gốc</span>
          <strong>{formatVnd(metrics.totalCuocGoc)}</strong>
          <small><span data-testid="kpi-completed-trips">{metrics.completedCount}</span> chuyến</small>
        </button>
        <button className="ov-panel" onClick={() => openDrawer({ type: 'COST_BREAKDOWN', title: 'Chi phí ghi nhận' })}>
          <span><i className="orange"><Receipt /></i>Chi phí ghi nhận</span>
          <strong data-testid="kpi-company-cost">{formatVnd(metrics.totalChiPhiCongTy)}</strong>
          {metrics.missingFuelPriceTrips > 0 && <small>Chưa tính dầu ở {metrics.missingFuelPriceTrips} chuyến</small>}
        </button>
        <button className="ov-panel" onClick={() => openDrawer({ type: 'PROFIT_EXPLAINER', title: 'Chênh lệch tạm tính' })}>
          <span><i className="teal"><TrendingUp /></i>Chênh lệch tạm tính</span>
          <strong data-testid="kpi-net-profit" className={metrics.totalChenhLechSauTru17 < 0 ? 'ov-loss' : 'ov-gain'}>
            {signedVnd(metrics.totalChenhLechSauTru17)}
          </strong>
          <small>Sau trừ 17%, chưa trừ lương</small>
        </button>
        <button className="ov-panel" onClick={openDebts}>
          <span><i className="purple"><Clock /></i>Còn phải thu cước gốc</span>
          <strong>{debtValue(fareDue)}</strong>
          {effectiveDebts && (debtsError || debtsLoading) ? <small>Đang giữ số cũ</small>
            : scopeFilter !== 'ALL' && <small>Tính cho cả công ty</small>}
        </button>
      </div>

      <div className="ov-middle">
        <section className="ov-panel ov-tasks">
          <h2>Cần xử lý</h2>
          {!tasks.length && <p>Không có việc cần xử lý</p>}
          {tasks.map(({ label, action, filter, count }) => (
            <div key={label}>
              <b>{count ?? work[filter].length}</b>
              <span>{label}</span>
              <button aria-label={`Xem ${label}`} onClick={action || (() =>
                openDrawer({ type: 'WORK_TRIPS', title: label[0].toUpperCase() + label.slice(1), filter }))}>
                Xem <ChevronRight size={16} />
              </button>
            </div>
          ))}
        </section>
        <YearChart trips={chartTrips} year={year} />
      </div>

      <section className="ov-panel">
        <h2>Công nợ</h2>
        {scopeFilter !== 'ALL' && (
          <p className="text-sm text-slate-500">Khách nợ và phải trả nhà xe tính cho cả công ty; tiền phơi tính theo phạm vi {scopeLabel.toLowerCase()}.</p>
        )}
        {debtStatus && (
          <div role="status" className="ov-notice">
            {debtStatus}
            {debtsError && !needsDates && <button onClick={reloadDebts}>Thử lại</button>}
          </div>
        )}
        <div id="overview-debts-grid" className="ov-debts">
          <button onClick={openDebts}>
            <span><i><User /></i>Khách nợ cước</span>
            <strong>{debtValue(fareDue)}</strong>
          </button>
          <button onClick={() => openDrawer({ type: 'PHOI', title: 'Tiền phơi trả hộ' })}>
            <span><i className="teal"><Receipt /></i>Tiền phơi trả hộ</span>
            <strong>{formatVnd(metrics.totalPhoiConPhaiThu)}</strong>
          </button>
          <button onClick={() => openDrawer({ type: 'SUBCONTRACTORS_LIST', title: 'Phải trả nhà xe' })}>
            <span><i className="orange"><Truck /></i>Phải trả nhà xe</span>
            <strong>{debtValue(payable)}</strong>
          </button>
        </div>
      </section>

      <HouseFleet trucks={houseTrucks} total={houseTrucksTotal} onOpen={(truck, target) =>
        openDrawer({ type: 'VEHICLE_TRIPS', plate: truck.plate,
          title: truck.plate ? `Chuyến xe ${truck.plate}` : 'Chuyến của đội xe nhà' }, target)} />
      <div className="ov-end">
        <button className="ha-primary" onClick={() => { onNavigateTab('financial_report'); window.scrollTo(0, 0); }}>
          <BarChart3 size={20} /> Xem báo cáo đầy đủ
        </button>
      </div>

      {/* DRAWER NỘI BỘ MỞ CHI TIẾT TẠI CHỖ (HỖ TRỢ ESCAPE VÀ HOÀN FOCUS) */}
      {/* ============================================================ */}
      {activeDrawer && (
        <div
          className="ov-drawer fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-sm transition-opacity animate-fade-in"
          onClick={closeDrawer}
        >
          <div
            ref={drawerDialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={activeDrawer.title}
            className="w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col overflow-hidden animate-drawer-slide"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header Drawer */}
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base font-bold text-slate-900 leading-tight">
                  {activeDrawer.title}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{periodLabel}</p>
              </div>
              <button
                type="button"
                onClick={closeDrawer}
                className="p-1.5 text-slate-400 hover:text-slate-700 bg-white hover:bg-slate-100 rounded-lg border border-slate-200 transition-colors cursor-pointer"
                aria-label="Đóng ngăn kéo"
              >
                <X size={18} />
              </button>
            </div>

            {/* Thanh tìm kiếm nhanh bên trong drawer nếu có danh sách */}
            {(activeDrawer.trips || activeDrawer.partners) && (
              <div className="p-3 bg-white border-b border-slate-100 shrink-0">
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={drawerSearch}
                    onChange={(e) => setDrawerSearch(e.target.value)}
                    placeholder="Tìm theo mã cuốc, đối tác, xe, cont, tuyến..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-400"
                  />
                </div>
              </div>
            )}

            {/* Body Drawer */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {activeDrawer.type === 'VEHICLES' && work.vehicles.map(v => (
                <div key={v.id || v.plate_number} className="ov-entry">
                  <strong>{v.plate_number} {v.driver_name}</strong>
                  {[['Đăng kiểm', v.inspectionAlert], ['Bảo hiểm', v.insuranceAlert], ['Bằng lái', v.licenseAlert]]
                    .map(([label, alert]) => alert?.date && (
                      <p key={label} className={['red', 'yellow'].includes(alert.color) ? 'ov-loss' : undefined}>
                        {label} · {alert.date} · {alert.label}
                      </p>
                    ))}
                </div>
              ))}
              {activeDrawer.type === 'GROUPS' && Array.from(work.pending, ([key, trips]) => (
                <button key={key} className="ov-link" onClick={() => openGroup(key)}>
                  {key} · {trips.length} chuyến <ChevronRight size={16} />
                </button>
              ))}
              {activeDrawer.type === 'PHOI' && (
                <>
                  <p>Đã trả hộ <b>{formatVnd(metrics.totalPhoiTraHo)}</b> · Còn phải thu <b>{formatVnd(metrics.totalPhoiConPhaiThu)}</b></p>
                  {!eirReminders && <p role="alert">Chưa tải được danh sách tiền phơi. <button onClick={loadData}>Thử lại</button></p>}
                  {eirReminders && !advances.length && <p>Không có khoản nhắc hoàn phơi trong phạm vi này.</p>}
                  {advances.map(({ trip, advance }) => (
                    <div className="ov-entry" key={advance.id}>
                      <strong>{[trip.customer_name, trip.trip_date?.split('-').reverse().join('/'), trip.route_name].filter(Boolean).join(' · ')}</strong>
                      <p>{advance.reminder_label || advance.due_date || 'Chưa hẹn ngày'}
                        {' · '}Còn thu <b>{debtValue(advance.balance_due ?? advance.remaining_amount)}</b></p>
                      <div className="flex flex-wrap gap-3">
                        <button className="ov-link" onClick={() => setPhoiModalTarget({ trip, advance, mode: 'REFUND' })}>Ghi hoàn tiền</button>
                        <button className="ov-link" onClick={() => setPhoiModalTarget({ trip, advance, mode: 'SCHEDULE' })}>Hẹn ngày</button>
                      </div>
                    </div>
                  ))}
                  <button className="ov-link" onClick={() => onNavigateTab('debts', 'phoi')}>Theo dõi thu hồi phơi</button>
                </>
              )}
              {activeDrawer.type === 'SUBCONTRACTORS_LIST' && debtStatus && <p role="status">{debtStatus}</p>}
              {activeDrawer.truck && <TruckSummary truck={activeDrawer.truck} />}
              {/* LOẠI 1: DANH SÁCH CUỐC XE (TRIPS / VEHICLE_TRIPS / FUEL_TRIPS) */}
              {(activeDrawer.type === 'TRIPS' ||
                activeDrawer.type === 'WORK_TRIPS' ||
                activeDrawer.type === 'VEHICLE_TRIPS' ||
                activeDrawer.type === 'FUEL_TRIPS' ||
                activeDrawer.type === 'PARTNER_TRIPS') && (
                <div className="space-y-3">
                  <div className="text-xs text-slate-500">
                    Đang hiển thị <strong>{filteredDrawerTrips.length}</strong> cuốc. Bấm vào cuốc để xem đối chiếu tài chính:
                  </div>
                  <p className="mb-1 text-xs text-slate-500 md:hidden">Vuốt ngang bảng để xem các cột bên phải.</p>
                  <div className="border border-slate-200 rounded-xl ha-table-scroll" tabIndex={0} role="region" aria-label="Bảng dữ liệu, có thể cuộn ngang">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold text-xs">
                          <th className="py-2.5 px-3">Mã cuốc</th>
                          <th className="py-2.5 px-3">Ngày</th>
                          <th className="py-2.5 px-3">Khách hàng</th>
                          <th className="py-2.5 px-3 text-right">Cước gốc</th>
                          <th className="py-2.5 px-3 text-right">Sau trừ 17%</th>
                          {activeDrawer.type === 'FUEL_TRIPS' && (
                            <th className="py-2.5 px-3 text-center">Dầu (Lít)</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredDrawerTrips.map((trip) => {
                          const t = withAllocatedCosts(trip);
                          const f = computeTripFinancials({
                            base_revenue: t.cuoc_goc ?? t.base_revenue ?? t.cuoc_vao ?? 0,
                            toll_fee: t.tien_duong ?? t.toll_fee ?? 0,
                            subcontractor_cost: t.cuoc_ra ?? t.subcontractor_cost ?? 0,
                            other_costs: t.phat_sinh ?? t.other_costs ?? 0,
                            fuel_liters: t.dau_liters ?? t.dau_lit ?? t.fuel_liters ?? 0
                          });

                          return (
                            <tr
                              key={t.id}
                              onClick={() => setSelectedTrip(trip)}
                              tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.click(); }}
                              className="hover:bg-slate-50 cursor-pointer transition-colors"
                              title="Bấm để mở chi tiết cuốc xe"
                            >
                              <td className="py-2 px-3 font-mono font-bold text-slate-900">
                                {shortTripId(t.id)}
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-500">
                                {t.trip_date || t.raw_date}
                              </td>
                              <td className="py-2 px-3 text-slate-800 font-medium truncate max-w-[150px]">
                                {t.customer_name}
                              </td>
                              <td className="py-2 px-3 text-right font-mono text-slate-700">
                                {formatVnd(f.cuoc_goc)}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-semibold text-blue-700">
                                {formatVnd(f.cuoc_sau_tru_17)}
                              </td>
                              {activeDrawer.type === 'FUEL_TRIPS' && (
                                <td className="py-2 px-3 text-center font-mono font-bold text-sky-700">
                                  {f.fuel_liters} L
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* LOẠI 2: ĐỐI CHIẾU CƯỚC VẬN TẢI (REVENUE_BREAKDOWN) */}
              {activeDrawer.type === 'REVENUE_BREAKDOWN' && (
                <div className="space-y-4">
                  <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2 text-xs">
                    <div className="font-bold text-blue-900 text-sm">
                      Tổng cước sau trừ 17%: <b data-testid="kpi-revenue-after-deduction">{formatVnd(metrics.totalCuocSauTru17)}</b>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-2 text-slate-700 pt-1">
                      <div>1. Cước vào gốc chưa VAT: <b>{formatVnd(metrics.totalCuocGoc)}</b></div>
                      <div>2. VAT 8% tính thêm: <b>+{formatVnd(metrics.totalVat8)}</b></div>
                      <div>3. Cước có VAT (×1,08): <b>{formatVnd(metrics.totalCuocCoVat)}</b></div>
                      <div>4. Khoản trừ 17%: <b className="text-rose-700">−{formatVnd(metrics.totalKhoanTru17)}</b></div>
                    </div>
                  </div>

                  <button className="ov-link" onClick={() => openDrawer({ type: 'TRIPS', title: 'Danh sách chuyến xe' })}>
                    Xem {metrics.completedCount} chuyến · {metrics.journeyCount} hành trình
                  </button>
                  <p className="mb-1 text-xs text-slate-500 md:hidden">Vuốt ngang bảng để xem các cột bên phải.</p>
                  <div className="border border-slate-200 rounded-xl ha-table-scroll" tabIndex={0} role="region" aria-label="Bảng dữ liệu, có thể cuộn ngang">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold text-xs">
                          <th className="py-2.5 px-3">Mã cuốc</th>
                          <th className="py-2.5 px-3">Khách hàng</th>
                          <th className="py-2.5 px-3 text-right">Cước gốc</th>
                          <th className="py-2.5 px-3 text-right">VAT 8%</th>
                          <th className="py-2.5 px-3 text-right">Sau trừ 17%</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredDrawerTrips.map((t) => {
                          const f = computeTripFinancials({
                            base_revenue: t.cuoc_goc ?? t.base_revenue ?? t.cuoc_vao ?? 0
                          });

                          return (
                            <tr
                              key={t.id}
                              onClick={() => setSelectedTrip(t)}
                              tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.click(); }}
                              className="hover:bg-slate-50 cursor-pointer transition-colors"
                            >
                              <td className="py-2 px-3 font-mono font-bold text-slate-900">{shortTripId(t.id)}</td>
                              <td className="py-2 px-3 text-slate-800 truncate max-w-[140px]">{t.customer_name}</td>
                              <td className="py-2 px-3 text-right font-mono text-slate-700">{formatVnd(f.cuoc_goc)}</td>
                              <td className="py-2 px-3 text-right font-mono text-slate-500">+{formatVnd(f.vat_amount)}</td>
                              <td className="py-2 px-3 text-right font-mono font-semibold text-blue-700">{formatVnd(f.cuoc_sau_tru_17)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* LOẠI 3: PHÂN RÃ CHI PHÍ THEO PHẠM VI (COST_BREAKDOWN) */}
              {activeDrawer.type === 'COST_BREAKDOWN' && (
                <div className="space-y-4 text-xs">
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
                    <div className="font-bold text-slate-900 text-sm">
                      Cơ cấu chi phí: {formatVnd(metrics.totalChiPhiCongTy)}
                    </div>
                    <div className="space-y-2">
                      <div className="flex justify-between py-1 border-b border-slate-200/60">
                        <span>1. Vé cầu đường BOT:</span>
                        <strong className="font-mono text-rose-700">{formatVnd(metrics.totalToll)}</strong>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-200/60">
                        <span>2. Cước thuê xe ngoài:</span>
                        <strong className="font-mono text-rose-700">{formatVnd(metrics.totalCuocRa)}</strong>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-200/60">
                        <span>3. Chi phí phát sinh khác:</span>
                        <strong className="font-mono text-rose-700">{formatVnd(metrics.totalPhatSinh)}</strong>
                      </div>
                      <div className="flex justify-between py-1 border-b border-slate-200/60 text-slate-500">
                        <span>4. Phí nâng / Phí hạ cảng:</span>
                        <span className="font-mono">{formatVnd(metrics.totalPhiNang + metrics.totalPhiHa)}</span>
                      </div>
                      <div className="flex justify-between py-1 text-slate-500">
                        <span>5. Tiền dầu cấp ({metrics.totalFuelLiters.toLocaleString('vi-VN')} Lít):</span>
                        <span className="font-mono">
                          {formatVnd(metrics.totalTienDau)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl text-amber-900 leading-relaxed text-xs">
                    Đội xe nhà chưa tính chi phí lương lái xe.
                    {metrics.missingFuelPriceTrips > 0 && <> Chưa tính dầu ở {metrics.missingFuelPriceTrips} chuyến.</>}
                  </div>
                  {fuelTripsList.length > 0 && (
                    <button className="ov-link" onClick={() => openDrawer({ type: 'FUEL_TRIPS', title: 'Chuyến có cấp dầu' })}>
                      Xem {fuelTripsList.length} chuyến có cấp dầu
                    </button>
                  )}
                </div>
              )}

              {/* LOẠI 4: GIẢI TRÌNH CHÊNH LỆCH & KHOẢN TRỪ 17% (PROFIT_EXPLAINER) */}
              {activeDrawer.type === 'PROFIT_EXPLAINER' && (
                <div className="space-y-4 text-xs">
                  <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-2">
                    <div className="font-bold text-emerald-950 text-sm">
                      Chênh lệch tạm tính: <span className={profitColor(metrics.totalChenhLechSauTru17)}>{signedVnd(metrics.totalChenhLechSauTru17)}</span>
                    </div>
                    <div className="text-emerald-800 leading-relaxed font-mono text-xs">
                      = Cước sau trừ 17% ({formatVnd(metrics.totalCuocSauTru17)}) − Chi phí ghi nhận ({formatVnd(metrics.totalChiPhiCongTy)})
                    </div>
                  </div>

                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                    <div className="font-bold text-slate-900">
                      Nguyên tắc tính cước đã thống nhất ngày 28/10/2026:
                    </div>
                    <ol className="list-decimal pl-4 space-y-1.5 text-slate-700 text-xs leading-relaxed">
                      <li><strong>Cước vào gốc chưa VAT:</strong> Cước gốc thỏa thuận trong bảng kê.</li>
                      <li><strong>VAT 8%:</strong> = làm tròn cước gốc × 0,08.</li>
                      <li><strong>Tổng cước có VAT:</strong> = cước_gốc + VAT_8% (nhân 1,08).</li>
                      <li><strong>Khoản trừ 17% nội bộ:</strong> = làm tròn cước có VAT × 0,17.</li>
                      <li><strong>Tổng cước sau trừ 17%:</strong> = cước_có_VAT − khoản_trừ_17% (nhân 0,83).</li>
                    </ol>
                  </div>

                  <div className="text-xs text-slate-500 leading-relaxed">
                    * Khoản trừ 17% là quy tắc quản trị nội bộ theo yêu cầu của giám đốc, không diễn giải thành thuế suất pháp lý hay lãi ròng chính thức.<br />
                    {metrics.missingFuelPriceTrips > 0 && <em>Chưa tính dầu ở {metrics.missingFuelPriceTrips} chuyến.</em>}
                  </div>
                </div>
              )}

              {/* LOẠI 5: DANH SÁCH NHÀ XE THUÊ NGOÀI (SUBCONTRACTORS_LIST) */}
              {activeDrawer.type === 'SUBCONTRACTORS_LIST' && (
                <div className="space-y-3">
                  <div className="text-xs text-slate-500">
                    Danh sách <strong>{filteredDrawerPartners.length}</strong> đối tác vận tải thuê ngoài trong kỳ:
                  </div>
                  <p className="mb-1 text-xs text-slate-500 md:hidden">Vuốt ngang bảng để xem các cột bên phải.</p>
                  <div className="border border-slate-200 rounded-xl ha-table-scroll" tabIndex={0} role="region" aria-label="Bảng dữ liệu, có thể cuộn ngang">
                    <table className="w-full text-xs text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold text-xs">
                          <th className="py-2.5 px-3">Tên đối tác xe ngoài</th>
                          <th className="py-2.5 px-3 text-center">Số cuốc</th>
                          <th className="py-2.5 px-3 text-right">Cước thuê</th>
                          <th className="py-2.5 px-3 text-right">Đã thanh toán</th>
                          <th className="py-2.5 px-3 text-right">Còn nợ</th>
                          <th className="py-2.5 px-3 text-center">Trạng thái</th>
                          <th className="py-2.5 px-3 text-center">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredDrawerPartners.map((p) => (
                          <tr key={p.name} className="hover:bg-slate-50 transition-colors">
                            <td className="py-2.5 px-3 font-semibold text-slate-900">{p.name}</td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-800">
                              {p.trip_count}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-rose-700">
                              {formatVnd(p.total_payable)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700">
                              {p.total_paid !== null ? (
                                formatVnd(p.total_paid)
                              ) : (
                                <span className="text-slate-400 font-normal italic">--</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-800">
                              {p.balance_due !== null ? (
                                formatVnd(p.balance_due)
                              ) : (
                                <span className="text-slate-400 font-normal italic">--</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              {p.status === 'UNKNOWN' ? (
                                <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600 border border-slate-200">
                                  Chưa tải công nợ
                                </span>
                              ) : (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-xs font-bold border ${
                                    p.status === 'DA_TAT_TOAN'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : p.status === 'TRA_MOT_PHAN'
                                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                                      : 'bg-rose-50 text-rose-700 border-rose-200'
                                  }`}
                                >
                                  {p.statusLabel}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  openDrawer({
                                    type: 'PARTNER_TRIPS',
                                    title: `Cuốc xe của đối tác: ${p.name}`,
                                    name: p.name
                                  })
                                }
                                className="px-2 py-0.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded text-xs font-medium transition-colors cursor-pointer"
                              >
                                Xem cuốc
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* LOẠI 6: CHI TIẾT NHÓM Ô GỘP (GROUP_DETAIL - TÍNH TOÁN ĐỘNG) */}
              {activeDrawer.type === 'GROUP_DETAIL' && (() => {
                const fin = (() => {
                  let goc = 0, vat = 0, coVat = 0, sauTru = 0;
                  (activeDrawer.trips || []).forEach((t) => {
                    const f = computeTripFinancials({ base_revenue: t.cuoc_goc ?? t.cuoc_vao ?? 0 });
                    goc += f.cuoc_goc;
                    vat += f.vat_amount;
                    coVat += f.cuoc_co_vat;
                    sauTru += f.cuoc_sau_tru_17;
                  });
                  const shared =
                    activeDrawer.group?.total_shared_money ??
                    (activeDrawer.trips || []).reduce((s, t) => s + (t.cuoc_ra || 0), 0);
                  return { goc, vat, coVat, sauTru, sharedCost: shared, margin: sauTru - shared };
                })();

                return (
                  <div className="space-y-4 text-xs">
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                      <div>Mã nhóm: <strong>{activeDrawer.groupKey}</strong></div>
                      <div>Đối tác: <strong>{activeDrawer.group?.vehicle_or_partner || 'Đối tác thuê ngoài'}</strong></div>
                      <div>Dòng nguồn: <strong>{activeDrawer.trips?.map((t) => `#${shortTripId(t.id)}`).join(' & ')}</strong></div>
                    </div>

                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="bg-slate-50 px-3 py-2 font-bold text-slate-800 border-b border-slate-200">
                        Danh sách {activeDrawer.trips?.length || 0} cuốc cấu thành nhóm
                      </div>
                      <div className="ha-table-scroll" tabIndex={0} role="region" aria-label="Danh sách cuốc, có thể cuộn ngang">
                        <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200 text-xs">
                            <th className="py-2 px-3">Mã cuốc</th>
                            <th className="py-2 px-3">Khách hàng</th>
                            <th className="py-2 px-3 text-right">Cước gốc</th>
                            <th className="py-2 px-3 text-right">Sau trừ 17%</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {filteredDrawerTrips.map((t) => {
                            const f = computeTripFinancials({
                              base_revenue: t.cuoc_goc ?? t.base_revenue ?? t.cuoc_vao ?? 0
                            });

                            return (
                              <tr
                                key={t.id}
                                onClick={() => setSelectedTrip(t)}
                                tabIndex={0} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.click(); }}
                                className="hover:bg-slate-50 cursor-pointer"
                                title="Bấm để xem chi tiết cuốc này"
                              >
                                <td className="py-2 px-3 font-mono font-bold text-slate-900">{shortTripId(t.id)}</td>
                                <td className="py-2 px-3 text-slate-800">{t.customer_name}</td>
                                <td className="py-2 px-3 text-right font-mono text-slate-700">{formatVnd(f.cuoc_goc)}</td>
                                <td className="py-2 px-3 text-right font-mono font-semibold text-blue-700">{formatVnd(f.cuoc_sau_tru_17)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      </div>
                    </div>

                    <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-2">
                      <div className="font-bold text-emerald-950 text-sm">
                        Tổng hợp tài chính cấp nhóm (Tính động từ cuốc thực tế):
                      </div>
                      <div className="space-y-1 font-mono text-xs">
                        <div className="flex justify-between">
                          <span>Tổng cước gốc nhóm:</span>
                          <strong>{formatVnd(fin.goc)}</strong>
                        </div>
                        <div className="flex justify-between">
                          <span>Tổng cước có VAT:</span>
                          <strong>{formatVnd(fin.coVat)}</strong>
                        </div>
                        <div className="flex justify-between text-blue-700">
                          <span>Tổng cước sau trừ 17%:</span>
                          <strong>{formatVnd(fin.sauTru)}</strong>
                        </div>
                        <div className="flex justify-between text-rose-700">
                          <span>Chi phí thuê ngoài dùng chung:</span>
                          <strong>{formatVnd(fin.sharedCost)}</strong>
                        </div>
                        <div className="flex justify-between pt-1 border-t border-emerald-200 text-sm font-bold text-emerald-800">
                          <span>Chênh lệch tạm tính nhóm:</span>
                          <span className={profitColor(fin.margin)}>{signedVnd(fin.margin)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-slate-500 leading-relaxed">
                      Không chia chi phí gộp cho từng chuyến khi chưa có tỷ lệ thỏa thuận.
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* DRAWER CHI TIẾT CUỐC XE (TRIP DETAIL DRAWER) */}
      {/* ============================================================ */}
      <TripDetailDrawer
        selectedTrip={selectedTrip}
        onClose={() => setSelectedTrip(null)}
        onTripUpdated={loadData}
      />

      {/* ============================================================ */}
      {/* MODAL BẢNG GIÁ DẦU THEO NGÀY */}
      {/* ============================================================ */}
      <FuelPriceManagementModal
        isOpen={fuelModalOpen}
        onClose={() => setFuelModalOpen(false)}
        onSaved={loadData}
      />

      {/* ============================================================ */}
      {/* MODAL XÁC NHẬN HOÀN TIỀN PHƠI / ĐẶT NGÀY HẸN HOÀN */}
      {/* ============================================================ */}
      <PhoiRefundModal
        isOpen={Boolean(phoiModalTarget)}
        onClose={() => setPhoiModalTarget(null)}
        trip={phoiModalTarget?.trip || null}
        advance={phoiModalTarget?.advance || null}
        initialMode={phoiModalTarget?.mode || 'REFUND'}
        onSuccess={loadData}
      />
    </div>
  );
}
