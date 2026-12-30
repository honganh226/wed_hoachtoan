import React, { useState, useEffect, useRef, useId } from 'react';
import { saveCustomerTermsApi } from '../services/api.js';
import { tripAging } from '../utils/debtAging.js';

function formatDdMmYyyy(iso) {
  if (!iso || typeof iso !== 'string') return '';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export default function CustomerTermsForm({ customer, onSaved }) {
  const idPrefix = useId();
  const creditDaysId = `${idPrefix}-credit-days`;
  const creditFromId = `${idPrefix}-credit-from`;
  const promiseDateId = `${idPrefix}-promise-date`;
  const noteId = `${idPrefix}-note`;

  const terms = customer?.terms || {};
  const customerName = customer?.name || '';
  const incomingVersion = terms._version ?? null;
  const incomingCreditDays =
    terms.credit_days === null || terms.credit_days === undefined
      ? ''
      : String(terms.credit_days);
  const incomingCreditFrom = terms.credit_from || 'MONTH_END';
  const incomingPromiseDate = terms.promise_date || '';
  const incomingPromiseNote = terms.promise_note || '';

  const [creditDays, setCreditDays] = useState(incomingCreditDays);
  const [creditFrom, setCreditFrom] = useState(incomingCreditFrom);
  const [promiseDate, setPromiseDate] = useState(incomingPromiseDate);
  const [promiseNote, setPromiseNote] = useState(incomingPromiseNote);
  const [currentVersion, setCurrentVersion] = useState(incomingVersion);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);
  const [isConflict, setIsConflict] = useState(false);

  const dirtyRef = useRef({
    creditDays: false,
    creditFrom: false,
    promiseDate: false,
    promiseNote: false
  });
  const prevCustomerRef = useRef(customerName);
  const prevVersionRef = useRef(incomingVersion);
  const forceReloadRef = useRef(false);

  useEffect(() => {
    const customerChanged = prevCustomerRef.current !== customerName;
    const versionChanged = prevVersionRef.current !== incomingVersion;

    if (customerChanged) {
      prevCustomerRef.current = customerName;
      prevVersionRef.current = incomingVersion;
      forceReloadRef.current = false;
      dirtyRef.current = {
        creditDays: false,
        creditFrom: false,
        promiseDate: false,
        promiseNote: false
      };
      setCreditDays(incomingCreditDays);
      setCreditFrom(incomingCreditFrom);
      setPromiseDate(incomingPromiseDate);
      setPromiseNote(incomingPromiseNote);
      setCurrentVersion(incomingVersion);
      setSaved(false);
      setError(null);
      setIsConflict(false);
      return;
    }

    if (versionChanged || forceReloadRef.current) {
      prevVersionRef.current = incomingVersion;
      const force = forceReloadRef.current;
      forceReloadRef.current = false;
      setCurrentVersion(incomingVersion);

      if (force || !dirtyRef.current.creditDays) {
        setCreditDays(incomingCreditDays);
      }
      if (force || !dirtyRef.current.creditFrom) {
        setCreditFrom(incomingCreditFrom);
      }
      if (force || !dirtyRef.current.promiseDate) {
        setPromiseDate(incomingPromiseDate);
      }
      if (force || !dirtyRef.current.promiseNote) {
        setPromiseNote(incomingPromiseNote);
      }
    }
  }, [
    customerName,
    incomingVersion,
    incomingCreditDays,
    incomingCreditFrom,
    incomingPromiseDate,
    incomingPromiseNote
  ]);

  const handleCreditDaysChange = (e) => {
    dirtyRef.current.creditDays = true;
    forceReloadRef.current = false;
    setCreditDays(e.target.value);
    setSaved(false);
    setError(null);
    setIsConflict(false);
  };

  const handleCreditFromChange = (e) => {
    dirtyRef.current.creditFrom = true;
    forceReloadRef.current = false;
    setCreditFrom(e.target.value);
    setSaved(false);
    setError(null);
    setIsConflict(false);
  };

  const handlePromiseDateChange = (e) => {
    dirtyRef.current.promiseDate = true;
    forceReloadRef.current = false;
    setPromiseDate(e.target.value);
    setSaved(false);
    setError(null);
    setIsConflict(false);
  };

  const handlePromiseNoteChange = (e) => {
    dirtyRef.current.promiseNote = true;
    forceReloadRef.current = false;
    setPromiseNote(e.target.value);
    setSaved(false);
    setError(null);
    setIsConflict(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (saving) return;

    const trimmedDays = creditDays.trim();
    let parsedDays = null;
    if (trimmedDays !== '') {
      const n = Number(trimmedDays);
      if (!Number.isInteger(n) || n < 0 || n > 365) {
        setError('Số ngày cho nợ phải là số nguyên từ 0 đến 365.');
        setIsConflict(false);
        setSaved(false);
        return;
      }
      parsedDays = n;
    }

    if (promiseNote.length > 200) {
      setError('Ghi chú tối đa 200 ký tự.');
      setIsConflict(false);
      setSaved(false);
      return;
    }

    setSaving(true);
    setError(null);
    setIsConflict(false);
    setSaved(false);

    const res = await saveCustomerTermsApi({
      customer_name: customerName,
      credit_days: parsedDays,
      credit_from: creditFrom,
      promise_date: promiseDate.trim() ? promiseDate.trim() : null,
      promise_note: promiseNote,
      version: currentVersion
    });

    setSaving(false);

    if (res && res.success) {
      dirtyRef.current = {
        creditDays: false,
        creditFrom: false,
        promiseDate: false,
        promiseNote: false
      };
      if (res.data && res.data._version !== undefined) {
        prevVersionRef.current = res.data._version;
        setCurrentVersion(res.data._version);
      }
      setSaved(true);
      setError(null);
      setIsConflict(false);
      onSaved?.();
    } else {
      setSaved(false);
      setIsConflict(res?.status === 409);
      setError(res?.error || 'Không thể lưu hạn trả. Vui lòng thử lại.');
    }
  };

  const handleReload = (e) => {
    e.stopPropagation();
    dirtyRef.current = {
      creditDays: false,
      creditFrom: false,
      promiseDate: false,
      promiseNote: false
    };
    forceReloadRef.current = true;
    setCreditDays(incomingCreditDays);
    setCreditFrom(incomingCreditFrom);
    setPromiseDate(incomingPromiseDate);
    setPromiseNote(incomingPromiseNote);
    setCurrentVersion(incomingVersion);
    setError(null);
    setIsConflict(false);
    setSaved(false);
    onSaved?.();
  };

  const trimmedDaysForExample = creditDays.trim();
  const parsedExampleDays =
    trimmedDaysForExample !== '' ? Number(trimmedDaysForExample) : null;
  const hasValidExampleDays =
    parsedExampleDays !== null &&
    Number.isInteger(parsedExampleDays) &&
    parsedExampleDays >= 0 &&
    parsedExampleDays <= 365;
  const exampleDueDate = hasValidExampleDays
    ? tripAging(
        { trip_date: '2026-11-05', balance: 1 },
        { credit_days: parsedExampleDays, credit_from: creditFrom },
        '2026-11-05'
      ).dueDate
    : null;

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      onClick={(e) => e.stopPropagation()}
      className="bg-white rounded-lg border border-slate-200 p-3 mb-3 space-y-2.5"
    >
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
        <div>
          <label
            htmlFor={creditDaysId}
            className="block text-[11px] font-semibold text-slate-700 mb-1"
          >
            Cho nợ (số ngày)
          </label>
          <input
            id={creditDaysId}
            data-testid="terms-credit-days"
            type="number"
            min={0}
            max={365}
            step={1}
            inputMode="numeric"
            placeholder="Chưa đặt"
            value={creditDays}
            onChange={handleCreditDaysChange}
            className="w-full px-2.5 py-1.5 text-base sm:text-xs border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div>
          <label
            htmlFor={creditFromId}
            className="block text-[11px] font-semibold text-slate-700 mb-1"
          >
            Tính từ
          </label>
          <select
            id={creditFromId}
            data-testid="terms-credit-from"
            value={creditFrom}
            onChange={handleCreditFromChange}
            className="w-full px-2.5 py-1.5 text-base sm:text-xs border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="MONTH_END">Cuối tháng của chuyến</option>
            <option value="TRIP_DATE">Ngày chạy</option>
          </select>
        </div>

        <div>
          <label
            htmlFor={promiseDateId}
            className="block text-[11px] font-semibold text-slate-700 mb-1"
          >
            Ngày khách hẹn trả
          </label>
          <input
            id={promiseDateId}
            data-testid="terms-promise-date"
            type="date"
            value={promiseDate}
            onChange={handlePromiseDateChange}
            className="w-full px-2.5 py-1.5 text-base sm:text-xs border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div>
          <label
            htmlFor={noteId}
            className="block text-[11px] font-semibold text-slate-700 mb-1"
          >
            Ghi chú
          </label>
          <input
            id={noteId}
            data-testid="terms-note"
            type="text"
            maxLength={200}
            value={promiseNote}
            onChange={handlePromiseNoteChange}
            placeholder="Ghi chú hẹn trả..."
            className="w-full px-2.5 py-1.5 text-base sm:text-xs border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      {exampleDueDate && (
        <p className="text-[11px] text-blue-800 font-medium">
          Ví dụ chuyến 05/11/2026: hạn trả {formatDdMmYyyy(exampleDueDate)}.
        </p>
      )}

      <p className="text-[11px] text-slate-500">
        Chuyến có ghi CN 30/60/90 ngày thì theo số ngày của chuyến đó. Muốn khác cho một chuyến, bấm Sửa ở cột Hạn trả.
      </p>

      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            data-testid="terms-save"
            disabled={saving}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? 'Đang lưu...' : 'Lưu hạn trả'}
          </button>

          {saved && (
            <span role="status" className="text-xs font-semibold text-emerald-700">
              Đã lưu
            </span>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 text-xs text-rose-700"
          >
            <span>{error}</span>
            {isConflict && (
              <button
                type="button"
                onClick={handleReload}
                className="px-2.5 py-1 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 text-xs font-semibold transition-colors cursor-pointer"
              >
                Tải lại
              </button>
            )}
          </div>
        )}
      </div>
    </form>
  );
}
