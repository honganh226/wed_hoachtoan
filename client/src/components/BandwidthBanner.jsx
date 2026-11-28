import React, { useEffect, useState } from 'react';

// Dải thông báo băng thông cho mọi người dùng (29/11/2026).
// - Chế độ tiết kiệm/sắp hết: không tự tải lại khi có thay đổi -> hiện nút "Có dữ liệu mới".
// - Sắp hết hạn mức (critical): nhắc hạn chế mở báo cáo.
export default function BandwidthBanner() {
  const [mode, setMode] = useState(() => (typeof window !== 'undefined' && window.__bandwidthMode) || 'normal');
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const onMode = (e) => setMode(e.detail?.mode || 'normal');
    const onStale = () => setStale(true);
    const onChanged = () => setStale(false);
    window.addEventListener('bandwidth-mode', onMode);
    window.addEventListener('business-data-stale', onStale);
    window.addEventListener('business-data-changed', onChanged);
    return () => {
      window.removeEventListener('bandwidth-mode', onMode);
      window.removeEventListener('business-data-stale', onStale);
      window.removeEventListener('business-data-changed', onChanged);
    };
  }, []);
  if (mode !== 'critical' && !stale) return null;
  return <div className="space-y-2" role="status">
    {mode === 'critical' && <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800">
      Sắp hết hạn mức băng thông tháng này của máy chủ. Vui lòng hạn chế mở báo cáo, chỉ tải lại khi cần.
    </div>}
    {stale && <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
      <span>Có dữ liệu mới (đang ở chế độ tiết kiệm băng thông nên chưa tự tải lại).</span>
      <button type="button" className="rounded-lg bg-amber-600 px-3 py-1 font-semibold text-white"
        onClick={() => window.dispatchEvent(new CustomEvent('business-data-changed', { detail: { source: 'bandwidth_banner' } }))}>
        Tải dữ liệu mới
      </button>
    </div>}
  </div>;
}
