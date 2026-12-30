import React, { useState } from 'react';
import { saveTripDueDateApi } from '../services/api.js';

function formatDdMmYyyy(iso) {
  if (!iso || typeof iso !== 'string') return '';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export default function TripDueDateCell({ trip, aging, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const hasDebt = (aging?.balance ?? trip?.balance ?? 0) > 0;
  const dueDate = aging?.dueDate || null;
  const overdueDays = aging?.overdueDays ?? 0;
  const hasCustomDue = Boolean(trip?.due_date);

  const stopEvent = (e) => {
    e.stopPropagation();
  };

  const stopEnter = (e) => {
    if (e.key === 'Enter') {
      e.stopPropagation();
    }
  };

  const openEdit = (e) => {
    e.stopPropagation();
    setValue(trip?.due_date || aging?.dueDate || '');
    setError(null);
    setEditing(true);
  };

  const handleCancel = (e) => {
    e?.stopPropagation();
    if (saving) return;
    setEditing(false);
    setError(null);
  };

  const submitDueDate = async (nextDue) => {
    if (saving) return;
    setSaving(true);
    setError(null);

    const res = await saveTripDueDateApi({
      trip_id: trip.id,
      due_date: nextDue,
      old_due_date: trip.due_date ?? null
    });

    setSaving(false);

    if (res && res.success) {
      setEditing(false);
      setError(null);
      onSaved?.();
    } else {
      setError(res?.error || 'Không thể lưu hạn trả. Vui lòng thử lại.');
    }
  };

  const handleSave = (e) => {
    e?.stopPropagation();
    const trimmed = value.trim();
    if (!trimmed) {
      setError('Vui lòng chọn ngày hạn trả.');
      return;
    }
    submitDueDate(trimmed);
  };

  const handleClear = (e) => {
    e.stopPropagation();
    submitDueDate(null);
  };

  if (editing) {
    return (
      <div
        onClick={stopEvent}
        onKeyDown={stopEnter}
        className="space-y-1.5 min-w-[170px]"
      >
        <input
          type="date"
          data-testid="due-input"
          value={value}
          disabled={saving}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              handleSave();
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              handleCancel();
            }
          }}
          className="w-full px-1.5 py-1 text-base sm:text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
        />

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid="due-save"
            disabled={saving}
            onClick={handleSave}
            className="px-2 py-0.5 rounded bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? 'Đang lưu...' : 'Lưu'}
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={handleCancel}
            className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Hủy
          </button>

          {hasCustomDue && (
            <button
              type="button"
              data-testid="due-clear"
              disabled={saving}
              onClick={handleClear}
              className="px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Bỏ hạn riêng
            </button>
          )}
        </div>

        {error && (
          <div role="alert" className="text-[11px] text-rose-600 whitespace-normal">
            {error}
          </div>
        )}
      </div>
    );
  }

  const tripDateLabel = formatDdMmYyyy(trip?.trip_date);
  const editAriaLabel = tripDateLabel
    ? `Sửa hạn trả chuyến ngày ${tripDateLabel}`
    : 'Sửa hạn trả chuyến';

  return (
    <div onClick={stopEvent} onKeyDown={stopEnter}>
      <div className="flex items-center gap-1.5">
        {dueDate ? (
          <span className="font-mono text-slate-700">{formatDdMmYyyy(dueDate)}</span>
        ) : (
          <span className="text-slate-400">Chưa có hạn</span>
        )}
        {hasDebt && (
          <button
            type="button"
            data-testid={`due-edit-${trip.id}`}
            aria-label={editAriaLabel}
            onClick={openEdit}
            className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 hover:underline cursor-pointer"
          >
            Sửa
          </button>
        )}
      </div>

      {hasCustomDue && (
        <div className="text-[10px] font-semibold text-blue-700">Hạn riêng</div>
      )}

      {dueDate && overdueDays > 0 && (
        <div className="text-[10px] font-semibold text-rose-600">
          Quá {overdueDays} ngày
        </div>
      )}
    </div>
  );
}
