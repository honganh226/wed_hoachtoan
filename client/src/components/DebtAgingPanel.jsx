import React from 'react';
import { DEBT_BUCKETS } from '../utils/debtAging.js';
import { formatVnd } from '../data/unifiedBusinessData';

const BUCKET_STYLES = {
  d0_30: {
    idle: 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100',
    active: 'bg-slate-100 border-slate-600 text-slate-950 ring-2 ring-slate-400/60',
    label: 'text-slate-600',
    amount: 'text-slate-900',
    bar: 'bg-slate-400'
  },
  d31_60: {
    idle: 'bg-amber-50/70 border-amber-200 text-amber-900 hover:bg-amber-100/80',
    active: 'bg-amber-100 border-amber-600 text-amber-950 ring-2 ring-amber-400/70',
    label: 'text-amber-800',
    amount: 'text-amber-950',
    bar: 'bg-amber-400'
  },
  d61_90: {
    idle: 'bg-orange-50 border-orange-300 text-orange-900 hover:bg-orange-100',
    active: 'bg-orange-100 border-orange-600 text-orange-950 ring-2 ring-orange-400/70',
    label: 'text-orange-800',
    amount: 'text-orange-950',
    bar: 'bg-orange-500'
  },
  d90: {
    idle: 'bg-rose-50 border-rose-300 text-rose-900 hover:bg-rose-100',
    active: 'bg-rose-100 border-rose-600 text-rose-950 ring-2 ring-rose-400/70',
    label: 'text-rose-800',
    amount: 'text-rose-950',
    bar: 'bg-rose-600'
  },
  unknown: {
    idle: 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200/70',
    active: 'bg-slate-200 border-slate-600 text-slate-900 ring-2 ring-slate-400/70',
    label: 'text-slate-600',
    amount: 'text-slate-800',
    bar: 'bg-slate-500'
  }
};

export default function DebtAgingPanel({ summary, filter, onFilter }) {
  if (!summary) return null;

  const total = summary.total ?? 0;
  const buckets = summary.buckets || {};
  const overdueAmount = summary.overdueAmount ?? 0;
  const overdueCustomers = summary.overdueCustomers ?? 0;
  const noTermAmount = summary.noTermAmount ?? 0;
  const promiseToday = summary.promiseToday ?? 0;
  const promiseMissed = summary.promiseMissed ?? 0;

  const toggleFilter = (key) => {
    if (!onFilter) return;
    onFilter(filter === key ? null : key);
  };

  const visibleBuckets = DEBT_BUCKETS.filter((b) => {
    const amount = buckets[b.key]?.amount ?? 0;
    if (b.key === 'unknown') return amount > 0;
    return true;
  });

  const barBuckets =
    total > 0
      ? DEBT_BUCKETS.filter((b) => (buckets[b.key]?.amount ?? 0) > 0)
      : [];

  const hasSubFilters =
    overdueAmount > 0 ||
    overdueCustomers > 0 ||
    promiseToday > 0 ||
    promiseMissed > 0;

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 shadow-xs space-y-3">
      <div>
        <h2 className="text-sm font-bold text-slate-900">Nợ cước theo số ngày</h2>
        <p className="text-[11px] text-slate-500 mt-0.5">
          Tính từ ngày chạy đến hôm nay, chỉ gồm tiền cước.
        </p>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {visibleBuckets.map((b) => {
          const item = buckets[b.key] || { amount: 0, customers: 0 };
          const amount = item.amount ?? 0;
          const customersCount = item.customers ?? 0;
          const isActive = filter === b.key;
          const style = BUCKET_STYLES[b.key] || BUCKET_STYLES.unknown;

          return (
            <button
              key={b.key}
              type="button"
              data-testid={`debt-bucket-${b.key}`}
              aria-pressed={isActive}
              onClick={() => toggleFilter(b.key)}
              className={`text-left p-2.5 sm:p-3 rounded-lg border transition-all cursor-pointer ${
                isActive ? style.active : style.idle
              }`}
            >
              <span className={`block text-[11px] font-semibold ${style.label}`}>
                {b.label}
              </span>
              <span className={`block text-sm sm:text-base font-bold font-mono mt-1 ${style.amount}`}>
                {formatVnd(amount)}
              </span>
              <span className="block text-[11px] text-slate-600 mt-0.5">
                {customersCount} khách
              </span>
            </button>
          );
        })}
      </div>

      {total > 0 && barBuckets.length > 0 && (
        <div
          aria-hidden="true"
          className="h-2 w-full rounded-full overflow-hidden flex bg-slate-100"
        >
          {barBuckets.map((b) => {
            const amount = buckets[b.key]?.amount ?? 0;
            const style = BUCKET_STYLES[b.key] || BUCKET_STYLES.unknown;
            const pct = (amount / total) * 100;
            return (
              <div
                key={b.key}
                className={`h-full ${style.bar}`}
                style={{ width: `${pct}%` }}
                title={`${b.label}: ${formatVnd(amount)}`}
              />
            );
          })}
        </div>
      )}

      {(hasSubFilters || noTermAmount > 0) && (
        <div className="space-y-2 pt-0.5">
          {hasSubFilters && (
            <div className="flex flex-wrap items-center gap-2">
              {(overdueAmount > 0 || overdueCustomers > 0) && (
                <button
                  type="button"
                  data-testid="debt-filter-overdue"
                  aria-pressed={filter === 'OVERDUE'}
                  onClick={() => toggleFilter('OVERDUE')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                    filter === 'OVERDUE'
                      ? 'bg-rose-600 text-white border-rose-700 ring-2 ring-rose-300'
                      : 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                  }`}
                >
                  Quá hạn: {formatVnd(overdueAmount)} · {overdueCustomers} khách
                </button>
              )}

              {promiseToday > 0 && (
                <button
                  type="button"
                  data-testid="debt-filter-promise-today"
                  aria-pressed={filter === 'PROMISE_TODAY'}
                  onClick={() => toggleFilter('PROMISE_TODAY')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                    filter === 'PROMISE_TODAY'
                      ? 'bg-amber-600 text-white border-amber-700 ring-2 ring-amber-300'
                      : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  Hẹn trả hôm nay: {promiseToday} khách
                </button>
              )}

              {promiseMissed > 0 && (
                <button
                  type="button"
                  data-testid="debt-filter-promise-missed"
                  aria-pressed={filter === 'PROMISE_MISSED'}
                  onClick={() => toggleFilter('PROMISE_MISSED')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                    filter === 'PROMISE_MISSED'
                      ? 'bg-rose-700 text-white border-rose-800 ring-2 ring-rose-300'
                      : 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100'
                  }`}
                >
                  Lỡ hẹn: {promiseMissed} khách
                </button>
              )}
            </div>
          )}

          {noTermAmount > 0 && (
            <p className="text-[11px] text-slate-600">
              Chưa có hạn trả: {formatVnd(noTermAmount)}. Mở từng khách để đặt hạn.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
