import {
  QrCode, Server, Database, ShieldCheck, Download, RefreshCw, AlertTriangle, CheckCircle2,
  HardDrive, Truck, Users, LogOut, UserCheck, Wallet, BarChart3, BookOpen, Sparkles,
  ChevronDown, MoreHorizontal, LayoutGrid, User, Plus, X
} from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { TransportBrand } from './components/LoginIllustration.jsx';
import { useModalEscape } from './hooks/useModalEscape.js';
import { 
  fetchHealth, 
  fetchBackupStats, 
  fetchBackupList, 
  triggerBackup, 
  resetDatabase,
  fetchTrips,
  getStoredUser,
  getAuthToken,
  setStoredUser,
  setAuthToken,
  fetchMeApi,
  logoutApi,
  getBackupDownloadUrl
} from './services/api.js';
import LoginModal from './components/LoginModal.jsx';
import LoginQrModal from './components/LoginQrModal.jsx';
import PeriodLockModal from './components/PeriodLockModal.jsx';
import TripCreateModal from './components/TripCreateModal.jsx';
import DataManagementView from './components/DataManagementView.jsx';
import BatchTripCreateModal from './components/BatchTripCreateModal.jsx';
import ExcelImportModal from './components/ExcelImportModal.jsx';
import ExcelSyncModal from './components/ExcelSyncModal.jsx';
import AdvanceSettlementModal from './components/AdvanceSettlementModal.jsx';
import ExpenseEntryModal from './components/ExpenseEntryModal.jsx';
import EirPhotoModal from './components/EirPhotoModal.jsx';
import DirectorDashboard from './components/DirectorDashboard.jsx';
import TimeFilterPills from './components/TimeFilterPills.jsx';
import KpiAdjustTable from './components/KpiAdjustTable.jsx';
import BatchPaymentModal from './components/BatchPaymentModal.jsx';
import PayrollView from './components/PayrollView.jsx';
import FleetVehiclesView from './components/FleetVehiclesView.jsx';
import AiChatBox from './components/AiChatBox.jsx';
import HelpCenterPage from './components/HelpCenterPage.jsx';
import AiDispatchModal from './components/AiDispatchModal.jsx';
import PwaOfflineBanner from './components/PwaOfflineBanner.jsx';
import OffsiteBackupCard from './components/OffsiteBackupCard.jsx';
import BandwidthBanner from './components/BandwidthBanner.jsx';
import BusinessOverviewView from './components/BusinessOverviewView.jsx';
import DirectorAnalyticsView, { INITIAL_ANALYTICS_STATE } from './components/DirectorAnalyticsView.jsx';
import { INITIAL_EXECUTIVE_TASKS } from './data/mockBusinessData.js';
import DirectorTasksView from './components/DirectorTasksView.jsx';
import DirectorDebtsView from './components/DirectorDebtsView.jsx';
import TripsListView from './components/TripsListView.jsx';
import CorporateFinancialReportView from './components/CorporateFinancialReportView.jsx';
import { useRealtimePL } from './hooks/useRealtimePL.js';
import { todayInVietnam } from './utils/businessDate.js';

function MainNavigation({ items, activeModule, onSelect }) {
  const [expanded, setExpanded] = useState(false);
  const more = useRef(null);
  const toggle = useRef(null);
  const overflow = items.length > 5 ? items.slice(4) : [];

  useModalEscape(expanded, () => {
    setExpanded(false);
    toggle.current?.focus();
  });
  useEffect(() => {
    if (!expanded) return;
    const dismiss = e => {
      if (!more.current?.contains(e.target)) setExpanded(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [expanded]);

  const renderItem = ({ id, label, icon: Icon }, index) => (
    <button key={id} aria-current={activeModule === id ? 'page' : undefined}
      className={overflow.length && index >= 4 ? 'ha-desktop-tab' : undefined}
      data-testid={id === 'financial_report' ? 'nav-tab-financial-report' : undefined}
      onClick={() => {
        setExpanded(false);
        onSelect(id);
        window.scrollTo(0, 0);
      }}>
      <Icon size={20} aria-hidden="true" /> {label}
    </button>
  );

  return (
    <nav data-navigation="two-level" aria-label="Điều hướng chính" className="ha-main-navigation">
      <div className="ha-primary-tabs">
        {items.map(renderItem)}
        {overflow.length > 0 && (
          <div ref={more} className="ha-more">
            <button ref={toggle} aria-expanded={expanded} aria-controls={expanded ? 'ha-extra' : undefined}
              className={overflow.some(item => item.id === activeModule) ? 'ha-selected' : undefined}
              onClick={() => setExpanded(!expanded)}>
              <MoreHorizontal size={20} /> Thêm
            </button>
            {expanded && <div id="ha-extra">{overflow.map(renderItem)}</div>}
          </div>
        )}
      </div>
    </nav>
  );
}

export default function App() {
  const [directorAnalyticsState, setDirectorAnalyticsState] = useState(INITIAL_ANALYTICS_STATE);
  const [directorTasks, setDirectorTasks] = useState(INITIAL_EXECUTIVE_TASKS);
  const [directorTaskDraft, setDirectorTaskDraft] = useState(null);
  const [health, setHealth] = useState(null);
  const [stats, setStats] = useState(null);
  const [backups, setBackups] = useState([]);
  const [sampleTrips, setSampleTrips] = useState([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [currentUser, setCurrentUser] = useState(() => getAuthToken() ? getStoredUser() : null);
  // Phân quyền vai trò cốt lõi (Gồm Giám đốc, Kế toán, Thư ký, Quản lý khu, Lái xe)
  const isDirector = currentUser?.role === 'DIRECTOR';
  const isAccountant = currentUser?.role === 'ACCOUNTANT';
  const isSecretary = currentUser?.role === 'SECRETARY';
  const isAreaManager = currentUser?.role === 'AREA_MANAGER';
  const isDriver = currentUser?.role === 'DRIVER';
  const canImportExcel = isDirector || isAccountant;
  const canCreateTrip = canImportExcel || isAreaManager;
  const roleLabel = isDriver ? 'Lái xe' : isAreaManager ? `Quản lý khu (${currentUser?.area_id || 'Tuân'})` : isSecretary ? 'Thư ký' : isAccountant ? 'Kế toán' : isDirector ? 'Giám đốc' : null;
  const canViewPL = Boolean(currentUser && (isDirector || isAccountant));

  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [isPeriodLockOpen, setIsPeriodLockOpen] = useState(false);
  const [isTripCreateOpen, setIsTripCreateOpen] = useState(false);
  const [isBatchTripCreateOpen, setIsBatchTripCreateOpen] = useState(false);
  const [isExcelImportOpen, setIsExcelImportOpen] = useState(false);
  const [useOldExcelImport, setUseOldExcelImport] = useState(false);
  const [duplicateTargetTrip, setDuplicateTargetTrip] = useState(null);
  const [isAdvanceModalOpen, setIsAdvanceModalOpen] = useState(false);
  const [targetTripForAdvance, setTargetTripForAdvance] = useState(null);
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [targetTripForExpense, setTargetTripForExpense] = useState(null);
  const [isEirModalOpen, setIsEirModalOpen] = useState(false);
  const [targetTripForEir, setTargetTripForEir] = useState(null);
  const [isBatchPaymentOpen, setIsBatchPaymentOpen] = useState(false);
  const [batchPaymentCustomer, setBatchPaymentCustomer] = useState('');
  
  const initialUrlTab = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null;
  const [activeModule, setActiveModule] = useState(() => {
    if (initialUrlTab === 'debts') return 'debts';
    if (initialUrlTab === 'trips') return 'trips';
    if (initialUrlTab === 'vehicles' || initialUrlTab === 'maintenance' || initialUrlTab === 'kpi' || initialUrlTab === 'payroll') return 'fleet';
    return 'overview';
  });
  const [subView, setSubView] = useState(() => {
    if (initialUrlTab === 'debts') return 'debts';
    if (initialUrlTab === 'trips') return 'trips';
    if (initialUrlTab === 'vehicles' || initialUrlTab === 'maintenance') return 'vehicles';
    if (initialUrlTab === 'kpi') return 'kpi';
    if (initialUrlTab === 'payroll') return 'payroll';
    return 'business_overview';
  });
  const [lastFleetView, setLastFleetView] = useState(null);
  const [lastSystemView, setLastSystemView] = useState('help');
  useEffect(() => {
    if (activeModule === 'fleet' && ['vehicles', 'kpi', 'payroll'].includes(subView)) {
      setLastFleetView(subView);
    }
    if (activeModule === 'system' && ['help', 'backup'].includes(subView)) {
      setLastSystemView(subView);
    }
  }, [activeModule, subView]);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isLoginQrOpen, setIsLoginQrOpen] = useState(false);

  const [activeTab, setActiveTab] = useState(() => {
    if (initialUrlTab === 'debts') return 'debts';
    if (initialUrlTab === 'trips') return 'trips';
    if (initialUrlTab === 'vehicles' || initialUrlTab === 'maintenance') return 'vehicles';
    if (initialUrlTab === 'kpi') return 'kpi';
    if (initialUrlTab === 'payroll') return 'payroll';
    return 'business_overview';
  });
  const [isAiChatOpen, setIsAiChatOpen] = useState(false);
  const [assistantContext,setAssistantContext]=useState({});
  const [assistantFocus,setAssistantFocus]=useState(null);
  const [businessAssistantFocus,setBusinessAssistantFocus]=useState(null);
  const [debtAssistantFocus,setDebtAssistantFocus]=useState(null);
  const [isAiDispatchOpen, setIsAiDispatchOpen] = useState(false);

  // Task 4.3: State bộ lọc chu kỳ thời gian (dùng chung cho Dashboard P&L)
  // Mặc định: MTD (đầu tháng đến hôm nay)
  const [dateFilter, setDateFilter] = useState(() => {
    const [year, month, day] = todayInVietnam().split('-');
    return {
      startDate: `${year}-${month}-01`,
      endDate: `${year}-${month}-${day}`,
      label: 'Tháng này (MTD)',
      type: 'mtd'
    };
  });

  // Hook lắng nghe Server-Sent Events (SSE) P&L Engine (Task 4.1 & Task 4.3)
  // Quản lý phiên tài khoản & chỉ kết nối SSE khi user có quyền (DIRECTOR / ACCOUNTANT)
  const { 
    data: plData, 
    loading: plLoading, 
    isConnected: isPlConnected, 
    lastEvent: plLastEvent, 
    eventCount: plEventCount, 
    lastPulseTime: plLastPulseTime,
    refresh: refreshPL, 
    triggerBroadcast: triggerPLBroadcast 
  } = useRealtimePL(dateFilter, currentUser);

  const loadData = async () => {
    const requestToken = getAuthToken();
    try {
      setErr(null);
      if (!requestToken) {
        const hRes = await fetchHealth();
        if (requestToken !== getAuthToken()) return;
        if (hRes.success) setHealth(hRes.data);
        return;
      }
      const [hRes, sRes, lRes, tRes, meRes] = await Promise.all([
        fetchHealth(),
        fetchBackupStats().catch(() => ({ success: false })),
        fetchBackupList().catch(() => ({ success: false })),
        fetchTrips(50).catch(() => ({ success: false })),
        fetchMeApi().catch(() => ({ success: false }))
      ]);
      if (requestToken !== getAuthToken()) return;
      if (hRes.success) setHealth(hRes.data);
      if (sRes.success) setStats(sRes.data);
      if (lRes.success) setBackups(lRes.data.backups || []);
      if (tRes.success) setSampleTrips(tRes.data || []);
      if (meRes.success && meRes.data?.user) {
        setCurrentUser(meRes.data.user);
        setStoredUser(meRes.data.user);
        setIsLoginOpen(false);
      }
    } catch (e) {
      setErr('Máy chủ đang khởi động hoặc kết nối tạm gián đoạn. Vui lòng thử lại sau ít phút.');
    }
  };

  useEffect(() => {
    const expired = () => {
      setIsTripCreateOpen(false);
      setDuplicateTargetTrip(null);
      setCurrentUser(null);setSampleTrips([]);setStats(null);setBackups([]);
      setIsLoginOpen(false);setErr(null);setMsg('Phiên đăng nhập đã hết hạn hoặc không còn hợp lệ. Vui lòng đăng nhập lại.');
    };
    const revalidate = () => { if (document.visibilityState === 'visible' && getAuthToken()) void fetchMeApi(); };
    window.addEventListener('auth-session-expired',expired);
    document.addEventListener('visibilitychange',revalidate);
    return () => {window.removeEventListener('auth-session-expired',expired);document.removeEventListener('visibilitychange',revalidate);};
  }, []);

  const handleLogout = async () => {
    try {
      await logoutApi();
    } catch (e) {}
    setAuthToken(null);
    setStoredUser(null);
    setCurrentUser(null);
    setIsTripCreateOpen(false);
    setDuplicateTargetTrip(null);
    setSampleTrips([]);
    setStats(null);
    setBackups([]);
    setIsLoginOpen(false);
    setMsg('Đã đăng xuất khỏi hệ thống an toàn.');
  };

  const handleAssistantNavigate = target => {
    if (!target || !['trip','trips','vehicle','driver','customer','payables','group'].includes(target.kind)) return;
    const focus={...target,nonce:Date.now()+Math.random()};
    if (['customer','payables'].includes(target.kind)) {setDebtAssistantFocus(focus);setActiveModule('debts');setActiveTab('debts');}
    else if(target.kind==='trip'){setBusinessAssistantFocus(focus);setActiveModule('overview');setSubView('business_overview');setActiveTab('business_overview');}
    else {setAssistantFocus(focus);setActiveModule('manage');setActiveTab('manage');}
  };
  const handleNavigateTab = (tab, debtKind) => {
    if (tab === 'analytics') {
      setActiveModule('analytics');
      setActiveTab('analytics');
    } else if (tab === 'tasks') {
      setActiveModule('tasks');
      setActiveTab('tasks');
    } else if (tab === 'financial_report') {
      if (!canViewPL) return;
      setActiveModule(tab);
      setSubView(tab);
      setActiveTab(tab);
    } else if (tab === 'debts') {
      if (debtKind === 'phoi') setDebtAssistantFocus({ kind: 'phoi' });
      setActiveModule('debts');
      setActiveTab('debts');
    } else if (tab === 'trips') {
      setActiveModule('trips');
      setActiveTab('trips');
    } else if (tab === 'overview' || tab === 'business_overview') {
      setActiveModule('overview');
      setSubView('business_overview');
      setActiveTab('business_overview');
    } else if (tab === 'kpi') {
      setActiveModule('fleet');
      setSubView('kpi');
      setActiveTab('kpi');
    } else if (tab === 'vehicles' || tab === 'maintenance') {
      setActiveModule('fleet');
      setSubView('vehicles');
      setActiveTab('vehicles');
    } else if (tab === 'driver_app') {
      setActiveModule('fleet');
      setSubView('vehicles');
      setActiveTab('vehicles');
    } else if (tab === 'payroll') {
      setActiveModule('fleet');
      setSubView('payroll');
      setActiveTab('payroll');
    } else {
      setActiveTab(tab);
    }
  };

  // Tự động điều chỉnh module & subView phù hợp với vai trò
  useEffect(() => {
    if (!currentUser) {
      setIsAiChatOpen(false);
      setIsUserMenuOpen(false);
      setIsLoginQrOpen(false);
      setAssistantContext({});
    }
    if (!canCreateTrip) {
      setIsTripCreateOpen(false);
      setIsBatchTripCreateOpen(false);
      setIsAiDispatchOpen(false);
      setDuplicateTargetTrip(null);
    }
    if (!canImportExcel) {
      setIsExcelImportOpen(false);
      setUseOldExcelImport(false);
      setIsBatchPaymentOpen(false);
      setBatchPaymentCustomer('');
    }
    if (!currentUser || isDriver) return;
    // Khi đổi tài khoản hoặc mở liên kết cũ, chỉ giữ màn mà vai trò mới được xem.
    if (!canViewPL && activeModule === 'fleet' && subView !== 'vehicles') {
      handleNavigateTab('vehicles');
    } else if (!isDirector && activeModule === 'system' && subView !== 'help') {
      setSubView('help');
      setActiveTab('help');
    } else if ((!canViewPL && ['overview', 'financial_report', 'analytics', 'tasks'].includes(activeModule))
      || (!isDirector && activeModule === 'manage') || (isAreaManager && activeModule === 'debts')) {
      handleNavigateTab(isSecretary ? 'debts' : isAreaManager ? 'trips' : 'overview');
    }
  }, [currentUser?.role, activeModule, subView]);

  useEffect(() => {
    loadData();
  }, []);

  const handleCreateBackup = async () => {
    if (currentUser?.role !== 'DIRECTOR') {
      setErr('Từ chối quyền truy cập (403): Thao tác sao lưu Database chỉ dành riêng cho Giám Đốc (DIRECTOR).');
      return;
    }
    try {
      setLoading(true);
      setMsg(null);
      setErr(null);
      const res = await triggerBackup();
      if (res.success) {
        setMsg(`Sao lưu thành công: ${res.data.filename} (${res.data.sizeMB} MB)`);
        await loadData();
      } else {
        setErr(res.error || 'Lỗi khi tạo backup');
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetDb = async () => {
    if (currentUser?.role !== 'DIRECTOR') {
      setErr('Từ chối quyền truy cập (403): Thao tác Reset Database chỉ dành riêng cho Giám Đốc (DIRECTOR).');
      return;
    }
    const confirmation = window.prompt(
      'CẢNH BÁO: Thao tác này sẽ xoá trắng toàn bộ dữ liệu bảng!\nNhập đúng câu sau để xác nhận:\nXAC_NHAN_XOA_TOAN_BO_DU_LIEU'
    );
    if (!confirmation) return;

    try {
      setLoading(true);
      setMsg(null);
      setErr(null);
      const res = await resetDatabase(confirmation);
      if (res.success) {
        setMsg(res.message);
        await loadData();
      } else {
        setErr(res.error || 'Reset database thất bại');
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  };

  useModalEscape(isUserMenuOpen, () => setIsUserMenuOpen(false));

  const login = (
    <LoginModal isOpen={!currentUser || isLoginOpen} currentUser={currentUser}
      notice={!currentUser ? msg || err : null}
      onClose={() => setIsLoginOpen(false)}
      onLoginSuccess={user => {
        setMsg(null);
        setCurrentUser(user);
        loadData();
      }} />
  );
  if (!currentUser) return <div className="ha-app">{login}</div>;

  const items = [
    canViewPL && { id: 'overview', label: 'Tổng quan', icon: LayoutGrid },
    canViewPL && { id: 'financial_report', label: 'Báo cáo', icon: BarChart3 },
    { id: 'trips', label: 'Chuyến xe', icon: Truck },
    (canViewPL || isSecretary) && { id: 'debts', label: 'Công nợ', icon: Wallet },
    { id: 'fleet', label: 'Đội xe & Lương', icon: Users },
    isDirector && { id: 'manage', label: 'Dữ liệu', icon: Database },
    { id: 'system', label: 'Cẩm nang', icon: BookOpen }
  ].filter(Boolean);

  const selectModule = id => {
    if (id === 'fleet') {
      const view = canViewPL ? lastFleetView || (isAccountant ? 'payroll' : 'vehicles') : 'vehicles';
      handleNavigateTab(view);
    } else if (id === 'system') {
      const backup = isDirector && lastSystemView === 'backup';
      setActiveModule(id);
      setSubView(backup ? 'backup' : 'help');
      setActiveTab(backup ? 'system' : 'help');
    } else if (id === 'manage') {
      setActiveModule(id);
      setActiveTab(id);
    } else {
      handleNavigateTab(id);
    }
  };

  return (
    <div className="ha-app min-h-screen">
      <header className="ha-app-header">
        <div className="ha-header-inner">
          <TransportBrand />
          <div className="ha-header-actions">
            {canCreateTrip && (
              <button className="ha-create" onClick={() => {
                setDuplicateTargetTrip(null);
                setIsTripCreateOpen(true);
              }}>
                <Plus size={20} /> Tạo chuyến
              </button>
            )}
            <button className="ha-assist" onClick={() => setIsAiChatOpen(true)}>
              <Sparkles size={20} /> Trợ lý
            </button>
            <div className="ha-account">
              <button className="ha-profile" aria-label={`Tài khoản ${roleLabel || currentUser.full_name}`} aria-expanded={isUserMenuOpen}
                title={currentUser.full_name} onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}>
                <span><User size={19} /></span>
                <span className="truncate">{roleLabel || currentUser.full_name}</span>
                <ChevronDown size={15} />
              </button>
              {/* Popover Đổi Vai Trò Gọn Gàng */}
              {isUserMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsUserMenuOpen(false)}></div>
                  <div className="absolute right-0 mt-2 w-64 bg-white rounded-xl shadow-xl border border-slate-200 p-2 z-50 text-xs animate-fade-in">
                    <div className="px-2 py-2 border-b border-slate-100 mb-1">
                      <div className="font-bold text-slate-900">{currentUser.full_name}</div>
                      <div className="text-xs text-slate-500 flex items-center space-x-1">
                        <span>Vai trò:</span>
                        <strong className="text-slate-700">
                          {roleLabel}
                        </strong>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <button
                        onClick={() => { setIsUserMenuOpen(false); setIsLoginOpen(true); }}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 text-slate-700 flex items-center space-x-2 font-medium"
                      >
                        <UserCheck className="w-3.5 h-3.5 text-blue-600" />
                        <span>Đổi tài khoản đăng nhập</span>
                      </button>
                      <button
                        onClick={() => { setIsUserMenuOpen(false); setIsLoginQrOpen(true); }}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 text-slate-700 flex items-center space-x-2 font-medium"
                      >
                        <QrCode className="w-3.5 h-3.5 text-slate-500" />
                        <span>Mã QR đăng nhập</span>
                      </button>
                    </div>

                    <div className="border-t border-slate-100 mt-2 pt-1">
                      <button
                        onClick={() => { setIsUserMenuOpen(false); handleLogout(); }}
                        className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-rose-50 text-rose-600 flex items-center space-x-2 font-medium"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Đăng xuất</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>
      {!isDriver && (
        <MainNavigation key={currentUser.role} items={items} activeModule={activeModule} onSelect={selectModule} />
      )}

      {/* Main Container */}
      <main className="ha-main space-y-5">
        {/* PWA Mobile Offline & Sync Banner (Chỉ hiện khi ngoại tuyến hoặc có hàng đợi chờ) */}
        <PwaOfflineBanner onDataSynced={loadData} />
        {/* Thông báo băng thông (chế độ tiết kiệm / sắp hết hạn mức tháng) */}
        <BandwidthBanner />

        {/* Banner Alert Message */}
        {msg && (
          <div className="p-3.5 rounded-xl bg-slate-900 text-white flex items-center justify-between shadow-sm animate-fade-in text-xs">
            <div className="flex items-center space-x-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{msg}</span>
            </div>
            <button onClick={() => setMsg(null)} className="min-h-[44px] min-w-[44px] text-slate-400 hover:text-white" aria-label="Đóng"><X size={18} /></button>
          </div>
        )}
        {err && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center justify-between shadow-sm animate-fade-in text-xs">
            <div className="flex items-center space-x-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{err}</span>
            </div>
            <button onClick={() => setErr(null)} className="min-h-[44px] min-w-[44px] text-rose-500 hover:text-rose-800" aria-label="Đóng"><X size={18} /></button>
          </div>
        )}

        {isDriver ? (
          <div className="max-w-md mx-auto my-12 p-6 bg-white rounded-xl border border-slate-200 shadow-sm text-center space-y-4 animate-fade-in">
            <div className="w-12 h-12 mx-auto rounded-full bg-amber-50 text-amber-600 flex items-center justify-center text-xl">
              <Truck size={24} />
            </div>
            <h3 className="text-base font-bold text-slate-800">Giao diện lái xe đã ngừng sử dụng</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Tính năng dành riêng cho lái xe đã dừng theo quyết định điều hành. Toàn bộ chuyến xe, tạm ứng và bảng kê do Quản lý khu, Kế toán và Giám đốc điều phối tập trung.
            </p>
            <button
              onClick={handleLogout}
              className="w-full py-2 px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition"
            >
              Đăng xuất
            </button>
          </div>
        ) : (
          <>
            <div className="ha-subnav" hidden={!['fleet', 'system'].includes(activeModule)}>
              {/* TẦNG 2: HÀNG TAB CON NẰM DƯỚI HÀNG TAB CHÍNH */}
              {activeModule === 'fleet' && (
                <div className="flex items-center">
                  <div className="inline-flex flex-wrap p-0.5 bg-slate-50 rounded-lg gap-1">
                    {/* Tab Con: Đội xe (Danh mục xe, tài xế phụ trách, hạn giấy tờ) */}
                    <button
                      onClick={() => { setSubView('vehicles'); setActiveTab('vehicles'); }}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all shrink-0 ${
                        subView === 'vehicles' || activeTab === 'vehicles'
                          ? 'bg-white text-slate-900 font-semibold shadow-sm border border-slate-200/80'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Đội xe
                    </button>

                    {/* Tab Con: Doanh thu & KPI (DIRECTOR & ACCOUNTANT) */}
                    {(isDirector || isAccountant) && (
                      <button
                        onClick={() => { setSubView('kpi'); setActiveTab('kpi'); }}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all shrink-0 ${
                          subView === 'kpi' || activeTab === 'kpi'
                            ? 'bg-white text-slate-900 font-semibold shadow-sm border border-slate-200/80'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        Doanh thu & KPI
                      </button>
                    )}

                    {/* Tab Con: Bảng lương (DIRECTOR & ACCOUNTANT) */}
                    {(isDirector || isAccountant) && (
                      <button
                        onClick={() => { setSubView('payroll'); setActiveTab('payroll'); }}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all shrink-0 ${
                          subView === 'payroll' || activeTab === 'payroll'
                            ? 'bg-white text-slate-900 font-semibold shadow-sm border border-slate-200/80'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        Bảng lương
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* TẦNG 2 CHO HỆ THỐNG / QUẢN TRỊ */}
              {activeModule === 'system' && (
                <div className="flex items-center">
                  <div className="inline-flex flex-wrap p-0.5 bg-slate-50 rounded-lg gap-1">
                    <button
                      onClick={() => { setSubView('help'); setActiveTab('help'); }}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all shrink-0 ${
                        subView === 'help' || activeTab === 'help'
                          ? 'bg-white text-slate-900 font-semibold shadow-sm border border-slate-200/80'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Từ điển & SOP
                    </button>
                    {isDirector && (
                      <button
                        onClick={() => { setSubView('backup'); setActiveTab('system'); }}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-all shrink-0 ${
                          subView === 'backup' || activeTab === 'system'
                            ? 'bg-white text-slate-900 font-semibold shadow-sm border border-slate-200/80'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        Sao lưu & Kỹ thuật
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {isDirector && activeTab === 'manage' && <DataManagementView assistantFocus={assistantFocus} onAssistantFocusConsumed={() => setAssistantFocus(null)} onAssistantContext={setAssistantContext} />}

            {/* PHÂN HỆ TỔNG QUAN KINH DOANH - ĐÚNG 3 PHẦN GỌN RÕ */}
            {(isDirector || isAccountant) && (activeTab === 'financial_report') && (
              <div className="space-y-5 animate-fade-in">
                <CorporateFinancialReportView />
              </div>
            )}

            {(isDirector || isAccountant) && (activeTab === 'business_overview') && (
              <div className="space-y-5">
                <BusinessOverviewView
                  assistantFocus={businessAssistantFocus}
                  onAssistantFocusConsumed={() => setBusinessAssistantFocus(null)}
                  onAssistantContext={setAssistantContext}
                  onNavigateTab={handleNavigateTab}
                />
              </div>
            )}

            {/* PHÂN HỆ PHÂN TÍCH CHUYÊN SÂU (GIÁM ĐỐC & KẾ TOÁN) */}
            {(isDirector || isAccountant) && (activeTab === 'analytics') && (
              <div className="space-y-5 animate-fade-in">
                <DirectorAnalyticsView state={directorAnalyticsState} onStateChange={setDirectorAnalyticsState}
                  onCreateTask={draft => { setDirectorTaskDraft(draft); handleNavigateTab('tasks'); }} />
              </div>
            )}

            {/* PHÂN HỆ CÔNG VIỆC GIÁM ĐỐC & GIAO VIỆC (GIÁM ĐỐC & KẾ TOÁN) */}
            {(isDirector || isAccountant) && (activeTab === 'tasks') && (
              <div className="space-y-5 animate-fade-in">
                <DirectorTasksView onNavigateTab={handleNavigateTab} tasks={directorTasks} onTasksChange={setDirectorTasks}
                  incomingDraft={directorTaskDraft} onDraftConsumed={() => setDirectorTaskDraft(null)} />
              </div>
            )}

            {/* PHÂN HỆ CÔNG NỢ DOANH NGHIỆP & TIỀN PHƠI (GIÁM ĐỐC, KẾ TOÁN & THƯ KÝ) */}
            {(isDirector || isAccountant || isSecretary) && (activeTab === 'debts') && (
              <div className="space-y-5 animate-fade-in">
                <DirectorDebtsView isSecretary={isSecretary} assistantFocus={debtAssistantFocus} onAssistantFocusConsumed={() => setDebtAssistantFocus(null)} onAssistantContext={setAssistantContext} onOpenBatchPayment={(cust) => { setBatchPaymentCustomer(cust || ""); setIsBatchPaymentOpen(true); }} />
              </div>
            )}

            {/* PHÂN HỆ 1: DASHBOARD REAL-TIME P&L (CHỈ DÀNH CHO GIÁM ĐỐC VÀ KẾ TOÁN) */}
            {(isDirector || isAccountant) && (activeTab === 'dashboard' || activeTab === 'all') && (
              <div className="space-y-5">
                {/* Task 4.3: Thanh Chuyển Đổi Đa Chu Kỳ */}
                <TimeFilterPills
                  currentFilter={dateFilter}
                  onChange={(newFilter) => setDateFilter(newFilter)}
                />

                {/* Task 4.2: Dashboard song song 2 dòng tiền */}
                <DirectorDashboard
                  plData={plData}
                  loading={plLoading}
                  isConnected={isPlConnected}
                  lastEvent={plLastEvent}
                  eventCount={plEventCount}
                  lastPulseTime={plLastPulseTime}
                  onRefresh={refreshPL}
                  onTriggerSSE={triggerPLBroadcast}
                  currentUser={currentUser}
                  trips={sampleTrips}
                  dateFilter={dateFilter}
                  onOpenBatchPayment={(cust) => {
                    setBatchPaymentCustomer(cust || '');
                    setIsBatchPaymentOpen(true);
                  }}
                  onNavigateToKpi={() => {
                    setActiveTab('kpi');
                    setSubView('kpi');
                    setActiveModule('overview');
                  }}
                />
              </div>
            )}

            {/* PHÂN HỆ KPI ĐỘNG (CHỈ DÀNH CHO GIÁM ĐỐC VÀ KẾ TOÁN) */}
            {(isDirector || isAccountant) && (activeTab === 'kpi' || activeTab === 'all') && (
              <div className="space-y-5">
                {activeTab === 'kpi' && (
                  <TimeFilterPills
                    currentFilter={dateFilter}
                    onChange={(newFilter) => setDateFilter(newFilter)}
                  />
                )}

                <KpiAdjustTable
                  dateFilter={dateFilter}
                  currentUser={currentUser}
                />
              </div>
            )}

            {/* PHÂN HỆ BẢNG LƯƠNG 3 THÀNH PHẦN (CHỈ DÀNH CHO GIÁM ĐỐC VÀ KẾ TOÁN) */}
            {(isDirector || isAccountant) && (activeTab === 'payroll' || activeTab === 'all') && (
              <div className="space-y-5">
                <PayrollView currentUser={currentUser} />
              </div>
            )}

            {/* PHÂN HỆ QUẢN LÝ ĐỘI XE & HẠN GIẤY TỜ (GIÁM ĐỐC, KẾ TOÁN, QUẢN LÝ KHU) */}
            {(activeTab === 'vehicles' || activeTab === 'maintenance' || activeTab === 'all') && (
              <div className="space-y-5">
                <FleetVehiclesView currentUser={currentUser} />
              </div>
            )}

            {/* PHÂN HỆ CẨM NANG HƯỚNG DẪN & TỪ ĐIỂN KÝ HIỆU (TẤT CẢ VAI TRÒ) */}
            {(activeTab === 'help' || activeTab === 'all') && (
              <div className="space-y-5">
                <HelpCenterPage currentUser={currentUser} />
              </div>
            )}

            {/* PHÂN HỆ HẠ TẦNG KỸ THUẬT (CHỈ GIÁM ĐỐC ĐƯỢC XEM) */}
            {isDirector && (activeTab === 'system' || activeTab === 'all') && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {/* Card 1: Backend Server */}
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-slate-200 flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Backend API Server</span>
                <h3 className="text-lg font-bold text-slate-900 mt-1">Cổng Port 5000</h3>
              </div>
              <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl">
                <Server className="w-6 h-6" />
              </div>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600 space-y-1">
              <div className="flex justify-between">
                <span>Trạng thái:</span>
                <span className="font-semibold text-emerald-600">{health?.server || 'Online'}</span>
              </div>
              <div className="flex justify-between">
                <span>Môi trường:</span>
                <span className="font-semibold capitalize">{health?.environment || 'development'}</span>
              </div>
              <div className="flex justify-between">
                <span>Phiên bản API:</span>
                <span className="font-mono">{health?.version || 'v1.0.0'}</span>
              </div>
            </div>
          </div>

          {/* Card 2: SQLite WAL & Drizzle ORM */}
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-slate-200 flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Database & ORM</span>
                <h3 className="text-lg font-bold text-slate-900 mt-1">Drizzle ORM (14 Bảng)</h3>
              </div>
              <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl">
                <Database className="w-6 h-6" />
              </div>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600 space-y-1">
              <div className="flex justify-between">
                <span>Journal Mode:</span>
                <span className="font-mono font-bold text-indigo-600">{health?.journalMode || 'WAL'}</span>
              </div>
              <div className="flex justify-between">
                <span>Tiền tệ quy chuẩn:</span>
                <span className="font-semibold text-emerald-600">Số nguyên VND</span>
              </div>
              <div className="flex justify-between">
                <span>Mã hóa ePort:</span>
                <span className="text-blue-600 font-semibold">AES-256-GCM</span>
              </div>
            </div>
          </div>

          {/* Card 3: Backup Engine Stats */}
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-slate-200 flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Hệ Thống Sao Lưu</span>
                <h3 className="text-lg font-bold text-slate-900 mt-1">VACUUM INTO</h3>
              </div>
              <div className="p-2.5 bg-amber-50 text-amber-600 rounded-xl">
                <HardDrive className="w-6 h-6" />
              </div>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600 space-y-1">
              <div className="flex justify-between">
                <span>Tổng bản lưu:</span>
                <span className="font-bold">{stats?.totalBackups || 0} / {stats?.maxBackupsKept || 10}</span>
              </div>
              <div className="flex justify-between">
                <span>Dung lượng sao lưu:</span>
                <span className="font-semibold">{stats?.totalSizeMB || 0} MB</span>
              </div>
              <div className="flex justify-between">
                <span>Cơ chế bảo vệ:</span>
                <span className="text-blue-600 font-semibold">WAL Hot-Backup</span>
              </div>
            </div>
          </div>

          {/* Card 4: Auth & RBAC Security */}
          <div className="bg-white p-5 rounded-2xl shadow-sm border border-slate-200 flex flex-col justify-between">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Hệ Thống Phân Quyền</span>
                <h3 className="text-lg font-bold text-slate-900 mt-1">JWT & Bcrypt & RBAC</h3>
              </div>
              <div className="p-2.5 bg-purple-50 text-purple-600 rounded-xl">
                <ShieldCheck className="w-6 h-6" />
              </div>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600 space-y-1">
              <div className="flex justify-between">
                <span>Đang đăng nhập:</span>
                <span className="font-semibold text-purple-700">
                  {currentUser ? currentUser.username : 'Khách (Chưa đăng nhập)'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Thời hạn Token:</span>
                <span className="font-medium text-slate-700">8 Giờ (JWT Signed)</span>
              </div>
              <div className="flex justify-between">
                <span>Chống Brute Force:</span>
                <span className="font-medium text-emerald-600">Rate Limiting Kích hoạt</span>
              </div>
            </div>
          </div>
        </div>
        )}

        {/* SECTION: DANH MỤC CHUYẾN XE (ĐỢT 2 - GIAO DIỆN CHUYÊN NGHIỆP TRÊN CẢ DESKTOP VÀ MOBILE) */}
        {(activeTab === 'trips' || activeTab === 'all') && (
          <div className="space-y-5 animate-fade-in">
            <TripsListView
              key={isAreaManager || isSecretary ? [currentUser.username, currentUser.role, currentUser.area_id, activeTab].join('/') : undefined}
              role={currentUser?.role}
              assistantFocus={assistantFocus}
              onAssistantFocusConsumed={() => setAssistantFocus(null)}
              onAssistantContext={setAssistantContext}
              onOpenExpenseModal={!isSecretary ? () => setIsExpenseModalOpen(true) : undefined}
              onOpenEirModal={!isSecretary ? () => setIsEirModalOpen(true) : undefined}
              onOpenExcelImport={canImportExcel ? () => setIsExcelImportOpen(true) : undefined}
            />
          </div>
        )}

        {/* Task 7.4 Offsite Backup (Telegram / Cloud 23h59) & Task 1.2 Action Controls - CHỈ DÀNH CHO GIÁM ĐỐC */}
        {isDirector && (activeTab === 'system' || activeTab === 'all') && (
        <div className="space-y-6">
          {/* Card Sao Lưu Offsite Hàng Đêm Telegram / Cloud (Task 7.4) */}
          <OffsiteBackupCard currentUser={currentUser} />

          <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="p-6 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 flex items-center space-x-2">
                <ShieldCheck className="w-5 h-5 text-slate-700" />
                <span>Quản Trị Cơ Sở Dữ Liệu & Bản Sao Lưu</span>
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Tạo bản sao lưu tức thì không gián đoạn đọc/ghi (VACUUM INTO), tải file .sqlite về máy hoặc khôi phục an toàn.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={loadData}
                disabled={loading}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 transition-all flex items-center space-x-1.5"
                title="Làm mới trạng thái"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                <span>Làm mới</span>
              </button>

              <button
                onClick={handleCreateBackup}
                disabled={loading}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 active:scale-95 shadow-sm shadow-blue-500/20 transition-all flex items-center space-x-1.5"
              >
                <HardDrive className="w-4 h-4" />
                <span>1-Click Sao Lưu Ngay</span>
              </button>

              <button
                onClick={handleResetDb}
                disabled={loading}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 active:scale-95 transition-all flex items-center space-x-1.5"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <span>1-Click Reset DB</span>
              </button>
            </div>
          </div>

          {/* Backup List Table */}
          <div className="p-6">
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">
              Danh sách các bản sao lưu sẵn có ({backups.length})
            </h3>
            {backups.length === 0 ? (
              <div className="text-center py-12 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50">
                <Database className="w-10 h-10 text-slate-400 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-600">Chưa có bản sao lưu nào trong thư mục backups/</p>
                <p className="text-xs text-slate-400 mt-1">Bấm nút "1-Click Sao Lưu Ngay" ở trên để tạo bản backup đầu tiên.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-xs uppercase tracking-wider">
                      <th className="pb-3 font-semibold">Tên Tập Tin</th>
                      <th className="pb-3 font-semibold">Thời Gian Tạo</th>
                      <th className="pb-3 font-semibold">Dung Lượng</th>
                      <th className="pb-3 font-semibold text-right">Thao Tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {backups.map((b) => (
                      <tr key={b.filename} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 font-mono font-medium text-slate-800 text-xs">
                          {b.filename}
                        </td>
                        <td className="py-3 text-slate-500 text-xs">
                          {new Date(b.createdAt).toLocaleString('vi-VN')}
                        </td>
                        <td className="py-3 text-slate-600 text-xs font-medium">
                          {b.sizeMB} MB
                        </td>
                        <td className="py-3 text-right">
                          {currentUser?.role === 'DIRECTOR' ? (
                            <a
                              href={getBackupDownloadUrl(b.filename)}
                              download
                              className="inline-flex items-center space-x-1 px-3 py-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-all"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Tải về .sqlite</span>
                            </a>
                          ) : (
                            <span className="text-[11px] text-slate-400 italic">
                              🔒 Chỉ Giám Đốc
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
        </div>
        )}
          </>
        )}
      </main>

      {login}
      <LoginQrModal isOpen={isLoginQrOpen} onClose={() => setIsLoginQrOpen(false)} />

      {/* Modal Khóa sổ & lịch sử (Task 2.3) */}
      <PeriodLockModal
        isOpen={isPeriodLockOpen}
        onClose={() => setIsPeriodLockOpen(false)}
        currentUser={currentUser}
        onActionSuccess={() => {
          loadData();
        }}
      />

      {/* Modal Tạo Chuyến Xe Mới & Nhân Bản (Task 3.1) */}
      {canCreateTrip && (
        <TripCreateModal
          isOpen={isTripCreateOpen}
          onClose={() => {
            setIsTripCreateOpen(false);
            setDuplicateTargetTrip(null);
          }}
          currentUser={currentUser}
          duplicateFromTrip={duplicateTargetTrip}
          onTripCreated={(newTrip) => {
            setMsg(`Đã lưu cuốc xe [${newTrip.trip_code}] thành công! Lãi tạm tính: ${new Intl.NumberFormat('vi-VN').format(newTrip.chenh_lech_sau_tru_17 ?? newTrip.temp_profit ?? 0)} ₫`);
            loadData();
            setTimeout(() => setMsg(null), 5000);
          }}
          onSwitchToBatch={() => {
            setIsTripCreateOpen(false);
            setIsBatchTripCreateOpen(true);
          }}
          onSwitchToExcelImport={canImportExcel ? () => {
            setIsTripCreateOpen(false);
            setIsExcelImportOpen(true);
          } : undefined}
        />
      )}

      {/* Modal Nhập Nhiều Cuốc Xe (Spreadsheet Grid) */}
      <BatchTripCreateModal
        isOpen={canCreateTrip && isBatchTripCreateOpen}
        onClose={() => setIsBatchTripCreateOpen(false)}
        currentUser={currentUser}
        onBatchCreated={(result) => {
          setMsg(`Đã nhập thành công ${result.inserted} cuốc xe theo lô vào hệ thống!`);
          loadData();
          setTimeout(() => setMsg(null), 5000);
        }}
        onSwitchToOneTrip={() => {
          setIsBatchTripCreateOpen(false);
          setIsTripCreateOpen(true);
        }}
        onSwitchToExcelImport={canImportExcel ? () => {
          setIsBatchTripCreateOpen(false);
          setIsExcelImportOpen(true);
        } : undefined}
      />

      {/* Modal Nhập Excel tự động đối chiếu (DIRECTOR & ACCOUNTANT) */}
      <ExcelSyncModal
        isOpen={canImportExcel && isExcelImportOpen && !useOldExcelImport}
        onClose={() => { setIsExcelImportOpen(false); setUseOldExcelImport(false); }}
        currentUser={currentUser}
        onImportSuccess={() => { loadData(); }}
        onOpenOldImport={() => setUseOldExcelImport(true)}
      />

      {/* Modal Nhập bảng kê Excel (5 bước theo chuẩn tháng 1) */}
      <ExcelImportModal
        isOpen={canImportExcel && isExcelImportOpen && useOldExcelImport}
        onClose={() => { setIsExcelImportOpen(false); setUseOldExcelImport(false); }}
        currentUser={currentUser}
        onImportSuccess={() => {
          setMsg('Đã nhập bảng kê Excel vào hệ thống thành công! Dữ liệu tổng quan đã được cập nhật.');
          loadData();
          setTimeout(() => setMsg(null), 5000);
        }}
        onSwitchToOneTrip={() => {
          setIsExcelImportOpen(false);
          setUseOldExcelImport(false);
          setIsTripCreateOpen(true);
        }}
        onSwitchToBatch={() => {
          setIsExcelImportOpen(false);
          setUseOldExcelImport(false);
          setIsBatchTripCreateOpen(true);
        }}
      />

      {/* Modal Tạm Ứng & Quyết Toán Hoàn Ứng (Task 3.3) */}
      <AdvanceSettlementModal
        isOpen={isAdvanceModalOpen}
        onClose={() => {
          setIsAdvanceModalOpen(false);
          setTargetTripForAdvance(null);
        }}
        currentUser={currentUser}
        targetTrip={targetTripForAdvance}
        onUpdated={() => {
          loadData();
        }}
      />

      {/* Modal Nhập Chi Phí Thực Tế & Cảnh Báo Bất Thường (Task 3.4) */}
      <ExpenseEntryModal
        isOpen={isExpenseModalOpen}
        onClose={() => {
          setIsExpenseModalOpen(false);
          setTargetTripForExpense(null);
        }}
        targetTrip={targetTripForExpense}
        allTrips={sampleTrips}
        currentUser={currentUser}
        onUpdated={() => {
          loadData();
        }}
      />

      {/* Modal Chụp Ảnh Phiếu Phơi EIR Container (Task 3.5) */}
      <EirPhotoModal
        isOpen={isEirModalOpen}
        onClose={() => {
          setIsEirModalOpen(false);
          setTargetTripForEir(null);
        }}
        targetTrip={targetTripForEir}
        allTrips={sampleTrips}
        currentUser={currentUser}
        onUpdated={() => {
          loadData();
        }}
      />

      {/* Modal Thanh Toán Gộp Bảng Kê (Task 4.5) */}
      <BatchPaymentModal
        isOpen={canImportExcel && isBatchPaymentOpen}
        onClose={() => {
          setIsBatchPaymentOpen(false);
          setBatchPaymentCustomer('');
        }}
        defaultCustomerName={batchPaymentCustomer}
        currentUser={currentUser}
        onSuccess={(result) => {
          const total = result.total_amount == null ? '' : ` (Tổng: ${new Intl.NumberFormat('vi-VN').format(result.total_amount)} ₫)`;
          setMsg(`Đã thanh toán gộp thành công ${result.trip_count} chuyến cho khách [${result.customer_name}]${total}! Dòng tiền P&L đã cập nhật tức thì.`);
          loadData();
          refreshPL();
          setTimeout(() => setMsg(null), 6000);
        }}
      />

      {/* KHUNG CHAT TRỢ LÝ ẢO AI NỘI BỘ (TASK 6.3) */}
      {currentUser && <AiChatBox
        key={currentUser?.id || currentUser?.username || 'guest'}
        viewContext={['overview','trips','manage','debts'].includes(activeModule) ? assistantContext : {}}
        onNavigate={handleAssistantNavigate}
        currentUser={currentUser}
        isOpen={isAiChatOpen}
        onClose={() => setIsAiChatOpen(false)}
      />}

      {/* MODAL AI GỢI Ý PHÂN BỔ NHANH ĐIỀU VẬN (TASK 6.4) */}
      <AiDispatchModal
        isOpen={canCreateTrip && isAiDispatchOpen}
        onClose={() => setIsAiDispatchOpen(false)}
        tripParams={{ tripDate: todayInVietnam() }}
        onSelectRecommendation={(rec) => {
          setIsAiDispatchOpen(false);
          setDuplicateTargetTrip({
            vehicle_id: rec.vehicle?.id,
            driver_id: rec.driver?.id,
            trip_revenue: 3200000,
            driver_salary: 550000,
            customer_name: 'TTP'
          });
          setIsTripCreateOpen(true);
        }}
      />
    </div>
  );
}
