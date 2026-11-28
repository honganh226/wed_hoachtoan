import React, { useEffect, useState } from 'react';
import { getBandwidthMode, subscribeBandwidthMode, refreshPendingBusinessData } from '../services/bandwidthState.js';

export default function BandwidthBanner({ currentUser }) {
  const [mode, setMode] = useState(getBandwidthMode);
  useEffect(() => subscribeBandwidthMode(setMode), []);
  if (!currentUser) return null;
  return <>
    {mode.critical && <div role="alert" className="border border-rose-300 bg-rose-50 text-rose-900 rounded-xl p-3 text-sm">
      Sắp hết hạn mức băng thông tháng, hạn chế mở báo cáo.
    </div>}
    {mode.savingMode && <div className="border border-amber-300 bg-amber-50 text-amber-900 rounded-xl p-3 text-sm flex flex-wrap gap-3 items-center justify-between">
      <span>Chế độ tiết kiệm: dữ liệu chỉ tải lại khi bạn yêu cầu.</span>
      <button type="button" onClick={refreshPendingBusinessData} className="font-semibold underline">
        {mode.pending ? 'Có dữ liệu mới — bấm để tải' : 'Tải lại dữ liệu'}
      </button>
    </div>}
  </>;
}
