import React, { useEffect, useState } from 'react';
import { fetchBandwidthUsage } from '../services/api.js';
import { applyBandwidthMode } from '../services/bandwidthState.js';

export default function BandwidthCard() {
  const [usage, setUsage] = useState(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true); setError('');
    try {
      const result = await fetchBandwidthUsage();
      if (!result.success) throw Error();
      setUsage(result.data); applyBandwidthMode(result.data);
    } catch { setError('Chưa tải được số liệu băng thông.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  const colors = usage?.level === 'normal' ? 'bg-emerald-500' : usage?.level === 'warning' ? 'bg-amber-500' : 'bg-rose-500';
  return <section className="border-b border-slate-700 pb-5 space-y-3" aria-label="Băng thông tháng này">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-bold">Băng thông tháng này {usage?.month || ''}</h3>
      <button type="button" disabled={loading} onClick={load} className="border border-slate-600 rounded-lg px-3 py-2 text-xs disabled:opacity-50">{loading ? 'Đang tải…' : 'Làm mới'}</button>
    </div>
    {error && <p role="alert" className="text-amber-300 text-xs">{error}</p>}
    {usage && <>
      <p className="text-sm">{(usage.totalBytes / 1e9).toFixed(3)} / {(usage.limitBytes / 1e9).toFixed(1)} GB ({usage.percent}%)</p>
      <div className="h-3 bg-slate-700 rounded-full overflow-hidden" role="progressbar" aria-label="Băng thông đã dùng" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, usage.percent)}>
        <div className={`h-full ${colors}`} style={{ width: `${Math.min(100, usage.percent)}%` }} />
      </div>
      <p className="text-xs text-slate-400">Gửi về trình duyệt: {(usage.httpBytes / 1e6).toFixed(1)} MB · Gửi lên Supabase: {(usage.supabaseBytes / 1e6).toFixed(1)} MB</p>
      <p className="text-xs text-slate-300">Cảnh báo {usage.thresholds.warning}% · Tiết kiệm {usage.thresholds.saving}% · Gần hết {usage.thresholds.critical}%</p>
      {usage.level !== 'normal' && <p role="status" className="text-sm text-amber-300">{usage.savingMode ? 'Đã bật chế độ tiết kiệm.' : 'Băng thông đã đến ngưỡng cảnh báo.'}</p>}
    </>}
    <p className="text-[11px] text-slate-400">Đây là số ước tính, chưa gồm TLS và header. Đối chiếu Render → Usage hằng tuần; số liệu trước khi cài bộ đếm chưa được tính.</p>
  </section>;
}
