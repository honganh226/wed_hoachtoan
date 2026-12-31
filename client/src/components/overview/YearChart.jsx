import { useMemo, useState } from 'react';
import { computeAggregateMetrics, getTripAccountingMonth } from '../../utils/tripFinancials.js';
import { formatVnd } from '../../data/unifiedBusinessData.js';

function chartScale(values) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const rough = (high - low || 5_000_000) / 5;
  const base = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].find(n => n * base >= rough) * base);
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step) || (first === 0 ? 5 : 0);
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
  const [unit, divisor] = step >= 1e9 ? ['Tỷ đồng', 1e9] : step >= 1e6 ? ['Triệu đồng', 1e6]
    : step >= 1e3 ? ['Nghìn đồng', 1e3] : ['Đồng', 1];
  const span = (last - first) * step;
  const bottom = value => `${100 * (value - first * step) / span}%`;
  return { ticks, unit, divisor, span, bottom };
}

export default function YearChart({ trips, year }) {
  const [selected, setSelected] = useState(null);
  const months = useMemo(() => {
    const buckets = Array.from({ length: 12 }, () => []);
    for (const trip of trips) {
      const month = getTripAccountingMonth(trip);
      if (month.startsWith(`${year}-`)) buckets[Number(month.slice(5)) - 1]?.push(trip);
    }
    return buckets.map((bucket, index) => {
      const { totalCuocGoc: fare, totalChenhLechSauTru17: diff } = computeAggregateMetrics(bucket);
      return { month: index + 1, fare, diff };
    });
  }, [trips, year]);

  const { ticks, unit, divisor, span, bottom } = chartScale(months.flatMap(m => [m.fare, m.diff]));
  const bar = (value, kind) => (
    <i className={`ov-bar ${kind}${value < 0 ? ' negative' : ''}`}
      style={{ bottom: bottom(Math.min(0, value)), height: `${100 * Math.abs(value) / span}%` }} />
  );
  const description = m => `Tháng ${m.month} · Cước gốc ${formatVnd(m.fare)} · Chênh lệch ${formatVnd(m.diff)}`;

  return (
    <section className="ov-panel ov-chart">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2>Cước gốc và chênh lệch <small>{year}</small></h2>
        <small>{unit}</small>
      </div>
      <div className="ov-legend">
        <span><i />Cước gốc</span><span><i className="diff" />Chênh lệch</span>
      </div>
      <div className="ov-chart-scroll">
        <div className="ov-plot">
          {ticks.map(tick => (
            <div key={tick} className={tick === 0 ? 'ov-axis zero' : 'ov-axis'} style={{ bottom: bottom(tick) }}>
              <span>{(tick / divisor).toLocaleString('vi-VN')}</span>
            </div>
          ))}
          {months.map((m, i) => (
            <button key={m.month} aria-label={description(m)} aria-pressed={selected === i}
              onClick={() => setSelected(selected === i ? null : i)}>
              {bar(m.fare, 'fare')}{bar(m.diff, 'diff')}<span>{m.month}</span>
            </button>
          ))}
        </div>
      </div>
      <div aria-live="polite">
        {selected !== null && (
          <div className="ov-detail">
            Tháng {selected + 1} · Cước gốc <b>{formatVnd(months[selected].fare)}</b>
            {' · '}Chênh lệch <b>{formatVnd(months[selected].diff)}</b>
          </div>
        )}
      </div>
    </section>
  );
}
