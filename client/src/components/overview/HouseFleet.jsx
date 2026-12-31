import { formatVnd, signedVnd } from '../../data/unifiedBusinessData.js';

export default function HouseFleet({ trucks, total, onOpen }) {
  return (
    <section className="ov-panel ov-fleet" aria-label="Hiệu quả Đội xe nhà">
      <h2>Đội xe nhà</h2>
      {!trucks.length ? <p>Không có chuyến xe nhà trong kỳ được chọn</p> : (
        <table>
          <thead>
            <tr>
              <th>Biển số</th><th>Số chuyến</th><th>Cước gốc</th>
              <th className="ov-extra">Sau trừ 17%</th><th className="ov-extra">Dầu cấp (lít)</th>
              <th>Chi phí</th><th>Chênh lệch</th>
            </tr>
          </thead>
          <tbody>
            {[...trucks, total].map(truck => (
              <tr key={truck.plate ?? 'total'} onClick={e => onOpen(truck, e.currentTarget.querySelector('button'))}>
                <td><button>{truck.plate ?? 'Tổng cộng'}</button></td>
                <td>{truck.trip_count}</td>
                <td data-name="Cước gốc">{formatVnd(truck.cuoc_goc)}</td>
                <td className="ov-extra">{formatVnd(truck.cuoc_sau_tru_17)}</td>
                <td className="ov-extra">{truck.fuel_liters.toLocaleString('vi-VN')}</td>
                <td data-name="Chi phí">{formatVnd(truck.total_cost)}</td>
                <td data-name="Chênh lệch" className={truck.diff < 0 ? 'ov-loss' : 'ov-gain'}>
                  {signedVnd(truck.diff)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function TruckSummary({ truck }) {
  return (
    <dl className="ov-truck-details">
      {[
        ['Cước sau trừ 17%', formatVnd(truck.cuoc_sau_tru_17)],
        ['Vé cầu đường', formatVnd(truck.toll)],
        ['Phát sinh', formatVnd(truck.phat_sinh)],
        ['Phí nâng', formatVnd(truck.phi_nang)],
        ['Phí hạ', formatVnd(truck.phi_ha)],
        ['Dầu cấp', `${truck.fuel_liters.toLocaleString('vi-VN')} lít`],
        ['Tiền dầu ghi nhận', formatVnd(truck.fuel_cost)]
      ].map(([label, amount]) => (
        <div key={label}><dt>{label}</dt><dd>{amount}</dd></div>
      ))}
    </dl>
  );
}
