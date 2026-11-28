import React, { useEffect, useState } from 'react';
import { fetchDailySnapshotStatus } from '../services/api.js';

export default function DailySnapshotCard() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setLoading(true); setError('');
    try {
      const response = await fetchDailySnapshotStatus();
      if (!response.success) throw Error('Không tải được danh sách sao lưu theo ngày.');
      setStatus(response.data);
    } catch { setError('Chưa kết nối được nơi lưu bản sao. Vui lòng thử lại.'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  return <section className="space-y-3 border-b border-slate-700 pb-5" aria-label="Bản sao lưu theo ngày">
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-bold text-base text-slate-100">Bản sao lưu theo ngày</h3>
      <button type="button" onClick={load} disabled={loading} className="text-xs rounded-lg border border-slate-600 px-3 py-2 disabled:opacity-50">
        {loading ? 'Đang tải…' : 'Làm mới'}
      </button>
    </div>
    <p className="text-xs text-slate-400">Giữ {status?.keepDays ?? 30} ngày, tính cả hôm nay. Giờ Việt Nam.</p>
    {error && <p role="alert" className="text-xs text-amber-300">{error}</p>}
    {status && !status.configured && <p className="text-sm text-amber-300">Chưa cấu hình nơi lưu sao lưu theo ngày trên Supabase.</p>}
    {status?.configured && !status.ready && <p className="text-xs text-amber-300">Đang chờ dữ liệu được khôi phục đầy đủ.</p>}
    {status?.backups?.length > 0 ? <div className="overflow-x-auto max-h-72 rounded-lg border border-slate-700">
      <table className="w-full text-xs text-left">
        <thead className="bg-slate-950"><tr>
          <th className="p-2">Ngày lưu</th><th className="p-2">Giờ chụp</th><th className="p-2">Phiên bản dữ liệu</th><th className="p-2 text-right">Dung lượng</th>
        </tr></thead>
        <tbody>{status.backups.map(row => <tr key={row.id} className="border-t border-slate-700">
          <td className="p-2 whitespace-nowrap">{row.date.split('-').reverse().join('/')}</td>
          <td className="p-2 whitespace-nowrap">{new Date(row.updated_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</td>
          <td className="p-2 font-mono">r{row.revision}</td>
          <td className="p-2 text-right">{row.sizeKB == null ? '—' : `${row.sizeKB} KB`}</td>
        </tr>)}</tbody>
      </table>
    </div> : status?.configured && !error && <p className="text-sm text-slate-400">Chưa có bản sao lưu theo ngày.</p>}
    <p className="text-[11px] text-slate-400">“—”: chưa có thông tin dung lượng. Bản sao dùng để đối chiếu và khôi phục khi cần; việc khôi phục do chủ dự án quyết định.</p>
  </section>;
}
