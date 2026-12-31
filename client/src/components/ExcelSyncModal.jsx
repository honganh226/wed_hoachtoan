import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  FileSpreadsheet,
  Upload,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  X,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  Clock,
  Check,
  Eye,
  Loader2
} from 'lucide-react';
import { useModalEscape } from '../hooks/useModalEscape.js';
import {
  excelSyncPreviewApi,
  excelSyncApplyApi,
  excelSyncUndoApi,
  fetchExcelBatchesApi
} from '../services/api.js';
import { formatVnd } from '../data/unifiedBusinessData.js';

const PAGE_SIZE = 20;

const MONEY_FIELDS = new Set([
  'lift_on_fee',
  'lift_off_fee',
  'tien_duong',
  'other_costs',
  'cuoc_ra',
  'cuoc_goc',
  'phoi',
  'nang_ha'
]);

const PAYMENT_STATUS_LABELS = {
  DA_TT: 'Đã thanh toán',
  CHUA_TT: 'Chưa thanh toán',
  TUOI: 'Tiền tươi',
  DOI_TRU: 'Đối trừ',
  CONG_NO: 'Công nợ'
};

function makeRunId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'run-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
}

function makeAttemptId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'att-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
}

function isUncertainApplyError(res) {
  return Boolean(
    !res?.success &&
      (res?.uncertain ||
        res?.code === 'NETWORK_ERROR' ||
        res?.status === 0 ||
        [502, 503, 504].includes(res?.status))
  );
}

function isEmptyVal(val) {
  return val === null || val === undefined || (typeof val === 'string' && val.trim() === '');
}

function formatDateVN(val) {
  if (isEmptyVal(val)) return 'trống';
  const s = String(val).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (dmy) return `${dmy[1].padStart(2, '0')}/${dmy[2].padStart(2, '0')}/${dmy[3]}`;
  return s;
}

function formatDateTimeVN(val) {
  if (isEmptyVal(val)) return 'trống';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

function formatFieldValue(field, val) {
  if (isEmptyVal(val)) return 'trống';
  if (field === 'trip_date') return formatDateVN(val);
  if (MONEY_FIELDS.has(field)) {
    const n = Number(val);
    return Number.isFinite(n) ? formatVnd(n) : String(val);
  }
  if (field === 'dau_liters') {
    const n = Number(val);
    return Number.isFinite(n) ? `${new Intl.NumberFormat('vi-VN').format(n)} lít` : String(val);
  }
  if (field === 'is_subcontractor') {
    return val === true || val === 1 || val === '1' ? 'Xe ngoài' : 'Xe công ty';
  }
  if (
    (field === 'customer_payment_status' || field === 'subcontractor_payment_status') &&
    PAYMENT_STATUS_LABELS[val]
  ) {
    return PAYMENT_STATUS_LABELS[val];
  }
  return String(val);
}

function formatRawValue(val) {
  if (isEmptyVal(val)) return 'trống';
  return String(val);
}

function formatSuggestValue(field, val) {
  if (isEmptyVal(val)) return '';
  if (MONEY_FIELDS.has(field)) {
    const n = Number(val);
    if (Number.isFinite(n)) return formatVnd(n);
  }
  if (field === 'trip_date') return formatDateVN(val);
  return String(val);
}

function formatTripBrief(label) {
  if (!label) return 'trống';
  if (typeof label === 'string') return label;
  const parts = [
    !isEmptyVal(label.trip_date) ? formatDateVN(label.trip_date) : null,
    !isEmptyVal(label.customer_name) ? label.customer_name : null,
    !isEmptyVal(label.route_name) ? label.route_name : null,
    !isEmptyVal(label.container_number) ? label.container_number : null,
    !isEmptyVal(label.cuoc_goc) ? formatVnd(Number(label.cuoc_goc)) : null
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'trống';
}

function groupItemsBySheet(items = []) {
  const map = {};
  for (const item of items) {
    const sh = item.sheet || '';
    if (!map[sh]) map[sh] = [];
    map[sh].push(item);
  }
  return map;
}

export default function ExcelSyncModal({
  isOpen,
  onClose,
  currentUser,
  onImportSuccess,
  onOpenOldImport
}) {
  // 'idle' | 'running' | 'paused' | 'result'
  const [phase, setPhase] = useState('idle');
  const [isDragging, setIsDragging] = useState(false);

  // Run state
  const [planId, setPlanId] = useState(null);
  const [runId, setRunId] = useState(null);
  const [filename, setFilename] = useState('');
  const [sheets, setSheets] = useState([]);
  const [initialCounts, setInitialCounts] = useState({});
  const [itemsBySheet, setItemsBySheet] = useState({});
  const [sourceOnly, setSourceOnly] = useState([]);
  const [unknownCols, setUnknownCols] = useState([]);
  const [skippedSheets, setSkippedSheets] = useState([]);
  const [badSheets, setBadSheets] = useState([]);

  // Apply progress & tracking
  const [progressText, setProgressText] = useState('');
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [completedAutoSheets, setCompletedAutoSheets] = useState([]);
  const [remainingAutoSheets, setRemainingAutoSheets] = useState([]);
  const [uncertainSheets, setUncertainSheets] = useState([]);
  const [appliedStats, setAppliedStats] = useState({}); // { [sheet]: { added, updated, addedKeys, updatedKeys, fallbackAdded, fallbackUpdated, applied } }
  const [confirmedSheets, setConfirmedSheets] = useState({}); // { [sheet]: true }
  const [appliedBatches, setAppliedBatches] = useState([]); // [{ batch_id, sheet }]

  // Interactive actions on result screen
  const [expandedConfirmSheets, setExpandedConfirmSheets] = useState({});
  const [confirmPreviewLimit, setConfirmPreviewLimit] = useState({});
  const [applyingSheet, setApplyingSheet] = useState(null);
  const [userChoices, setUserChoices] = useState({}); // { [itemKey]: { [field]: 'WEB'|'EXCEL', suspect: 'SAME'|'NEW' } }
  const [expandedChoiceGroups, setExpandedChoiceGroups] = useState({});
  const [choiceGroupLimits, setChoiceGroupLimits] = useState({});
  const [applyingChoices, setApplyingChoices] = useState(false);

  // Undo state (DIRECTOR only)
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [undoMessage, setUndoMessage] = useState(null);
  const [partialUndoSummary, setPartialUndoSummary] = useState(null);

  // Errors & expired state
  const [errorMsg, setErrorMsg] = useState(null);
  const [planExpired, setPlanExpired] = useState(false);

  // Collapsible sections & pagination limits
  const [showHistory, setShowHistory] = useState(false);
  const [batches, setBatches] = useState([]);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(PAGE_SIZE);

  const [loiLimit, setLoiLimit] = useState(PAGE_SIZE);
  const [chonLimit, setChonLimit] = useState(PAGE_SIZE);
  const [monthLimit, setMonthLimit] = useState(PAGE_SIZE);

  const [openNhac, setOpenNhac] = useState(false);
  const [openNhacGroups, setOpenNhacGroups] = useState({});
  const [nhacGroupLimits, setNhacGroupLimits] = useState({});
  const [openMissing, setOpenMissing] = useState(false);
  const [missingLimit, setMissingLimit] = useState(PAGE_SIZE);
  const [openUnused, setOpenUnused] = useState(false);
  const [unusedLimit, setUnusedLimit] = useState(PAGE_SIZE);

  const fileInputRef = useRef(null);
  const sessionRef = useRef(0);
  const initialPhoiNewRef = useRef({});
  const initialWebPhoiRef = useRef({});
  const pendingAttemptsRef = useRef({});
  const itemsBySheetRef = useRef({});

  const isDirector = currentUser?.role === 'DIRECTOR';
  const isBusy = phase === 'running' || Boolean(applyingSheet) || applyingChoices || undoing;

  useModalEscape(isOpen, () => {
    if (!isBusy) onClose?.();
  });

  const resetAllState = () => {
    sessionRef.current += 1;
    setPhase('idle');
    setIsDragging(false);
    setPlanId(null);
    setRunId(null);
    setFilename('');
    setSheets([]);
    setInitialCounts({});
    setItemsBySheet({});
    setSourceOnly([]);
    setUnknownCols([]);
    setBadSheets([]);
    setSkippedSheets([]);
    setProgressText('');
    setProgressDone(0);
    setProgressTotal(0);
    setCompletedAutoSheets([]);
    setRemainingAutoSheets([]);
    setUncertainSheets([]);
    setAppliedStats({});
    setConfirmedSheets({});
    setAppliedBatches([]);
    setExpandedConfirmSheets({});
    setConfirmPreviewLimit({});
    setApplyingSheet(null);
    setUserChoices({});
    setExpandedChoiceGroups({});
    setChoiceGroupLimits({});
    setApplyingChoices(false);
    initialPhoiNewRef.current = {};
    initialWebPhoiRef.current = {};
    pendingAttemptsRef.current = {};
    itemsBySheetRef.current = {};
    setConfirmingUndo(false);
    setUndoing(false);
    setUndoMessage(null);
    setPartialUndoSummary(null);
    setErrorMsg(null);
    setPlanExpired(false);
    setLoiLimit(PAGE_SIZE);
    setChonLimit(PAGE_SIZE);
    setMonthLimit(PAGE_SIZE);
    setOpenNhac(false);
    setOpenNhacGroups({});
    setNhacGroupLimits({});
    setOpenMissing(false);
    setMissingLimit(PAGE_SIZE);
    setOpenUnused(false);
    setUnusedLimit(PAGE_SIZE);
    setHistoryLimit(PAGE_SIZE);
  };

  const loadBatches = async () => {
    try {
      setLoadingBatches(true);
      const res = await fetchExcelBatchesApi();
      if (res?.success) {
        setBatches(Array.isArray(res.data) ? res.data : []);
      }
    } catch {
      // Bỏ qua lỗi phụ khi tải lịch sử
    } finally {
      setLoadingBatches(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      resetAllState();
      setShowHistory(false);
      loadBatches();
    } else {
      sessionRef.current += 1;
    }
  }, [isOpen]);

  const getOrCreateAttemptId = (key, signature = '') => {
    const existing = pendingAttemptsRef.current[key];
    if (existing && existing.signature === signature) {
      return existing.attemptId;
    }
    const attemptId = makeAttemptId();
    pendingAttemptsRef.current[key] = { attemptId, signature };
    return attemptId;
  };

  const clearPendingAttempt = (key) => {
    delete pendingAttemptsRef.current[key];
  };

  const clearSheetPendingAttempts = (sheetName) => {
    delete pendingAttemptsRef.current[`auto:${sheetName}`];
    delete pendingAttemptsRef.current[`confirm:${sheetName}`];
    delete pendingAttemptsRef.current[`choices:${sheetName}`];
  };

  const markSheetUncertain = (sheetName) => {
    setUncertainSheets((prev) => (prev.includes(sheetName) ? prev : [...prev, sheetName]));
  };

  const clearSheetUncertain = (sheetName) => {
    setUncertainSheets((prev) => (prev.includes(sheetName) ? prev.filter((s) => s !== sheetName) : prev));
  };

  const applyStaleResponseToState = (sheetName, data, forceNeedsConfirm = false) => {
    const oldItems = itemsBySheetRef.current[sheetName] || [];
    const newItems = Array.isArray(data?.items) ? data.items : null;
    const keysToClear = new Set([
      ...oldItems.map((it) => it.key),
      ...(newItems ? newItems.map((it) => it.key) : [])
    ]);

    if (data?.sheet_plan) {
      const hasPendingAuto =
        (Number(data.sheet_plan.counts?.new) || 0) > 0 ||
        (Number(data.sheet_plan.counts?.changed) || 0) > 0;
      const shouldConfirm = Boolean(
        data.sheet_plan.needs_confirm || (forceNeedsConfirm && hasPendingAuto)
      );
      setSheets((prev) =>
        prev.map((s) =>
          s.sheet === sheetName
            ? {
                ...data.sheet_plan,
                needs_confirm: shouldConfirm,
                confirm_reason:
                  data.sheet_plan.confirm_reason ||
                  (shouldConfirm
                    ? 'Số trên web vừa đổi. Xem lại rồi bấm "Ghi tháng này" nếu vẫn muốn ghi.'
                    : data.sheet_plan.confirm_reason)
              }
            : s
        )
      );
    }

    if (newItems) {
      itemsBySheetRef.current = { ...itemsBySheetRef.current, [sheetName]: newItems };
      setItemsBySheet((prev) => ({ ...prev, [sheetName]: newItems }));
    }

    setConfirmedSheets((prev) => {
      if (!prev[sheetName]) return prev;
      const next = { ...prev };
      delete next[sheetName];
      return next;
    });

    if (keysToClear.size > 0) {
      setUserChoices((prev) => {
        const next = { ...prev };
        for (const k of keysToClear) delete next[k];
        return next;
      });
    }

    clearSheetPendingAttempts(sheetName);
    clearSheetUncertain(sheetName);
    setErrorMsg('Số trên web vừa đổi. Bạn xem lại rồi chọn lại.');
  };

  const applyResponseToState = (
    sheetName,
    data,
    markConfirmed = false,
    extraPhoi = null,
    sentChoices = null,
    prevItems = null
  ) => {
    const beforeItems = Array.isArray(prevItems)
      ? prevItems
      : itemsBySheetRef.current[sheetName] || [];
    const afterItems = Array.isArray(data?.items) ? data.items : null;

    if (data?.sheet_plan) {
      setSheets((prev) =>
        prev.map((s) =>
          s.sheet === sheetName
            ? { ...data.sheet_plan, needs_confirm: markConfirmed ? false : data.sheet_plan.needs_confirm }
            : s
        )
      );
    } else if (markConfirmed) {
      setSheets((prev) =>
        prev.map((s) => (s.sheet === sheetName ? { ...s, needs_confirm: false } : s))
      );
    }

    if (markConfirmed) {
      setConfirmedSheets((prev) => ({ ...prev, [sheetName]: true }));
    }

    if (afterItems) {
      itemsBySheetRef.current = { ...itemsBySheetRef.current, [sheetName]: afterItems };
      setItemsBySheet((prev) => ({ ...prev, [sheetName]: afterItems }));
    }

    const addedNow = Number(data?.added) || 0;
    const updatedNow = Number(data?.updated) || 0;
    const beforeMap = new Map(beforeItems.map((it) => [it.key, it]));
    const afterMap = afterItems ? new Map(afterItems.map((it) => [it.key, it])) : null;

    const detectedAddedKeys = [];
    if (addedNow > 0) {
      if (Array.isArray(data?.added_keys)) {
        for (const k of data.added_keys) {
          if (k) detectedAddedKeys.push(k);
        }
      }
      for (const it of beforeItems) {
        if (it.kind === 'NEW') {
          const afterIt = afterMap ? afterMap.get(it.key) : null;
          if (!afterMap || !afterIt || afterIt.kind !== 'NEW') {
            detectedAddedKeys.push(it.key);
          }
        }
      }
      if (sentChoices) {
        for (const [k, choiceMap] of Object.entries(sentChoices)) {
          if (choiceMap?.suspect === 'NEW') {
            const afterIt = afterMap ? afterMap.get(k) : null;
            if (!afterMap || !afterIt || !afterIt.suspect) {
              detectedAddedKeys.push(k);
            }
          }
        }
      }
    }

    const detectedUpdatedKeys = [];
    if (updatedNow > 0) {
      if (Array.isArray(data?.updated_keys)) {
        for (const k of data.updated_keys) {
          if (k) detectedUpdatedKeys.push(k);
        }
      }
      for (const it of beforeItems) {
        if (it.kind === 'CHANGED') {
          const afterIt = afterMap ? afterMap.get(it.key) : null;
          if (!afterMap || !afterIt || afterIt.kind !== 'CHANGED') {
            detectedUpdatedKeys.push(it.key);
          }
        }
      }
      if (sentChoices) {
        for (const [k, choiceMap] of Object.entries(sentChoices)) {
          if (!choiceMap || !beforeMap.has(k)) continue;
          const choseExcelFields = Object.entries(choiceMap)
            .filter(([f, v]) => f !== 'suspect' && v === 'EXCEL')
            .map(([f]) => f);
          const choseSuspectSame = choiceMap.suspect === 'SAME';
          if (choseExcelFields.length === 0 && !choseSuspectSame) continue;
          const afterIt = afterMap ? afterMap.get(k) : null;
          if (!afterMap || !afterIt || afterIt.kind === 'SAME') {
            detectedUpdatedKeys.push(k);
          } else {
            const remainingFields = new Set((afterIt.conflicts || []).map((c) => c.field));
            const anyFieldResolved = choseExcelFields.some((f) => !remainingFields.has(f));
            const suspectResolved = choseSuspectSame && !afterIt.suspect;
            if (anyFieldResolved || suspectResolved) {
              detectedUpdatedKeys.push(k);
            }
          }
        }
      }
    }

    setAppliedStats((prev) => {
      const cur = prev[sheetName] || {
        added: 0,
        updated: 0,
        addedKeys: [],
        updatedKeys: [],
        fallbackAdded: 0,
        fallbackUpdated: 0,
        applied: false,
        phoiNew: { count: 0, amount: 0 }
      };

      const nextAddedKeySet = new Set(cur.addedKeys || []);
      for (const k of detectedAddedKeys) nextAddedKeySet.add(k);
      const nextUpdatedKeySet = new Set(cur.updatedKeys || []);
      for (const k of detectedUpdatedKeys) nextUpdatedKeySet.add(k);

      const nextFallbackAdded =
        (cur.fallbackAdded || 0) + (addedNow > 0 && detectedAddedKeys.length === 0 ? addedNow : 0);
      const nextFallbackUpdated =
        (cur.fallbackUpdated || 0) +
        (updatedNow > 0 && detectedUpdatedKeys.length === 0 ? updatedNow : 0);

      let nextPhoiCount = cur.phoiNew?.count || 0;
      let nextPhoiAmount = cur.phoiNew?.amount || 0;

      const planPhoiCount = Number(data?.sheet_plan?.phoi_new?.count) || 0;
      const planPhoiAmount = Number(data?.sheet_plan?.phoi_new?.amount) || 0;

      if (planPhoiCount > 0 || planPhoiAmount > 0) {
        nextPhoiCount = Math.max(nextPhoiCount, planPhoiCount);
        nextPhoiAmount = Math.max(nextPhoiAmount, planPhoiAmount);
      } else {
        if (!cur.applied && addedNow > 0) {
          const initP = initialPhoiNewRef.current[sheetName];
          if (initP) {
            nextPhoiCount += initP.count;
            nextPhoiAmount += initP.amount;
          }
        }
        if (extraPhoi) {
          nextPhoiCount += Number(extraPhoi.count) || 0;
          nextPhoiAmount += Number(extraPhoi.amount) || 0;
        }
        const webNow = Number(data?.sheet_plan?.totals?.web?.phoi) || 0;
        const webInit = initialWebPhoiRef.current[sheetName] || 0;
        if (webNow > webInit && nextPhoiAmount < webNow - webInit) {
          nextPhoiAmount = webNow - webInit;
        }
      }

      const nextAddedKeys = Array.from(nextAddedKeySet);
      const nextUpdatedKeys = Array.from(nextUpdatedKeySet);

      return {
        ...prev,
        [sheetName]: {
          added: nextAddedKeys.length + nextFallbackAdded,
          updated: nextUpdatedKeys.length + nextFallbackUpdated,
          addedKeys: nextAddedKeys,
          updatedKeys: nextUpdatedKeys,
          fallbackAdded: nextFallbackAdded,
          fallbackUpdated: nextFallbackUpdated,
          applied: true,
          phoiNew: { count: nextPhoiCount, amount: nextPhoiAmount }
        }
      };
    });

    const incomingBatches = [];
    if (Array.isArray(data?.run_batches)) {
      for (const b of data.run_batches) {
        if (b?.batch_id) {
          incomingBatches.push({ batch_id: b.batch_id, sheet: b.sheet || sheetName });
        }
      }
    }
    if (data?.batch_id) {
      incomingBatches.push({ batch_id: data.batch_id, sheet: sheetName });
    }
    if (incomingBatches.length > 0) {
      setAppliedBatches((prev) => {
        const next = [...prev];
        const seen = new Set(prev.map((b) => b.batch_id));
        for (const item of incomingBatches) {
          if (!seen.has(item.batch_id)) {
            seen.add(item.batch_id);
            next.push(item);
          }
        }
        return next;
      });
    }
  };

  const runAutoApplyQueue = async ({
    targetPlanId,
    targetRunId,
    queue,
    alreadyDone,
    totalCount,
    sessionId
  }) => {
    setPhase('running');
    setErrorMsg(null);
    setPlanExpired(false);
    setProgressTotal(totalCount);

    let doneList = [...alreadyDone];
    let anyWritten = doneList.length > 0;
    let staleNotice = null;

    for (let i = 0; i < queue.length; i++) {
      if (sessionRef.current !== sessionId) return;
      const sheetName = queue[i];
      const stepNum = doneList.length + 1;
      setProgressDone(doneList.length);
      setProgressText(`Đang ghi ${sheetName} (${stepNum}/${totalCount})`);

      const attemptKey = `auto:${sheetName}`;
      const attemptId = getOrCreateAttemptId(attemptKey);
      const prevItems = itemsBySheetRef.current[sheetName] || [];

      const res = await excelSyncApplyApi({
        plan_id: targetPlanId,
        sheet: sheetName,
        run_id: targetRunId,
        attempt_id: attemptId,
        confirm: false,
        choices: {}
      });

      if (sessionRef.current !== sessionId) return;

      if (res.status === 410 || res.code === 'PLAN_EXPIRED') {
        clearPendingAttempt(attemptKey);
        setPlanExpired(true);
        setRemainingAutoSheets(queue.slice(i));
        setCompletedAutoSheets(doneList);
        setErrorMsg('Phiên kiểm file đã hết hạn. Vui lòng chọn lại file Excel.');
        setPhase('paused');
        if (anyWritten) {
          onImportSuccess?.();
          loadBatches();
        }
        return;
      }

      if (res.code === 'STALE') {
        applyStaleResponseToState(sheetName, res.data, true);
        staleNotice = 'Số trên web vừa đổi. Bạn xem lại rồi chọn lại.';
        continue;
      }

      if (res.code === 'NEED_CONFIRM' || res.status === 409) {
        clearPendingAttempt(attemptKey);
        clearSheetUncertain(sheetName);
        setSheets((prev) =>
          prev.map((s) =>
            s.sheet === sheetName
              ? { ...s, needs_confirm: true, confirm_reason: s.confirm_reason || res.error }
              : s
          )
        );
        continue;
      }

      if (!res.success) {
        const uncertain = isUncertainApplyError(res);
        if (uncertain) {
          markSheetUncertain(sheetName);
          setErrorMsg(`Tháng ${sheetName} chưa rõ đã ghi chưa, bấm Tiếp tục để kiểm lại.`);
        } else {
          clearPendingAttempt(attemptKey);
          clearSheetUncertain(sheetName);
          setErrorMsg(res.error || 'Mất kết nối giữa chừng khi đang ghi dữ liệu.');
        }
        setRemainingAutoSheets(queue.slice(i));
        setCompletedAutoSheets(doneList);
        setPhase('paused');
        if (anyWritten) {
          onImportSuccess?.();
          loadBatches();
        }
        return;
      }

      clearPendingAttempt(attemptKey);
      clearSheetUncertain(sheetName);
      applyResponseToState(sheetName, res.data, false, null, null, prevItems);
      if (
        res.data?.batch_id ||
        (Array.isArray(res.data?.run_batches) && res.data.run_batches.length > 0) ||
        (res.data?.added || 0) > 0 ||
        (res.data?.updated || 0) > 0
      ) {
        anyWritten = true;
      }
      doneList = [...doneList, sheetName];
      setCompletedAutoSheets(doneList);
      setProgressDone(doneList.length);
    }

    if (sessionRef.current !== sessionId) return;
    setRemainingAutoSheets([]);
    if (staleNotice) setErrorMsg(staleNotice);
    setPhase('result');
    if (anyWritten) {
      onImportSuccess?.();
      loadBatches();
    }
  };

  const handleFileSelected = async (selectedFile) => {
    if (!selectedFile || isBusy) return;
    if (!/\.(xlsx|xls)$/i.test(selectedFile.name)) {
      setErrorMsg('Vui lòng chọn đúng file Excel (.xlsx hoặc .xls).');
      return;
    }

    const sessionId = sessionRef.current + 1;
    sessionRef.current = sessionId;

    const newRunId = makeRunId();
    setRunId(newRunId);
    setFilename(selectedFile.name);
    setPhase('running');
    setProgressText('Đang kiểm file…');
    setProgressDone(0);
    setProgressTotal(0);
    setErrorMsg(null);
    setPlanExpired(false);
    setUndoMessage(null);
    setPartialUndoSummary(null);
    setConfirmingUndo(false);
    setUserChoices({});
    setExpandedChoiceGroups({});
    setChoiceGroupLimits({});
    setOpenNhac(false);
    setOpenNhacGroups({});
    setNhacGroupLimits({});
    setAppliedStats({});
    setConfirmedSheets({});
    setAppliedBatches([]);
    setCompletedAutoSheets([]);
    setRemainingAutoSheets([]);
    setUncertainSheets([]);
    setExpandedConfirmSheets({});
    initialPhoiNewRef.current = {};
    initialWebPhoiRef.current = {};
    pendingAttemptsRef.current = {};
    itemsBySheetRef.current = {};

    const res = await excelSyncPreviewApi(selectedFile);
    if (sessionRef.current !== sessionId) return;

    if (!res.success || !res.data) {
      setPhase('idle');
      if (res.status === 410 || res.code === 'PLAN_EXPIRED') {
        setPlanExpired(true);
        setErrorMsg('Phiên kiểm file đã hết hạn. Vui lòng chọn lại file Excel.');
      } else {
        setErrorMsg(res.error || 'Không đọc được file Excel. Vui lòng kiểm tra lại file.');
      }
      return;
    }

    const data = res.data;
    const sheetList = Array.isArray(data.sheets) ? data.sheets : [];
    const initCounts = {};
    const initPhoiNew = {};
    const initWebPhoi = {};
    for (const s of sheetList) {
      initCounts[s.sheet] = { ...(s.counts || {}) };
      initPhoiNew[s.sheet] = {
        count: Number(s.phoi_new?.count) || 0,
        amount: Number(s.phoi_new?.amount) || 0
      };
      initWebPhoi[s.sheet] = Number(s.totals?.web?.phoi) || 0;
    }
    initialPhoiNewRef.current = initPhoiNew;
    initialWebPhoiRef.current = initWebPhoi;

    const groupedItems = groupItemsBySheet(data.items || []);
    itemsBySheetRef.current = groupedItems;
    setPlanId(data.plan_id);
    setFilename(data.filename || selectedFile.name);
    setSheets(sheetList);
    setInitialCounts(initCounts);
    setItemsBySheet(groupedItems);
    setSourceOnly(Array.isArray(data.source_only) ? data.source_only : []);
    setUnknownCols(Array.isArray(data.unknown) ? data.unknown : []);
    setBadSheets(Array.isArray(data.bad_sheets) ? data.bad_sheets : []);
    setSkippedSheets(Array.isArray(data.skipped_sheets) ? data.skipped_sheets : []);

    // Chỉ tự ghi các tháng không cần xác nhận và có dòng mới hoặc dòng đổi
    const autoQueue = sheetList
      .filter(
        (s) =>
          !s.needs_confirm &&
          ((Number(s.counts?.new) || 0) > 0 || (Number(s.counts?.changed) || 0) > 0)
      )
      .map((s) => s.sheet);

    if (autoQueue.length === 0) {
      setPhase('result');
      return;
    }

    await runAutoApplyQueue({
      targetPlanId: data.plan_id,
      targetRunId: newRunId,
      queue: autoQueue,
      alreadyDone: [],
      totalCount: autoQueue.length,
      sessionId
    });
  };

  const handleContinuePaused = async () => {
    if (!planId || !runId || remainingAutoSheets.length === 0 || isBusy || planExpired) return;
    const total = completedAutoSheets.length + remainingAutoSheets.length;
    await runAutoApplyQueue({
      targetPlanId: planId,
      targetRunId: runId,
      queue: remainingAutoSheets,
      alreadyDone: completedAutoSheets,
      totalCount: total,
      sessionId: sessionRef.current
    });
  };

  const getChoicesForSheet = (sheetName) => {
    const sheetItems = itemsBySheetRef.current[sheetName] || itemsBySheet[sheetName] || [];
    const allowedKeys = new Set(
      sheetItems.filter((it) => it.kind !== 'LOCKED').map((it) => it.key)
    );
    const out = {};
    for (const [key, val] of Object.entries(userChoices)) {
      if (!val || Object.keys(val).length === 0) continue;
      if (!allowedKeys.has(key)) continue;
      out[key] = val;
    }
    return out;
  };

  const computeExtraPhoi = (sheetItemsBefore, sheetChoices) => {
    let extraPhoiCount = 0;
    let extraPhoiAmount = 0;
    for (const [k, fieldMap] of Object.entries(sheetChoices || {})) {
      if (fieldMap?.phoi === 'EXCEL') {
        const matchedItem = sheetItemsBefore.find((it) => it.key === k);
        const phoiConf = matchedItem?.conflicts?.find((cf) => cf.field === 'phoi');
        const amt = Number(phoiConf?.excel) || 0;
        extraPhoiCount += 1;
        extraPhoiAmount += amt;
      }
    }
    return extraPhoiCount > 0 ? { count: extraPhoiCount, amount: extraPhoiAmount } : null;
  };

  const handleConfirmSheet = async (sheetName) => {
    if (!planId || !runId || isBusy || planExpired) return;
    const sheetItemsBefore = itemsBySheetRef.current[sheetName] || itemsBySheet[sheetName] || [];
    const sheetChoices = getChoicesForSheet(sheetName);
    const attemptKey = `confirm:${sheetName}`;
    const attemptId = getOrCreateAttemptId(attemptKey, JSON.stringify(sheetChoices));

    setApplyingSheet(sheetName);
    setErrorMsg(null);
    setPlanExpired(false);

    const res = await excelSyncApplyApi({
      plan_id: planId,
      sheet: sheetName,
      run_id: runId,
      attempt_id: attemptId,
      confirm: true,
      choices: sheetChoices
    });

    setApplyingSheet(null);

    if (res.status === 410 || res.code === 'PLAN_EXPIRED') {
      clearPendingAttempt(attemptKey);
      setPlanExpired(true);
      setErrorMsg('Phiên kiểm file đã hết hạn. Vui lòng chọn lại file Excel.');
      return;
    }

    if (res.code === 'STALE') {
      applyStaleResponseToState(sheetName, res.data, true);
      return;
    }

    if (!res.success) {
      if (isUncertainApplyError(res)) {
        markSheetUncertain(sheetName);
        setErrorMsg(`Tháng ${sheetName} chưa rõ đã ghi chưa, bấm "Ghi tháng này" để kiểm lại.`);
      } else {
        clearPendingAttempt(attemptKey);
        clearSheetUncertain(sheetName);
        setErrorMsg(res.error || `Không ghi được tháng ${sheetName}. Vui lòng thử lại.`);
      }
      return;
    }

    clearPendingAttempt(attemptKey);
    clearSheetUncertain(sheetName);
    const extraPhoi = computeExtraPhoi(sheetItemsBefore, sheetChoices);
    applyResponseToState(sheetName, res.data, true, extraPhoi, sheetChoices, sheetItemsBefore);
    const appliedKeys = Object.keys(sheetChoices);
    if (appliedKeys.length > 0) {
      setUserChoices((prev) => {
        const next = { ...prev };
        for (const k of appliedKeys) delete next[k];
        return next;
      });
    }
    onImportSuccess?.();
    loadBatches();
  };

  const handleSelectFieldChoice = (itemKey, field, choice) => {
    if (isBusy) return;
    setUserChoices((prev) => ({
      ...prev,
      [itemKey]: {
        ...(prev[itemKey] || {}),
        [field]: choice
      }
    }));
  };

  const handleSelectSuspectChoice = (itemKey, choice) => {
    if (isBusy) return;
    setUserChoices((prev) => ({
      ...prev,
      [itemKey]: {
        ...(prev[itemKey] || {}),
        suspect: choice
      }
    }));
  };

  const handleSelectGroupChoice = (groupEntries, field, choice) => {
    if (isBusy) return;
    setUserChoices((prev) => {
      const next = { ...prev };
      for (const entry of groupEntries) {
        next[entry.key] = {
          ...(next[entry.key] || {}),
          [field]: choice
        };
      }
      return next;
    });
  };

  const handleApplyChoices = async () => {
    if (!planId || !runId || isBusy || planExpired) return;
    const allItemsFlat = Object.values(itemsBySheetRef.current).flat();
    const itemSheetMap = {};
    for (const it of allItemsFlat) {
      if (it.kind === 'LOCKED') continue;
      itemSheetMap[it.key] = it.sheet;
    }

    const choicesBySheet = {};
    for (const [key, val] of Object.entries(userChoices)) {
      if (!val || Object.keys(val).length === 0) continue;
      const sh = itemSheetMap[key];
      if (!sh) continue;
      if (!choicesBySheet[sh]) choicesBySheet[sh] = {};
      choicesBySheet[sh][key] = val;
    }

    const targetSheets = Object.keys(choicesBySheet);
    if (targetSheets.length === 0) return;

    setApplyingChoices(true);
    setErrorMsg(null);
    setPlanExpired(false);

    let anyUpdated = false;
    const clearedKeys = [];

    for (const sh of targetSheets) {
      const sheetItemsBefore = itemsBySheetRef.current[sh] || [];
      const attemptKey = `choices:${sh}`;
      const attemptId = getOrCreateAttemptId(attemptKey, JSON.stringify(choicesBySheet[sh]));

      const res = await excelSyncApplyApi({
        plan_id: planId,
        sheet: sh,
        run_id: runId,
        attempt_id: attemptId,
        confirm: Boolean(confirmedSheets[sh]),
        choices: choicesBySheet[sh]
      });

      if (res.status === 410 || res.code === 'PLAN_EXPIRED') {
        clearPendingAttempt(attemptKey);
        setPlanExpired(true);
        setErrorMsg('Phiên kiểm file đã hết hạn. Vui lòng chọn lại file Excel.');
        break;
      }

      if (res.code === 'STALE') {
        applyStaleResponseToState(sh, res.data, false);
        break;
      }

      if (res.code === 'NEED_CONFIRM' || res.status === 409) {
        clearPendingAttempt(attemptKey);
        clearSheetUncertain(sh);
        setConfirmedSheets((prev) => {
          if (!prev[sh]) return prev;
          const next = { ...prev };
          delete next[sh];
          return next;
        });
        setSheets((prev) =>
          prev.map((s) =>
            s.sheet === sh
              ? {
                  ...s,
                  needs_confirm: true,
                  confirm_reason:
                    res.data?.confirm_reason ||
                    res.data?.sheet_plan?.confirm_reason ||
                    res.error ||
                    s.confirm_reason ||
                    'Tháng này có nhiều thay đổi, vui lòng xem lại trước khi ghi.'
                }
              : s
          )
        );
        setErrorMsg(
          res.error ||
            `Tháng ${sh} cần xác nhận trước khi ghi. Bấm "Ghi tháng này" ở khung phía trên để áp dụng các lựa chọn.`
        );
        break;
      }

      if (!res.success) {
        if (isUncertainApplyError(res)) {
          markSheetUncertain(sh);
          setErrorMsg(
            `Tháng ${sh} chưa rõ đã ghi chưa, bấm "Áp dụng lựa chọn" để kiểm lại.`
          );
        } else {
          clearPendingAttempt(attemptKey);
          clearSheetUncertain(sh);
          setErrorMsg(res.error || `Không áp dụng được lựa chọn cho tháng ${sh}. Vui lòng thử lại.`);
        }
        break;
      }

      clearPendingAttempt(attemptKey);
      clearSheetUncertain(sh);
      const extraPhoi = computeExtraPhoi(sheetItemsBefore, choicesBySheet[sh]);

      applyResponseToState(
        sh,
        res.data,
        false,
        extraPhoi,
        choicesBySheet[sh],
        sheetItemsBefore
      );
      clearedKeys.push(...Object.keys(choicesBySheet[sh]));
      anyUpdated = true;
    }

    if (clearedKeys.length > 0) {
      setUserChoices((prev) => {
        const next = { ...prev };
        for (const k of clearedKeys) delete next[k];
        return next;
      });
    }

    setApplyingChoices(false);
    if (anyUpdated) {
      onImportSuccess?.();
      loadBatches();
    }
  };

  const handleUndoRun = async () => {
    if (!isDirector || appliedBatches.length === 0 || isBusy) return;
    setUndoing(true);
    setErrorMsg(null);
    setUndoMessage(null);

    const reversed = [...appliedBatches].reverse();
    let totalRemoved = 0;
    let totalRestored = 0;
    const undoneIds = new Set();
    const undoneEntries = [];
    let failedError = null;
    let failedSheet = null;

    for (const entry of reversed) {
      setProgressText(`Đang hoàn tác ${entry.sheet}…`);
      const res = await excelSyncUndoApi(entry.batch_id);
      if (!res.success) {
        failedError = res.error || `Không thể hoàn tác tháng ${entry.sheet}.`;
        failedSheet = entry.sheet;
        break;
      }
      const removedNow = Number(res.data?.removed) || 0;
      const restoredNow = Number(res.data?.restored) || 0;
      undoneIds.add(entry.batch_id);
      undoneEntries.push({
        batch_id: entry.batch_id,
        sheet: entry.sheet,
        removed: removedNow,
        restored: restoredNow
      });
      totalRemoved += removedNow;
      totalRestored += restoredNow;
    }

    const remainingBatches = appliedBatches.filter((b) => !undoneIds.has(b.batch_id));
    setAppliedBatches(remainingBatches);
    setUndoing(false);
    setConfirmingUndo(false);
    setProgressText('');

    if (undoneIds.size > 0) {
      onImportSuccess?.();
      loadBatches();
    }

    if (failedError) {
      const prevUndone = partialUndoSummary?.undone || [];
      const mergedUndone = [...prevUndone, ...undoneEntries];
      if (mergedUndone.length > 0) {
        const undoneSheetsText = Array.from(new Set(mergedUndone.map((x) => x.sheet))).join(', ');
        setPartialUndoSummary({
          undone: mergedUndone,
          remaining: remainingBatches,
          failedSheet,
          error: failedError
        });
        setPhase('result');
        setErrorMsg(`Đã hoàn tác ${undoneSheetsText} trước khi dừng. ${failedError}`);
      } else {
        setErrorMsg(failedError);
      }
    } else {
      const prevRemoved = (partialUndoSummary?.undone || []).reduce(
        (sum, x) => sum + (Number(x.removed) || 0),
        0
      );
      const prevRestored = (partialUndoSummary?.undone || []).reduce(
        (sum, x) => sum + (Number(x.restored) || 0),
        0
      );
      // Bỏ kết quả cũ: nếu để lại, bấm "Áp dụng lựa chọn" sẽ ghi lại cả đợt vừa gỡ.
      resetAllState();
      setUndoMessage(
        `Đã hoàn tác lần nhập này (gỡ ${totalRemoved + prevRemoved} chuyến mới, khôi phục ${totalRestored + prevRestored} chuyến đã sửa).`
      );
    }
  };

  // Derived collections for Result Screen
  const allItems = useMemo(() => {
    const out = [];
    for (const s of sheets) {
      const arr = itemsBySheet[s.sheet];
      if (Array.isArray(arr)) out.push(...arr);
    }
    // Include any items whose sheet wasn't in sheets list
    const known = new Set(sheets.map((s) => s.sheet));
    for (const [sh, arr] of Object.entries(itemsBySheet)) {
      if (!known.has(sh) && Array.isArray(arr)) out.push(...arr);
    }
    return out;
  }, [sheets, itemsBySheet]);

  const confirmSheets = useMemo(
    () => sheets.filter((s) => s.needs_confirm && !confirmedSheets[s.sheet]),
    [sheets, confirmedSheets]
  );

  const loiEntries = useMemo(() => {
    const list = [];
    for (const item of allItems) {
      const loiIssues = (item.issues || []).filter((iss) => iss.level === 'LOI');
      if (loiIssues.length > 0) {
        for (let idx = 0; idx < loiIssues.length; idx++) {
          const iss = loiIssues[idx];
          list.push({
            id: `${item.key}-loi-${idx}`,
            held: item.kind === 'HELD',
            label: item.label,
            web_same: iss.web_same,
            sheet: item.sheet,
            row: item.row,
            field: iss.field || '',
            cell: iss.cell || (item.row ? `Dòng ${item.row}` : 'trống'),
            header: iss.header || '',
            value: iss.value,
            message: iss.message || 'Giá trị chưa hợp lệ',
            suggest: iss.suggest
          });
        }
      } else if (item.kind === 'HELD' && !item.suspect) {
        list.push({
          id: `${item.key}-held`,
          held: true,
          label: item.label,
          sheet: item.sheet,
          row: item.row,
          cell: item.row ? `Dòng ${item.row}` : 'trống',
          header: '',
          value: '',
          message: 'Dòng còn thiếu hoặc sai thông tin, chưa đưa vào web.',
          suggest: null
        });
      }
    }
    return list;
  }, [allItems]);

  const choiceEntries = useMemo(() => {
    const list = [];
    for (const item of allItems) {
      if (item.kind === 'LOCKED') continue;
      if (item.suspect) {
        list.push({
          id: `${item.key}-suspect`,
          type: 'suspect',
          key: item.key,
          sheet: item.sheet,
          row: item.row,
          label: item.label || {},
          suspect: item.suspect
        });
      }
      if (Array.isArray(item.conflicts) && item.conflicts.length > 0) {
        for (const c of item.conflicts) {
          list.push({
            id: `${item.key}-field-${c.field}`,
            type: 'field',
            key: item.key,
            sheet: item.sheet,
            row: item.row,
            label: item.label || {},
            conflict: c
          });
        }
      }
    }
    return list;
  }, [allItems]);

  const choiceDisplayUnits = useMemo(() => {
    const groupBuckets = new Map();
    for (const entry of choiceEntries) {
      if (entry.type !== 'field') continue;
      const gKey = `${entry.sheet}::${entry.conflict.field}`;
      if (!groupBuckets.has(gKey)) groupBuckets.set(gKey, []);
      groupBuckets.get(gKey).push(entry);
    }

    const units = [];
    const emittedGroups = new Set();

    for (const entry of choiceEntries) {
      if (entry.type === 'field') {
        const gKey = `${entry.sheet}::${entry.conflict.field}`;
        const bucket = groupBuckets.get(gKey);
        if (bucket && bucket.length >= 3) {
          if (!emittedGroups.has(gKey)) {
            emittedGroups.add(gKey);
            const field = entry.conflict.field;
            const isMoney = MONEY_FIELDS.has(field);
            let totalExcel = 0;
            let totalWeb = 0;
            let noteCount = 0;
            for (const b of bucket) {
              const ex = Number(b.conflict.excel);
              const wb = Number(b.conflict.web);
              if (Number.isFinite(ex)) totalExcel += ex;
              if (Number.isFinite(wb)) totalWeb += wb;
              if (!isEmptyVal(b.conflict.note)) noteCount += 1;
            }
            units.push({
              type: 'group',
              id: `grp-${gKey}`,
              sheet: entry.sheet,
              field,
              label:
                entry.conflict.label || (field === 'phoi' ? 'Tiền phơi trả hộ' : field),
              isPhoi: field === 'phoi',
              isMoney,
              totalExcel,
              totalWeb,
              noteCount,
              entries: bucket
            });
          }
          continue;
        }
      }
      units.push({
        type: 'single',
        id: entry.id,
        entry
      });
    }
    return units;
  }, [choiceEntries]);

  const nhacEntries = useMemo(() => {
    const list = [];
    for (const item of allItems) {
      const nhacIssues = (item.issues || []).filter((iss) => iss.level === 'NHAC');
      for (let idx = 0; idx < nhacIssues.length; idx++) {
        const iss = nhacIssues[idx];
        list.push({
          id: `${item.key}-nhac-${idx}`,
          sheet: item.sheet,
          field: iss.field || '',
          cell: iss.cell || (item.row ? `Dòng ${item.row}` : 'trống'),
          header: iss.header || '',
          value: iss.value,
          message: iss.message || 'Nên kiểm tra lại ô này',
          suggest: iss.suggest
        });
      }
    }
    return list;
  }, [allItems]);

  const nhacGroups = useMemo(() => {
    const buckets = new Map();
    for (const item of nhacEntries) {
      const field = String(item.field || '').trim();
      const cleanHeader = String(item.header || '').replace(/\s+/g, ' ').trim();
      const normHeader = cleanHeader.toLowerCase();
      const key = field || (normHeader ? `header:${normHeader}` : 'khac');
      if (!buckets.has(key)) {
        buckets.set(key, {
          key,
          testIdKey: field || (normHeader ? normHeader.replace(/\s+/g, '-') : 'khac'),
          field,
          items: [],
          headerCounts: new Map()
        });
      }
      const bucket = buckets.get(key);
      bucket.items.push(item);
      if (cleanHeader) {
        const entry = bucket.headerCounts.get(normHeader) || { total: 0, forms: new Map() };
        entry.total += 1;
        entry.forms.set(cleanHeader, (entry.forms.get(cleanHeader) || 0) + 1);
        bucket.headerCounts.set(normHeader, entry);
      }
    }
    const groups = [];
    for (const bucket of buckets.values()) {
      let label = 'Khác';
      if (bucket.field === 'container_size') {
        label = 'Loại cont';
      } else if (bucket.field === 'duplicate') {
        label = 'Dòng giống nhau';
      } else if (bucket.headerCounts.size > 0) {
        let bestEntry = null;
        for (const entry of bucket.headerCounts.values()) {
          if (!bestEntry || entry.total > bestEntry.total) bestEntry = entry;
        }
        let bestForm = 'Khác';
        let bestFormCount = 0;
        for (const [form, count] of bestEntry.forms.entries()) {
          if (count > bestFormCount) {
            bestForm = form;
            bestFormCount = count;
          }
        }
        label = bestForm;
      }
      groups.push({
        key: bucket.key,
        testIdKey: bucket.testIdKey,
        label,
        items: bucket.items
      });
    }
    groups.sort((a, b) => b.items.length - a.items.length);
    return groups;
  }, [nhacEntries]);

  const missingItems = useMemo(
    () => allItems.filter((item) => item.kind === 'MISSING'),
    [allItems]
  );

  const lockedItems = useMemo(
    () => allItems.filter((item) => item.kind === 'LOCKED'),
    [allItems]
  );

  const lockedSheetsSummary = useMemo(() => {
    const map = new Map();
    for (const s of sheets) {
      const cnt = Number(s.counts?.locked) || 0;
      if (cnt > 0) map.set(s.sheet, cnt);
    }
    const byItem = new Map();
    for (const it of lockedItems) {
      const sh = it.sheet || '';
      if (!sh) continue;
      byItem.set(sh, (byItem.get(sh) || 0) + 1);
    }
    for (const [sh, cnt] of byItem.entries()) {
      map.set(sh, Math.max(map.get(sh) || 0, cnt));
    }
    return Array.from(map.entries()).map(([sheet, count]) => ({ sheet, count }));
  }, [sheets, lockedItems]);

  const lockedCount = useMemo(
    () => lockedSheetsSummary.reduce((sum, x) => sum + x.count, 0),
    [lockedSheetsSummary]
  );

  const fileTotalMismatchSheets = useMemo(() => {
    return sheets
      .filter((s) => s.file_total && Number(s.file_total.diff) !== 0)
      .map((s) => ({
        sheet: s.sheet,
        cell: s.file_total.cell || '',
        diff: Number(s.file_total.diff) || 0
      }));
  }, [sheets]);

  const unusedEntries = useMemo(() => {
    const list = [];
    for (let i = 0; i < sourceOnly.length; i++) {
      const c = sourceOnly[i];
      list.push({
        id: `so-${i}`,
        kind: 'source_only',
        title: c.header || 'Không tiêu đề',
        detail: `${c.count || 0} dòng có dữ liệu · Chỉ lưu bản gốc, chưa tự điền vào web`
      });
    }
    for (let i = 0; i < unknownCols.length; i++) {
      const c = unknownCols[i];
      list.push({
        id: `unk-${i}`,
        kind: 'unknown',
        title: `${c.col ? `Cột ${c.col}: ` : ''}${c.header || 'Chưa có tiêu đề'}`,
        detail: `${c.numbers || 0} ô số, ${c.texts || 0} ô chữ · Cột mới chưa nhận diện`
      });
    }
    return list;
  }, [sourceOnly, unknownCols]);

  const getSheetSameCount = (s) => {
    const st = appliedStats[s.sheet];
    const currentSame = Number(s.counts?.same) || 0;
    if (!st?.applied) return currentSame;
    const writtenKeys = new Set([...(st.addedKeys || []), ...(st.updatedKeys || [])]);
    if (writtenKeys.size > 0) {
      const sheetItems = itemsBySheet[s.sheet] || [];
      const nonSameKeys = new Set(
        sheetItems.filter((it) => it.kind !== 'SAME').map((it) => it.key)
      );
      let writtenNowSame = 0;
      for (const k of writtenKeys) {
        if (!nonSameKeys.has(k)) writtenNowSame += 1;
      }
      return Math.max(0, currentSame - writtenNowSame);
    }
    const initSame = Number(initialCounts[s.sheet]?.same) || 0;
    const delta = (st.added || 0) + (st.updated || 0);
    if (currentSame >= initSame + delta) {
      return Math.max(0, currentSame - delta);
    }
    return currentSame;
  };

  const kpiCounts = useMemo(() => {
    let added = 0;
    let updated = 0;
    let same = 0;
    let sheetConflicts = 0;
    let sheetHeld = 0;
    for (const s of sheets) {
      const st = appliedStats[s.sheet];
      added += st?.added || 0;
      updated += st?.updated || 0;
      same += getSheetSameCount(s);
      sheetConflicts += Number(s.counts?.conflict) || 0;
      sheetHeld += Number(s.counts?.held) || 0;
    }
    const distinctChoiceKeys = new Set(choiceEntries.map((e) => e.key)).size;
    const distinctHeldItems = allItems.filter((it) => it.kind === 'HELD').length;
    return {
      newCount: added,
      changedCount: updated,
      sameCount: same,
      conflictCount: Math.max(sheetConflicts, distinctChoiceKeys),
      heldCount: Math.max(sheetHeld, distinctHeldItems) + lockedCount
    };
  }, [sheets, appliedStats, initialCounts, choiceEntries, allItems, itemsBySheet, lockedCount]);

  const mismatchedSheetsCount = useMemo(() => {
    return sheets.filter((s) => {
      const excelVal = Number(s.totals?.excel?.cuoc_goc) || 0;
      const webVal = Number(s.totals?.web?.cuoc_goc) || 0;
      return excelVal !== webVal;
    }).length;
  }, [sheets]);

  const missingColumnRows = useMemo(
    () => sheets.flatMap((s) => (s.missing_columns || []).map((c) => ({ sheet: s.sheet, ...c }))),
    [sheets]
  );

  const coreActionableCount = useMemo(
    () =>
      badSheets.length +
      missingColumnRows.length +
      confirmSheets.length +
      loiEntries.length +
      choiceEntries.length,
    [badSheets.length, missingColumnRows.length, confirmSheets.length, loiEntries.length, choiceEntries.length]
  );

  const attentionCount = useMemo(() => {
    const actionable = coreActionableCount + lockedCount;
    if (actionable > 0) return actionable;
    return mismatchedSheetsCount + fileTotalMismatchSheets.length;
  }, [coreActionableCount, lockedCount, mismatchedSheetsCount, fileTotalMismatchSheets.length]);

  const getSheetPhoiNew = (s) => {
    const pendingConfirm = s.needs_confirm && !confirmedSheets[s.sheet];
    if (pendingConfirm) return { count: 0, amount: 0 };
    const fromPlan = {
      count: Number(s.phoi_new?.count) || 0,
      amount: Number(s.phoi_new?.amount) || 0
    };
    const fromApplied = appliedStats[s.sheet]?.phoiNew || { count: 0, amount: 0 };
    if (fromPlan.amount > 0 || fromPlan.count > 0) return fromPlan;
    return fromApplied;
  };

  const selectedChoicesCount = useMemo(() => {
    let n = 0;
    for (const entry of choiceEntries) {
      const itemChoice = userChoices[entry.key];
      if (!itemChoice) continue;
      if (entry.type === 'suspect' && itemChoice.suspect) n += 1;
      if (entry.type === 'field' && itemChoice[entry.conflict.field]) n += 1;
    }
    return n;
  }, [choiceEntries, userChoices]);

  const handleFileInputChange = (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) handleFileSelected(f);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) handleFileSelected(f);
  };

  const triggerPickFile = () => {
    if (isBusy) return;
    fileInputRef.current?.click();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-1.5 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose?.();
      }}
    >
      <div className="bg-white rounded-2xl max-w-4xl w-full my-auto shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[calc(100dvh-0.75rem)] sm:max-h-[94dvh]">
        {/* INPUT FILE DÙNG CHUNG CHO CHỌN FILE / CHỌN LẠI FILE */}
        <input
          ref={fileInputRef}
          type="file"
          data-testid="xl-file"
          accept=".xlsx,.xls"
          onChange={handleFileInputChange}
          className="hidden text-base"
        />

        {/* HEADER */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 bg-emerald-600 rounded-xl text-white shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base truncate">Nhập từ Excel</h3>
              {filename && phase !== 'idle' && (
                <p className="text-xs text-slate-300 truncate">{filename}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              if (!isBusy) onClose?.();
            }}
            aria-label="Đóng cửa sổ"
            className="shrink-0 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* BODY */}
        <div className="p-4 sm:p-5 flex-1 overflow-y-auto overflow-x-hidden space-y-4">
          {/* THÔNG BÁO LỖI / HẾT HẠN */}
          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm space-y-2.5"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 shrink-0 text-rose-600 mt-0.5" />
                <span className="font-medium break-words">{errorMsg}</span>
              </div>
              {planExpired && (
                <button
                  type="button"
                  onClick={triggerPickFile}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition-colors"
                >
                  Chọn lại file Excel
                </button>
              )}
            </div>
          )}

          {/* THÔNG BÁO HOÀN TÁC THÀNH CÔNG */}
          {undoMessage && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 mt-0.5" />
              <span className="font-medium break-words">{undoMessage}</span>
            </div>
          )}

          {/* ============================================================
              MÀN 1: MỞ RA — CHỌN FILE
              ============================================================ */}
          {phase === 'idle' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-700 leading-relaxed">
                Đưa cả file KẾ HOẠCH lên. Web tự kiểm từng ô, thêm chuyến mới và cập nhật chuyến đã đổi. Dòng lỗi được giữ lại để bạn sửa.
              </p>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={triggerPickFile}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    triggerPickFile();
                  }
                }}
                className={`border-2 border-dashed rounded-2xl p-6 sm:p-10 text-center cursor-pointer transition-all ${
                  isDragging
                    ? 'border-emerald-500 bg-emerald-50/60'
                    : 'border-slate-300 hover:border-emerald-500 bg-slate-50/70 hover:bg-white'
                }`}
              >
                <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto mb-3">
                  <Upload className="w-6 h-6" />
                </div>
                <p className="text-sm sm:text-base font-bold text-slate-800">
                  Kéo thả file Excel vào đây hoặc bấm để chọn file
                </p>
                <p className="text-xs text-slate-500 mt-1">Hỗ trợ file .xlsx và .xls</p>
                <div className="mt-4">
                  <span className="inline-flex items-center justify-center min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold">
                    Chọn file Excel
                  </span>
                </div>
              </div>

              {/* DƯỚI CÙNG: CÁCH NHẬP CŨ + CÁC LẦN NHẬP TRƯỚC */}
              <div className="pt-2 space-y-3 border-t border-slate-100">
                {onOpenOldImport && (
                  <div className="flex justify-start">
                    <button
                      type="button"
                      onClick={() => onOpenOldImport()}
                      className="min-h-[40px] px-2 py-2 text-xs text-slate-500 hover:text-slate-900 underline underline-offset-2 text-left"
                    >
                      File không theo khuôn này? Dùng cách nhập cũ
                    </button>
                  </div>
                )}

                <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                  <button
                    type="button"
                    onClick={() => setShowHistory((prev) => !prev)}
                    className="w-full min-h-[44px] px-4 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-left transition-colors"
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                      <Clock className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>Các lần nhập trước ({batches.length})</span>
                    </span>
                    {showHistory ? (
                      <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                    )}
                  </button>

                  {showHistory && (
                    <div className="p-3 sm:p-4 space-y-2.5">
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={loadBatches}
                          disabled={loadingBatches}
                          className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg inline-flex items-center gap-1.5"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${loadingBatches ? 'animate-spin' : ''}`} />
                          <span>Làm mới</span>
                        </button>
                      </div>

                      {batches.length === 0 ? (
                        <p className="text-xs text-slate-500 text-center py-4">
                          Chưa có lần nhập Excel nào.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                          {batches.slice(0, historyLimit).map((b) => (
                            <div
                              key={b.id}
                              className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-bold text-slate-800 break-all">
                                    {b.file_name || 'Không rõ tên file'}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-semibold text-[11px] ${
                                      b.status === 'ROLLED_BACK'
                                        ? 'bg-rose-100 text-rose-700'
                                        : 'bg-emerald-100 text-emerald-700'
                                    }`}
                                  >
                                    {b.status === 'ROLLED_BACK' ? 'Đã hoàn tác' : 'Đã nhập'}
                                  </span>
                                </div>
                                <div className="text-slate-500 flex flex-wrap gap-x-3 gap-y-0.5">
                                  <span>{formatDateTimeVN(b.created_at)}</span>
                                  {b.sync ? (
                                    <span>
                                      Thêm <strong>{b.sync.added || 0}</strong> · Cập nhật{' '}
                                      <strong>{b.sync.updated || 0}</strong>
                                    </span>
                                  ) : (
                                    <span>{b.total_rows || 0} dòng</span>
                                  )}
                                  {b.total_revenue != null && (
                                    <span>Cước gốc: {formatVnd(b.total_revenue)}</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {batches.length > historyLimit && (
                        <button
                          type="button"
                          onClick={() => setHistoryLimit((n) => n + PAGE_SIZE)}
                          className="w-full min-h-[40px] py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Xem thêm (còn {batches.length - historyLimit} dòng)
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ============================================================
              MÀN 2: ĐANG CHẠY TIẾN ĐỘ THẬT
              ============================================================ */}
          {phase === 'running' && (
            <div className="py-10 px-4 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                <Loader2 className="w-7 h-7 animate-spin" />
              </div>
              <div className="space-y-1">
                <p className="text-base font-bold text-slate-900" role="status">
                  {progressText || 'Đang xử lý…'}
                </p>
                <p className="text-xs text-slate-500">
                  Vui lòng giữ cửa sổ mở cho tới khi ghi xong.
                </p>
              </div>
              {progressTotal > 0 && (
                <div className="max-w-sm mx-auto space-y-1.5">
                  <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(((progressDone + 0.5) / progressTotal) * 100)
                        )}%`
                      }}
                    />
                  </div>
                  <p className="text-xs text-slate-500">
                    Đã xong {progressDone}/{progressTotal} tháng
                  </p>
                </div>
              )}
            </div>
          )}

          {/* ============================================================
              MÀN 2B: DỪNG GIỮA CHỪNG DO LỖI MẠNG / 410
              ============================================================ */}
          {phase === 'paused' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2 text-sm text-amber-950">
                <p className="font-bold">Quá trình ghi tạm dừng giữa chừng</p>
                {completedAutoSheets.length > 0 && (
                  <p>
                    Đã ghi xong: <strong>{completedAutoSheets.join(', ')}</strong>.
                  </p>
                )}
                {uncertainSheets.length > 0 && (
                  <p>
                    {planExpired
                      ? `Tháng ${uncertainSheets.join(', ')} chưa rõ đã ghi chưa (phiên đã hết hạn, hãy kiểm tra lại trên web hoặc chọn lại file).`
                      : `Tháng ${uncertainSheets.join(', ')} chưa rõ đã ghi chưa, bấm Tiếp tục để kiểm lại.`}
                  </p>
                )}
                {completedAutoSheets.length === 0 && uncertainSheets.length === 0 && (
                  <p>Chưa có tháng nào được ghi xong.</p>
                )}
                {(() => {
                  const notStarted =
                    uncertainSheets.length > 0
                      ? remainingAutoSheets.filter((s) => !uncertainSheets.includes(s))
                      : remainingAutoSheets;
                  if (notStarted.length === 0) return null;
                  return (
                    <p className="text-xs text-amber-900">
                      Còn lại {notStarted.length} tháng: {notStarted.join(', ')}.
                    </p>
                  );
                })()}
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                {!planExpired && remainingAutoSheets.length > 0 && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleContinuePaused}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Tiếp tục
                  </button>
                )}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={triggerPickFile}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Đưa file khác
                </button>
              </div>
            </div>
          )}

          {/* ============================================================
              MÀN 3: KẾT QUẢ (ĐÚNG THỨ TỰ a -> h)
              ============================================================ */}
          {phase === 'result' && partialUndoSummary && (
            <div className="space-y-4">
              <div
                data-testid="xl-ket-luan"
                className="p-4 rounded-xl border bg-amber-50 border-amber-200 text-amber-950 flex items-start gap-3"
              >
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1 text-sm">
                  <p className="font-bold leading-snug">
                    Đã hoàn tác một phần. Kết quả nhập ban đầu không còn đúng nữa.
                  </p>
                  <p className="text-xs text-amber-900">
                    Xử lý xong phần lỗi (ví dụ mở khóa sổ) rồi bấm thử lại để gỡ các tháng còn lại.
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-2 text-sm">
                <p className="font-bold text-emerald-950">
                  Đã gỡ ({partialUndoSummary.undone.length} đợt)
                </p>
                <div className="divide-y divide-emerald-200/70">
                  {partialUndoSummary.undone.map((u) => (
                    <div key={u.batch_id} className="py-1.5 flex flex-wrap justify-between gap-2 text-xs text-emerald-900">
                      <span className="font-bold">{u.sheet}</span>
                      <span>
                        Gỡ {u.removed} chuyến mới · Khôi phục {u.restored} chuyến đã sửa
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 space-y-2 text-sm">
                <p className="font-bold text-rose-950">
                  Còn lại trên web, chưa gỡ ({partialUndoSummary.remaining.length} đợt)
                </p>
                <div className="divide-y divide-rose-200/70">
                  {partialUndoSummary.remaining.map((r) => (
                    <div key={r.batch_id} className="py-1.5 flex flex-wrap justify-between gap-2 text-xs text-rose-900">
                      <span className="font-bold">{r.sheet}</span>
                      <span>
                        {r.sheet === partialUndoSummary.failedSheet
                          ? partialUndoSummary.error || 'Chưa gỡ được'
                          : 'Chưa gỡ (dừng trước khi tới đợt này)'}
                      </span>
                    </div>
                  ))}
                </div>
                {uncertainSheets.length > 0 && (
                  <p className="text-xs text-amber-900 pt-1">
                    Tháng chưa xác minh kết quả ghi: <strong>{uncertainSheets.join(', ')}</strong>.
                  </p>
                )}
              </div>

              {isDirector && partialUndoSummary.remaining.length > 0 && !confirmingUndo && (
                <div>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmingUndo(true)}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <RotateCcw className="w-4 h-4 shrink-0" />
                    <span>Thử hoàn tác phần còn lại</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {phase === 'result' && !partialUndoSummary && (
            <div className="space-y-5">
              {/* 3a) CÂU KẾT LUẬN */}
              {(() => {
                const hasNoValidSheets = sheets.length === 0 && badSheets.length === 0;
                const hasLocked = lockedCount > 0;
                const hasFileTotalMismatch = fileTotalMismatchSheets.length > 0;
                const isAllClear =
                  !hasNoValidSheets &&
                  !hasLocked &&
                  coreActionableCount === 0 &&
                  mismatchedSheetsCount === 0 &&
                  !hasFileTotalMismatch;

                const fileTotalDetail = fileTotalMismatchSheets
                  .map(
                    (x) =>
                      `${x.sheet} (${x.cell ? `ô ${x.cell}` : 'ô tổng'} lệch ${formatVnd(Math.abs(x.diff))})`
                  )
                  .join(', ');

                let conclusionText = '';
                if (hasNoValidSheets) {
                  conclusionText = 'Chưa ghi gì. File không có trang tính tháng hợp lệ.';
                } else if (isAllClear) {
                  conclusionText = 'Đã cập nhật xong. Số trên web khớp với file.';
                } else if (hasLocked) {
                  const lockedDesc =
                    lockedSheetsSummary.length === 1
                      ? `Tháng ${lockedSheetsSummary[0].sheet} đã khóa sổ, ${lockedCount} dòng chưa ghi.`
                      : `Các tháng ${lockedSheetsSummary.map((x) => `${x.sheet} (${x.count} dòng)`).join(', ')} đã khóa sổ, tổng ${lockedCount} dòng chưa ghi.`;
                  const prefix =
                    kpiCounts.newCount + kpiCounts.changedCount > 0
                      ? 'Đã cập nhật phần chưa khóa. '
                      : 'Chưa ghi được dữ liệu khóa sổ. ';
                  const extra =
                    coreActionableCount > 0
                      ? ` Còn ${coreActionableCount} chỗ khác cần bạn xem.`
                      : hasFileTotalMismatch
                        ? ` Ô tổng trong file cần kiểm tra: ${fileTotalDetail}.`
                        : '';
                  conclusionText = `${prefix}${lockedDesc}${extra}`;
                } else if (
                  coreActionableCount === 0 &&
                  mismatchedSheetsCount === 0 &&
                  hasFileTotalMismatch
                ) {
                  conclusionText = `Tổng các dòng khớp với web, nhưng ô tổng trong file cần kiểm tra: ${fileTotalDetail}.`;
                } else {
                  const base =
                    kpiCounts.newCount + kpiCounts.changedCount > 0
                      ? `Đã cập nhật, còn ${attentionCount} chỗ cần bạn xem.`
                      : `Chưa ghi gì mới, có ${attentionCount} chỗ cần bạn xem.`;
                  conclusionText = hasFileTotalMismatch
                    ? `${base} Ô tổng trong file cần kiểm tra: ${fileTotalDetail}.`
                    : base;
                }

                return (
                  <div
                    data-testid="xl-ket-luan"
                    className={`p-4 rounded-xl border flex items-start gap-3 ${
                      isAllClear
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                        : 'bg-amber-50 border-amber-200 text-amber-950'
                    }`}
                  >
                    {isAllClear ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    )}
                    <p className="text-sm sm:text-base font-bold leading-snug">
                      {conclusionText}
                    </p>
                  </div>
                );
              })()}

              {/* THÔNG BÁO NẾU FILE KHÔNG CÓ THÁNG NÀO */}
              {sheets.length === 0 && badSheets.length === 0 && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-700 space-y-2">
                  <p className="font-semibold">
                    Không tìm thấy trang tính tháng nào (dạng T1-2026, T2-2026…) trong file này.
                  </p>
                  {skippedSheets.length > 0 && (
                    <p className="text-xs text-slate-500">
                      Các trang tính bỏ qua:{' '}
                      {skippedSheets.map((x) => `${x.name}${x.reason ? ` (${x.reason})` : ''}`).join(', ')}
                    </p>
                  )}
                </div>
              )}

              {/* THIẾU CỘT: tháng không đọc được, hoặc cột bị mất nên giữ số trên web */}
              {(badSheets.length > 0 || missingColumnRows.length > 0) && (
                <div
                  data-testid="xl-thieu-cot"
                  className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-900 space-y-1.5"
                >
                  <p className="font-bold">File bị thiếu cột</p>
                  {badSheets.map((b) => (
                    <p key={`bad-${b.sheet}`} className="break-words">
                      <strong>{b.sheet}</strong>: không thấy cột {b.missing.join(', ')} nên web chưa đọc tháng này. Kiểm tra lại dòng tiêu đề.
                    </p>
                  ))}
                  {missingColumnRows.map((c) => (
                    <p key={`mis-${c.sheet}-${c.label}`} className="break-words">
                      <strong>{c.sheet}</strong>: không thấy cột {c.label}, web giữ nguyên số cũ của {c.count} chuyến.
                    </p>
                  ))}
                </div>
              )}

              {/* THÁNG KHÓA SỔ: dòng bị khóa chưa ghi vào web */}
              {lockedCount > 0 && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-sm text-amber-950 space-y-2">
                  <p className="font-bold">Tháng đã khóa sổ ({lockedCount} dòng chưa ghi)</p>
                  <div className="space-y-1 text-xs text-amber-900">
                    {lockedSheetsSummary.map((entry) => (
                      <p key={`locked-${entry.sheet}`}>
                        <strong>{entry.sheet}</strong>: {entry.count} dòng không được ghi vì tháng đã khóa sổ.
                      </p>
                    ))}
                  </div>
                  {lockedItems.length > 0 && (
                    <div className="bg-white rounded-lg border border-amber-200/80 divide-y divide-slate-100">
                      {lockedItems.slice(0, PAGE_SIZE).map((it) => (
                        <div key={`locked-item-${it.key}`} className="p-2.5 text-xs space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 font-bold text-slate-800">
                              {it.sheet}
                            </span>
                            {it.row && (
                              <span className="text-slate-500">Dòng {it.row}</span>
                            )}
                          </div>
                          <div className="text-slate-700 break-words">
                            {formatTripBrief(it.label)}
                          </div>
                        </div>
                      ))}
                      {lockedItems.length > PAGE_SIZE && (
                        <p className="p-2.5 text-xs text-slate-500">
                          Và {lockedItems.length - PAGE_SIZE} dòng khóa sổ khác…
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* 3b) NĂM SỐ */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <div className="text-xs text-emerald-800 font-medium">Thêm mới</div>
                  <div
                    data-testid="xl-so-new"
                    className="text-xl font-extrabold text-emerald-900 mt-0.5"
                  >
                    {kpiCounts.newCount}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200">
                  <div className="text-xs text-blue-800 font-medium">Cập nhật</div>
                  <div
                    data-testid="xl-so-changed"
                    className="text-xl font-extrabold text-blue-900 mt-0.5"
                  >
                    {kpiCounts.changedCount}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-xs text-slate-600 font-medium">Không đổi</div>
                  <div
                    data-testid="xl-so-same"
                    className="text-xl font-extrabold text-slate-900 mt-0.5"
                  >
                    {kpiCounts.sameCount}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200">
                  <div className="text-xs text-amber-800 font-medium">Cần chọn</div>
                  <div
                    data-testid="xl-so-conflict"
                    className="text-xl font-extrabold text-amber-900 mt-0.5"
                  >
                    {kpiCounts.conflictCount}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-rose-50/80 border border-rose-200 col-span-2 sm:col-span-1">
                  <div className="text-xs text-rose-800 font-medium">Chưa vào web</div>
                  <div
                    data-testid="xl-so-held"
                    className="text-xl font-extrabold text-rose-900 mt-0.5"
                  >
                    {kpiCounts.heldCount}
                  </div>
                </div>
              </div>

              {/* 3c) THÁNG CẦN XÁC NHẬN (needs_confirm) */}
              {confirmSheets.length > 0 && (
                <div className="space-y-3">
                  {confirmSheets.map((s) => {
                    const isExpanded = Boolean(expandedConfirmSheets[s.sheet]);
                    const sheetItems = itemsBySheet[s.sheet] || [];
                    const changeRows = [];
                    for (const it of sheetItems) {
                      if (it.kind === 'LOCKED') continue;
                      if (it.kind === 'CHANGED' && Array.isArray(it.changes) && it.changes.length > 0) {
                        for (let idx = 0; idx < it.changes.length; idx++) {
                          const ch = it.changes[idx];
                          changeRows.push({
                            id: `${it.key}-ch-${idx}`,
                            type: 'change',
                            tripBrief: formatTripBrief(it.label),
                            label: ch.label || ch.field || '',
                            cell: ch.cell || '',
                            from: formatFieldValue(ch.field, ch.from),
                            to: formatFieldValue(ch.field, ch.to)
                          });
                        }
                      } else if (it.kind === 'NEW') {
                        changeRows.push({
                          id: `${it.key}-new`,
                          type: 'new',
                          tripBrief: formatTripBrief(it.label),
                          label: 'Chuyến mới',
                          cell: it.row ? `Dòng ${it.row}` : '',
                          from: 'trống',
                          to: 'Thêm mới'
                        });
                      }
                      const chosen = userChoices[it.key];
                      if (chosen) {
                        if (it.suspect && chosen.suspect) {
                          changeRows.push({
                            id: `${it.key}-chosen-suspect`,
                            type: 'change',
                            tripBrief: formatTripBrief(it.label),
                            label: 'Chuyến nghi trùng',
                            cell: it.row ? `Dòng ${it.row}` : '',
                            from: 'Chờ chọn',
                            to: chosen.suspect === 'NEW' ? 'Thêm chuyến mới' : 'Cập nhật chuyến cũ'
                          });
                        }
                        if (Array.isArray(it.conflicts)) {
                          for (const cf of it.conflicts) {
                            if (chosen[cf.field] === 'EXCEL') {
                              changeRows.push({
                                id: `${it.key}-chosen-${cf.field}`,
                                type: 'change',
                                tripBrief: formatTripBrief(it.label),
                                label: cf.label || (cf.field === 'phoi' ? 'Tiền phơi trả hộ' : cf.field),
                                cell: cf.cell || '',
                                from: formatFieldValue(cf.field, cf.web),
                                to: formatFieldValue(cf.field, cf.excel)
                              });
                            }
                          }
                        }
                      }
                    }
                    const limit = confirmPreviewLimit[s.sheet] || PAGE_SIZE;

                    return (
                      <div
                        key={s.sheet}
                        className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-base text-amber-950">{s.sheet}</span>
                              <span className="text-xs px-2 py-0.5 rounded-full bg-amber-200/80 text-amber-950 font-semibold">
                                Cần xác nhận trước khi ghi
                              </span>
                            </div>
                            <p className="text-sm text-amber-900 break-words">
                              {s.confirm_reason ||
                                'Tháng này có nhiều thay đổi, vui lòng xem lại trước khi ghi.'}
                            </p>
                          </div>

                          <div className="flex flex-col sm:flex-row gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedConfirmSheets((prev) => ({
                                  ...prev,
                                  [s.sheet]: !prev[s.sheet]
                                }))
                              }
                              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white hover:bg-amber-100/70 border border-amber-300 text-amber-950 text-sm font-semibold inline-flex items-center justify-center gap-1.5"
                            >
                              <Eye className="w-4 h-4 shrink-0" />
                              <span>{isExpanded ? 'Ẩn danh sách' : 'Xem trước khi ghi'}</span>
                            </button>

                            <button
                              type="button"
                              data-testid={`xl-confirm-${s.sheet}`}
                              disabled={isBusy || planExpired}
                              onClick={() => handleConfirmSheet(s.sheet)}
                              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              {applyingSheet === s.sheet ? 'Đang ghi…' : 'Ghi tháng này'}
                            </button>
                          </div>
                        </div>

                        {isExpanded && (
                          <div className="bg-white rounded-xl border border-amber-200 p-3 space-y-2">
                            {(Number(s.counts?.missing) || 0) > 0 && (
                              <p className="text-xs text-amber-900 bg-amber-50 rounded-lg px-2.5 py-2">
                                Có <strong>{s.counts.missing}</strong> chuyến đang có trên web nhưng không còn trong file (web giữ nguyên, không xóa).
                              </p>
                            )}
                            {(Number(s.phoi_new?.amount) || 0) > 0 && (
                              <p className="text-xs text-slate-700 bg-slate-50 rounded-lg px-2.5 py-2">
                                Sẽ thêm <strong>{s.phoi_new.count || 0}</strong> khoản tiền phơi trả hộ ({formatVnd(s.phoi_new.amount)}).
                              </p>
                            )}
                            {changeRows.length === 0 ? (
                              <p className="text-xs text-slate-500">
                                Không có ô nào đổi giá trị ở tháng này.
                              </p>
                            ) : (
                              <>
                                <div className="divide-y divide-slate-100">
                                  {changeRows.slice(0, limit).map((r) => (
                                    <div key={r.id} className="py-2 text-xs space-y-1">
                                      <div className="text-slate-700 font-medium break-words">
                                        {r.tripBrief}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-1.5 text-slate-600">
                                        <span className="font-semibold text-slate-800">
                                          {r.label}
                                          {r.cell ? ` (${r.cell})` : ''}:
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                          {r.from}
                                        </span>
                                        <span>→</span>
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-semibold">
                                          {r.to}
                                        </span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                                {changeRows.length > limit && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmPreviewLimit((prev) => ({
                                        ...prev,
                                        [s.sheet]: limit + PAGE_SIZE
                                      }))
                                    }
                                    className="w-full min-h-[40px] py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                  >
                                    Xem thêm (còn {changeRows.length - limit} dòng)
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 3d) DÒNG LỖI CHƯA VÀO WEB */}
              {loiEntries.length > 0 && (
                <section
                  data-testid="xl-loi"
                  className="rounded-xl border border-rose-200 bg-white overflow-hidden"
                >
                  <div className="px-4 py-3 bg-rose-50 border-b border-rose-200 space-y-1">
                    <h4 className="font-bold text-sm sm:text-base text-rose-900 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>Ô ghi sai trong Excel ({loiEntries.length})</span>
                    </h4>
                    <p className="text-xs sm:text-sm text-rose-800">
                      Web không lấy số ở các ô này. Sửa trong Excel rồi đưa lại cả file, chuyến đã vào không bị nhân đôi.
                    </p>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {loiEntries.slice(0, loiLimit).map((item) => (
                      <div key={item.id} className="p-3.5 text-sm space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold">
                            {item.sheet || 'trống'}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold font-mono">
                            Ô {item.cell}
                          </span>
                          {item.header && (
                            <span className="text-slate-500 font-medium">{item.header}</span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                          <span>Ngày: <strong>{formatDateVN(item.label?.trip_date)}</strong></span>
                          <span>· Khách: <strong>{formatRawValue(item.label?.customer_name)}</strong></span>
                          <span>· Tuyến: <strong>{formatRawValue(item.label?.route_name)}</strong></span>
                        </div>
                        <div className="text-xs sm:text-sm text-slate-800 break-words">
                          <span className="text-slate-500">Đang ghi trong Excel: </span>
                          <span className="font-semibold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded">
                            {formatRawValue(item.value)}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-rose-700 font-medium break-words">
                          {item.message}
                        </p>
                        {!isEmptyVal(item.suggest) && (
                          <p className="text-xs text-emerald-700 font-semibold">
                            Gợi ý: {formatSuggestValue(item.field, item.suggest)}
                          </p>
                        )}
                        <p className="text-xs text-slate-600">
                          {item.held
                            ? 'Chuyến này chưa vào web, chờ bạn sửa ô.'
                            : item.web_same
                              ? 'Trên web cũng đang ghi số này. Sửa ô trong Excel rồi đưa lại cả file, web sẽ sửa theo.'
                              : 'Chuyến này đã có trên web, số trên web giữ nguyên.'}
                        </p>
                      </div>
                    ))}
                  </div>

                  {loiEntries.length > loiLimit && (
                    <div className="p-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setLoiLimit((n) => n + PAGE_SIZE)}
                        className="w-full min-h-[40px] py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Xem thêm (còn {loiEntries.length - loiLimit} dòng)
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* 3e) CẦN BẠN CHỌN */}
              {choiceEntries.length > 0 && (
                <section
                  data-testid="xl-chon"
                  className="rounded-xl border border-amber-200 bg-white overflow-hidden"
                >
                  <div className="px-4 py-3 bg-amber-50 border-b border-amber-200">
                    <h4 className="font-bold text-sm sm:text-base text-amber-950 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Cần bạn chọn ({choiceEntries.length})</span>
                    </h4>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {choiceDisplayUnits.slice(0, chonLimit).map((unit) => {
                      const renderSingleChoice = (entry, nested = false) => {
                        const itemChoice = userChoices[entry.key] || {};
                        const dateText = formatDateVN(entry.label?.trip_date);
                        const customerText = formatRawValue(entry.label?.customer_name);
                        const routeText = formatRawValue(entry.label?.route_name);

                        if (entry.type === 'suspect') {
                          const selected = itemChoice.suspect;
                          return (
                            <div key={entry.id} className="p-3.5 space-y-2.5">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold">
                                  {entry.sheet}
                                </span>
                                <span>Ngày: <strong>{dateText}</strong></span>
                                <span>· Khách: <strong>{customerText}</strong></span>
                                <span>· Tuyến: <strong>{routeText}</strong></span>
                              </div>

                              <div className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2.5 space-y-1">
                                <div>
                                  <span className="text-slate-500">Trên web đang có: </span>
                                  <span className="font-medium text-slate-800">
                                    {formatTripBrief(entry.suspect?.label)}
                                  </span>
                                </div>
                                <div>
                                  <span className="text-slate-500">Trong file Excel: </span>
                                  <span className="font-medium text-slate-800">
                                    {formatTripBrief(entry.label)}
                                  </span>
                                </div>
                              </div>

                              <p className="text-sm font-semibold text-slate-900">
                                Đây là chuyến cũ đã sửa hay chuyến mới?
                              </p>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-pressed={selected === 'SAME'}
                                  onClick={() => handleSelectSuspectChoice(entry.key, 'SAME')}
                                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-sm font-semibold text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                    selected === 'SAME'
                                      ? 'bg-slate-900 text-white border-slate-900'
                                      : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  Chuyến cũ
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-pressed={selected === 'NEW'}
                                  onClick={() => handleSelectSuspectChoice(entry.key, 'NEW')}
                                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-sm font-semibold text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                    selected === 'NEW'
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  Chuyến mới
                                </button>
                              </div>
                            </div>
                          );
                        }

                        const c = entry.conflict;
                        const selected = itemChoice[c.field];
                        const isPhoi = c.field === 'phoi';
                        const webText = formatFieldValue(c.field, c.web);
                        const excelText = formatFieldValue(c.field, c.excel);

                        return (
                          <div
                            key={entry.id}
                            className={`${nested ? 'p-3 bg-white' : 'p-3.5'} space-y-2.5`}
                          >
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                              {!nested && (
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold">
                                  {entry.sheet}
                                </span>
                              )}
                              {c.cell && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-slate-700">
                                  Ô {c.cell}
                                </span>
                              )}
                              <span>Ngày: <strong>{dateText}</strong></span>
                              <span>· Khách: <strong>{customerText}</strong></span>
                              <span>· Tuyến: <strong>{routeText}</strong></span>
                            </div>

                            <div className="space-y-1">
                              {!nested && (
                                <div className="text-sm font-bold text-slate-900">
                                  {c.label || (isPhoi ? 'Tiền phơi trả hộ' : c.field)}
                                </div>
                              )}
                              {isPhoi && (
                                <p className="text-xs sm:text-sm text-amber-900 font-medium">
                                  Tiền phơi trả hộ chưa có trên web
                                </p>
                              )}
                              {!isEmptyVal(c.note) && (
                                <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 break-words">
                                  {String(c.note)}
                                </p>
                              )}
                            </div>

                            {isPhoi ? (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-pressed={selected === 'EXCEL'}
                                  onClick={() => handleSelectFieldChoice(entry.key, c.field, 'EXCEL')}
                                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-sm font-semibold text-left break-words transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                    selected === 'EXCEL'
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  Ghi là khách chưa trả: {excelText}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-pressed={selected === 'WEB'}
                                  onClick={() => handleSelectFieldChoice(entry.key, c.field, 'WEB')}
                                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-sm font-semibold text-left break-words transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                    selected === 'WEB'
                                      ? 'bg-slate-900 text-white border-slate-900'
                                      : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  Không ghi
                                </button>
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-pressed={selected === 'WEB'}
                                  onClick={() => handleSelectFieldChoice(entry.key, c.field, 'WEB')}
                                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-sm font-semibold text-left break-words transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                    selected === 'WEB'
                                      ? 'bg-slate-900 text-white border-slate-900'
                                      : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  Giữ số trên web: {webText}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-pressed={selected === 'EXCEL'}
                                  onClick={() => handleSelectFieldChoice(entry.key, c.field, 'EXCEL')}
                                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-sm font-semibold text-left break-words transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                    selected === 'EXCEL'
                                      ? 'bg-emerald-600 text-white border-emerald-600'
                                      : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                                  }`}
                                >
                                  Lấy số trong Excel: {excelText}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      };

                      if (unit.type === 'single') {
                        return renderSingleChoice(unit.entry, false);
                      }

                      const isGroupOpen = Boolean(expandedChoiceGroups[unit.id] ?? unit.isPhoi);
                      const groupLimit = choiceGroupLimits[unit.id] || PAGE_SIZE;
                      const allExcel = unit.entries.every(
                        (e) => userChoices[e.key]?.[unit.field] === 'EXCEL'
                      );
                      const allWeb = unit.entries.every(
                        (e) => userChoices[e.key]?.[unit.field] === 'WEB'
                      );
                      const chosenInGroup = unit.entries.filter(
                        (e) => Boolean(userChoices[e.key]?.[unit.field])
                      ).length;

                      return (
                        <div key={unit.id} className="bg-amber-50/30">
                          <div className="p-3.5 space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 text-xs font-bold">
                                    {unit.sheet}
                                  </span>
                                  <span className="text-sm font-bold text-slate-900">
                                    {unit.label}
                                  </span>
                                  <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold">
                                    {unit.entries.length} chuyến
                                  </span>
                                  {chosenInGroup > 0 && (
                                    <span className="text-xs text-emerald-700 font-semibold">
                                      Đã chọn {chosenInGroup}/{unit.entries.length}
                                    </span>
                                  )}
                                </div>

                                {unit.isPhoi && (
                                  <p className="text-xs sm:text-sm text-amber-900 font-medium">
                                    Tiền phơi trả hộ chưa có trên web
                                  </p>
                                )}

                                {unit.isMoney && (
                                  <div className="text-xs text-slate-700 flex flex-wrap gap-x-3 gap-y-0.5">
                                    <span>
                                      Tổng trong Excel:{' '}
                                      <strong className="text-slate-900">
                                        {formatVnd(unit.totalExcel)}
                                      </strong>
                                    </span>
                                    {!unit.isPhoi && (
                                      <span>
                                        Tổng trên web:{' '}
                                        <strong className="text-slate-900">
                                          {formatVnd(unit.totalWeb)}
                                        </strong>
                                      </span>
                                    )}
                                  </div>
                                )}

                                {unit.noteCount > 0 && (
                                  <p className="text-xs text-amber-800">
                                    Có {unit.noteCount} chuyến kèm lưu ý riêng — mở nhóm để xem chi tiết.
                                  </p>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedChoiceGroups((prev) => ({
                                    ...prev,
                                    [unit.id]: !(prev[unit.id] ?? unit.isPhoi)
                                  }))
                                }
                                aria-expanded={isGroupOpen}
                                className="shrink-0 min-h-[40px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
                              >
                                <span>{isGroupOpen ? 'Thu gọn' : 'Xem từng chuyến'}</span>
                                {isGroupOpen ? (
                                  <ChevronDown className="w-4 h-4 shrink-0" />
                                ) : (
                                  <ChevronRight className="w-4 h-4 shrink-0" />
                                )}
                              </button>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                aria-pressed={allExcel}
                                onClick={() =>
                                  handleSelectGroupChoice(unit.entries, unit.field, 'EXCEL')
                                }
                                className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-sm font-semibold text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                  allExcel
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                {unit.isPhoi ? 'Ghi hết là khách chưa trả' : 'Lấy hết theo Excel'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                aria-pressed={allWeb}
                                onClick={() =>
                                  handleSelectGroupChoice(unit.entries, unit.field, 'WEB')
                                }
                                className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-sm font-semibold text-left transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                  allWeb
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                {unit.isPhoi ? 'Không ghi khoản nào' : 'Giữ hết số trên web'}
                              </button>
                            </div>
                          </div>

                          {isGroupOpen && (
                            <div className="border-t border-amber-200/80 divide-y divide-slate-100 pl-2 sm:pl-4 bg-slate-50/40">
                              {unit.entries.slice(0, groupLimit).map((entry) =>
                                renderSingleChoice(entry, true)
                              )}
                              {unit.entries.length > groupLimit && (
                                <div className="p-3 bg-white">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setChoiceGroupLimits((prev) => ({
                                        ...prev,
                                        [unit.id]: groupLimit + PAGE_SIZE
                                      }))
                                    }
                                    className="w-full min-h-[40px] py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                  >
                                    Xem thêm (còn {unit.entries.length - groupLimit} chuyến)
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="p-3.5 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    {choiceDisplayUnits.length > chonLimit ? (
                      <button
                        type="button"
                        onClick={() => setChonLimit((n) => n + PAGE_SIZE)}
                        className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Xem thêm (còn {choiceDisplayUnits.length - chonLimit} mục)
                      </button>
                    ) : (
                      <span className="text-xs text-slate-500">
                        Đã chọn {selectedChoicesCount}/{choiceEntries.length} mục
                      </span>
                    )}

                    <button
                      type="button"
                      data-testid="xl-ap-dung"
                      disabled={selectedChoicesCount === 0 || isBusy || planExpired}
                      onClick={handleApplyChoices}
                      className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {applyingChoices ? 'Đang áp dụng…' : 'Áp dụng lựa chọn'}
                    </button>
                  </div>
                </section>
              )}

              {/* 3f) BẢNG THEO THÁNG */}
              {sheets.length > 0 && (
                <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200">
                    <h4 className="font-bold text-sm text-slate-800">Đối chiếu theo tháng</h4>
                  </div>

                  {/* Mobile cards (375px) */}
                  <div className="sm:hidden divide-y divide-slate-100">
                    {sheets.slice(0, monthLimit).map((s) => {
                      const st = appliedStats[s.sheet] || { added: 0, updated: 0 };
                      const sameCount = getSheetSameCount(s);
                      const excelTotal = Number(s.totals?.excel?.cuoc_goc) || 0;
                      const webTotal = Number(s.totals?.web?.cuoc_goc) || 0;
                      const phoiNew = getSheetPhoiNew(s);
                      const diff = webTotal - excelTotal;
                      const pendingConfirm = s.needs_confirm && !confirmedSheets[s.sheet];

                      return (
                        <div key={s.sheet} className="p-3.5 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-sm text-slate-900">{s.sheet}</span>
                            {diff === 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                                <Check className="w-3.5 h-3.5" />
                                <span>Khớp</span>
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold">
                                Lệch {diff > 0 ? '+' : '−'}
                                {formatVnd(Math.abs(diff))}
                              </span>
                            )}
                          </div>
                          {pendingConfirm && (
                            <span className="inline-block text-[11px] px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold">
                              Chờ xác nhận
                            </span>
                          )}
                          <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-lg p-2">
                            <div>
                              <div className="text-slate-500">Thêm</div>
                              <div className="font-bold text-emerald-700">{st.added}</div>
                            </div>
                            <div>
                              <div className="text-slate-500">Cập nhật</div>
                              <div className="font-bold text-blue-700">{st.updated}</div>
                            </div>
                            <div>
                              <div className="text-slate-500">Không đổi</div>
                              <div className="font-bold text-slate-800">{sameCount}</div>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-500">Tổng cước trong file:</span>
                              <span className="font-semibold text-slate-900">
                                {formatVnd(excelTotal)}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-500">Tổng cước trên web:</span>
                              <span className="font-semibold text-slate-900">
                                {formatVnd(webTotal)}
                              </span>
                            </div>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-500">Tiền phơi vừa thêm:</span>
                              <span
                                className={`font-semibold ${
                                  phoiNew.amount > 0 ? 'text-emerald-700' : 'text-slate-500'
                                }`}
                              >
                                {formatVnd(phoiNew.amount)}
                                {phoiNew.count > 0 ? ` (${phoiNew.count})` : ''}
                              </span>
                            </div>
                            {s.file_total && Number(s.file_total.diff) !== 0 && (
                              <div className="text-[11px] text-amber-800">
                                Ô tổng {s.file_total.cell} lệch{' '}
                                {formatVnd(Math.abs(Number(s.file_total.diff)))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="py-2.5 px-3 font-semibold">Tháng</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Thêm</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Cập nhật</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Không đổi</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Tổng cước trong file</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Tổng cước trên web</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Tiền phơi vừa thêm</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Đối chiếu</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sheets.slice(0, monthLimit).map((s) => {
                          const st = appliedStats[s.sheet] || { added: 0, updated: 0 };
                          const sameCount = getSheetSameCount(s);
                          const excelTotal = Number(s.totals?.excel?.cuoc_goc) || 0;
                          const webTotal = Number(s.totals?.web?.cuoc_goc) || 0;
                          const phoiNew = getSheetPhoiNew(s);
                          const diff = webTotal - excelTotal;
                          const pendingConfirm = s.needs_confirm && !confirmedSheets[s.sheet];

                          return (
                            <tr key={s.sheet} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3 font-bold text-slate-900">
                                <div className="flex items-center gap-1.5">
                                  <span>{s.sheet}</span>
                                  {pendingConfirm && (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold">
                                      Chờ xác nhận
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right font-semibold text-emerald-700">
                                {st.added}
                              </td>
                              <td className="py-2.5 px-3 text-right font-semibold text-blue-700">
                                {st.updated}
                              </td>
                              <td className="py-2.5 px-3 text-right text-slate-700">{sameCount}</td>
                              <td className="py-2.5 px-3 text-right font-medium text-slate-800">
                                {formatVnd(excelTotal)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-medium text-slate-800">
                                {formatVnd(webTotal)}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-medium ${
                                  phoiNew.amount > 0 ? 'text-emerald-700' : 'text-slate-500'
                                }`}
                              >
                                {formatVnd(phoiNew.amount)}
                                {phoiNew.count > 0 ? (
                                  <span className="text-[11px] text-slate-500"> ({phoiNew.count})</span>
                                ) : null}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                {diff === 0 ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                                    <Check className="w-3.5 h-3.5" />
                                    <span>Khớp</span>
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold">
                                    Lệch {diff > 0 ? '+' : '−'}
                                    {formatVnd(Math.abs(diff))}
                                  </span>
                                )}
                                {s.file_total && Number(s.file_total.diff) !== 0 && (
                                  <div className="text-[11px] text-amber-800 mt-0.5">
                                    Ô {s.file_total.cell} lệch{' '}
                                    {formatVnd(Math.abs(Number(s.file_total.diff)))}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {sheets.length > monthLimit && (
                    <div className="p-3 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => setMonthLimit((n) => n + PAGE_SIZE)}
                        className="w-full min-h-[40px] py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Xem thêm (còn {sheets.length - monthLimit} tháng)
                      </button>
                    </div>
                  )}
                </section>
              )}

              {/* 3g) CÁC PHẦN GẬP SẴN */}
              <div className="space-y-2.5">
                {/* 1. Đã vào nhưng nên xem lại (NHAC) */}
                {nhacEntries.length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                    <button
                      type="button"
                      aria-expanded={openNhac}
                      onClick={() => setOpenNhac((v) => !v)}
                      className="w-full min-h-[44px] px-4 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-left"
                    >
                      <span className="text-sm font-semibold text-slate-800">
                        Đã vào nhưng nên xem lại ({nhacEntries.length})
                      </span>
                      {openNhac ? (
                        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                    </button>

                    {openNhac && (
                      <div className="divide-y divide-slate-200 border-t border-slate-200">
                        {nhacGroups.map((group) => {
                          const isGroupOpen = Boolean(openNhacGroups[group.key]);
                          const groupLimit = nhacGroupLimits[group.key] || PAGE_SIZE;

                          return (
                            <div key={group.key}>
                              <button
                                type="button"
                                data-testid={`xl-nhac-nhom-${group.testIdKey}`}
                                aria-expanded={isGroupOpen}
                                onClick={() =>
                                  setOpenNhacGroups((prev) => ({
                                    ...prev,
                                    [group.key]: !prev[group.key]
                                  }))
                                }
                                className="w-full min-h-[44px] px-4 py-2.5 bg-white hover:bg-slate-50 flex items-center justify-between gap-2 text-left"
                              >
                                <span className="text-xs sm:text-sm font-semibold text-slate-800 break-words">
                                  {group.label}
                                </span>
                                <span className="inline-flex items-center gap-1.5 shrink-0 text-xs font-medium text-slate-500">
                                  <span>{group.items.length} ô</span>
                                  {isGroupOpen ? (
                                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                                  )}
                                </span>
                              </button>

                              {isGroupOpen && (
                                <div className="divide-y divide-slate-100 border-t border-slate-100 bg-slate-50/30">
                                  {group.items.slice(0, groupLimit).map((item) => (
                                    <div key={item.id} className="p-3 text-xs space-y-1">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="px-1.5 py-0.5 rounded bg-slate-100 font-bold text-slate-800">
                                          {item.sheet}
                                        </span>
                                        <span className="px-1.5 py-0.5 rounded bg-amber-100 font-mono font-bold text-amber-900">
                                          Ô {item.cell}
                                        </span>
                                        <span className="text-slate-600">
                                          Đang ghi: <strong>{formatRawValue(item.value)}</strong>
                                        </span>
                                      </div>
                                      <p className="text-slate-700 break-words">{item.message}</p>
                                      {!isEmptyVal(item.suggest) && (
                                        <p className="text-emerald-700 font-semibold">
                                          Gợi ý: {formatSuggestValue(item.field, item.suggest)}
                                        </p>
                                      )}
                                    </div>
                                  ))}
                                  {group.items.length > groupLimit && (
                                    <div className="p-3 bg-white">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setNhacGroupLimits((prev) => ({
                                            ...prev,
                                            [group.key]: groupLimit + PAGE_SIZE
                                          }))
                                        }
                                        className="w-full min-h-[40px] py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                      >
                                        Xem thêm (còn {group.items.length - groupLimit} dòng)
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* 2. Có trên web, không còn trong file (MISSING) */}
                {missingItems.length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                    <button
                      type="button"
                      onClick={() => setOpenMissing((v) => !v)}
                      className="w-full min-h-[44px] px-4 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-left"
                    >
                      <span className="text-sm font-semibold text-slate-800">
                        Có trên web, không còn trong file ({missingItems.length})
                      </span>
                      {openMissing ? (
                        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                    </button>

                    {openMissing && (
                      <div className="divide-y divide-slate-100">
                        <p className="px-3.5 py-2.5 text-xs text-slate-600 bg-slate-50/70">
                          Web giữ nguyên các chuyến này, không tự xóa khi file không còn.
                        </p>
                        {missingItems.slice(0, missingLimit).map((item) => (
                          <div key={item.key} className="p-3 text-xs space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 font-bold text-slate-800">
                                {item.sheet}
                              </span>
                              <span className="font-semibold text-slate-800">
                                {formatDateVN(item.label?.trip_date)}
                              </span>
                              <span className="text-slate-700">
                                {formatRawValue(item.label?.customer_name)}
                              </span>
                            </div>
                            <div className="text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                              <span>Tuyến: {formatRawValue(item.label?.route_name)}</span>
                              <span>Cont: {formatRawValue(item.label?.container_number)}</span>
                              <span>
                                Cước gốc: <strong>{formatVnd(Number(item.label?.cuoc_goc) || 0)}</strong>
                              </span>
                            </div>
                          </div>
                        ))}
                        {missingItems.length > missingLimit && (
                          <div className="p-3">
                            <button
                              type="button"
                              onClick={() => setMissingLimit((n) => n + PAGE_SIZE)}
                              className="w-full min-h-[40px] py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Xem thêm (còn {missingItems.length - missingLimit} dòng)
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* 3. Cột web chưa dùng (source_only, unknown) */}
                {unusedEntries.length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                    <button
                      type="button"
                      onClick={() => setOpenUnused((v) => !v)}
                      className="w-full min-h-[44px] px-4 py-2.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between text-left"
                    >
                      <span className="text-sm font-semibold text-slate-800">
                        Cột web chưa dùng ({unusedEntries.length})
                      </span>
                      {openUnused ? (
                        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                    </button>

                    {openUnused && (
                      <div className="divide-y divide-slate-100">
                        {unusedEntries.slice(0, unusedLimit).map((c) => (
                          <div key={c.id} className="p-3 text-xs space-y-0.5">
                            <div className="font-bold text-slate-800 break-words">{c.title}</div>
                            <div className="text-slate-600">{c.detail}</div>
                          </div>
                        ))}
                        {unusedEntries.length > unusedLimit && (
                          <div className="p-3">
                            <button
                              type="button"
                              onClick={() => setUnusedLimit((n) => n + PAGE_SIZE)}
                              className="w-full min-h-[40px] py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Xem thêm (còn {unusedEntries.length - unusedLimit} cột)
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 3h) HỎI XÁC NHẬN HOÀN TÁC NGAY TRONG MÀN (DIRECTOR) */}
        {(phase === 'result' || phase === 'paused') &&
          isDirector &&
          confirmingUndo &&
          appliedBatches.length > 0 && (
          <div className="px-4 sm:px-5 py-3 bg-rose-50 border-t border-rose-200 space-y-2.5 shrink-0">
            <p className="text-sm font-semibold text-rose-900">
              Hoàn tác sẽ gỡ các chuyến mới thêm và khôi phục số cũ cho{' '}
              {appliedBatches.length} đợt vừa ghi
              {(() => {
                const knownSheets = Array.from(
                  new Set(appliedBatches.map((b) => b.sheet).filter(Boolean))
                );
                return knownSheets.length > 0 ? ` (${knownSheets.join(', ')})` : '';
              })()}
              . Bạn chắc chắn muốn hoàn tác?
            </p>
            {uncertainSheets.length > 0 && (
              <p className="text-xs text-amber-900 font-medium">
                Lưu ý: Tháng {uncertainSheets.join(', ')} chưa rõ đã ghi chưa nên chưa nằm trong danh sách hoàn tác này.
              </p>
            )}
            {undoing && progressText && (
              <p className="text-xs text-rose-700 font-medium">{progressText}</p>
            )}
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={undoing}
                onClick={handleUndoRun}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold disabled:opacity-50"
              >
                {undoing ? 'Đang hoàn tác…' : 'Xác nhận hoàn tác'}
              </button>
              <button
                type="button"
                disabled={undoing}
                onClick={() => setConfirmingUndo(false)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-semibold disabled:opacity-50"
              >
                Không, giữ lại
              </button>
            </div>
          </div>
        )}

        {/* FOOTER */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <div>
            {(phase === 'result' || phase === 'paused') &&
              isDirector &&
              appliedBatches.length > 0 &&
              !confirmingUndo && (
              <button
                type="button"
                data-testid="xl-undo"
                disabled={isBusy}
                onClick={() => setConfirmingUndo(true)}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <RotateCcw className="w-4 h-4 shrink-0" />
                <span>{partialUndoSummary ? 'Hoàn tác phần còn lại' : 'Hoàn tác lần nhập này'}</span>
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 sm:ml-auto">
            {phase === 'result' && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  resetAllState();
                  loadBatches();
                }}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-sm font-semibold disabled:opacity-50"
              >
                Đưa file khác
              </button>
            )}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                if (!isBusy) onClose?.();
              }}
              className="w-full sm:w-auto min-h-[42px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
