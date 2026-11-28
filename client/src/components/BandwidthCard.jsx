import React, { useEffect, useState } from 'react';
import { fetchBandwidthStatusApi } from '../services/api.js';

// Thẻ "Băng thông tháng này" cho giám đốc (29/11/2026). Render Free: 5 GB gửi đi mỗi tháng.
const MODE = {
  normal: { label: 'Bình thường', bar: 'bg-emerald-500', text: 'text-emerald-300' },
  warn: { label: 'Cảnh báo (≥ 60%)', bar: 'bg-amber-400', text: 'text-amber-300' },
  saver: { label: 'Tiết kiệm (≥ 80%): tắt tự tải lại', bar: 'bg-orange-500', text: 'text-orange-300' },
  critical: { label: 'Sắp hết hạn mức (≥ 95%)', bar: 'bg-red-500', text: 'text-red-300' },
};

export default function BandwidthCard() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setLoading(true); setError('');
    try {
      const response = await fetchBandwidthStatusApi();
      if (!response.success) throw Error('fail');
      setStatus(response.data);
    } catch { setError('Chưa tải được số liệu băng thông. Vui lòng thử lại.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  const mode = MODE[status?.mode] || MODE.normal;
  const pct = Math.min(100, Number(status?.percent) || 0);
  const mb = (b) => `${(Number(b || 0) / 1024 / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB`;
  return <section className="space-y-3 border-b border-slate-700 pb-5" aria-label="Băng thông tháng này">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-bold text-base text-slate-100">Băng thông tháng này{status?.month ? ` (${status.month.split('-').reverse().join('/')})` : ''}</h3>
      <button type="button" onClick={load} disabled={loading} className="text-xs rounded-lg border border-slate-600 px-3 py-2 disabled:opacity-50">
        {loading ? 'Đang tải…' : 'Làm mới'}
      </button>
    </div>
    {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
    {status && <>
      <div className="h-3 w-full rounded-full bg-slate-800 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full ${mode.bar}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <span className="text-slate-200 font-semibold">{mb(status.used_bytes)} / {status.limit_gb} GB ({status.percent}%)</span>
        <span className={`font-semibold ${mode.text}`}>{mode.label}</span>
      </div>
      <p className="text-xs text-slate-400">Người dùng xem web: {mb(status.http_bytes)} · Gửi lên Supabase: {mb(status.supabase_bytes)}</p>
      <p className="text-[11px] text-slate-400">Ngưỡng: {status.thresholds.warn}% cảnh báo · {status.thresholds.saver}% tiết kiệm (tắt tự tải lại) · {status.thresholds.critical}% báo mọi người hạn chế mở báo cáo. Số trong web thấp hơn số Render tính một chút; đối chiếu Render → Usage hằng tuần.</p>
    </>}
  </section>;
}
