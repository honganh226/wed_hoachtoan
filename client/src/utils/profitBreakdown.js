import { computeAggregateMetrics, isUnallocated } from './tripFinancials.js';

export { isUnallocated };

export function profitBreakdown(trips, dimension) {
  const groups = new Map();
  for (const trip of trips) {
    const isSubcontract = dimension === 'VEHICLE' && Boolean(trip.is_subcontractor);
    let label;
    let key;
    if (dimension === 'VEHICLE') {
      const plate = String(trip.vehicle_plate || trip.so_xe || '').trim();
      const missing = ['', 'Xe ngoài', 'ĐÃ TT', 'MẸ ĐÃ TT'].includes(plate);
      label = isSubcontract ? 'Xe thuê ngoài' : missing ? 'Chưa ghi biển số' : plate;
      key = isSubcontract ? 'subcontract' : missing ? 'missing' : 'plate:' + plate;
    } else {
      const route = dimension === 'ROUTE';
      const name = String((route ? trip.route_name : trip.customer_name) ?? '')
        .trim().replace(/\s+/g, ' ').normalize('NFC');
      label = name || (route ? 'Chưa ghi tuyến' : 'Chưa ghi khách');
      key = dimension + ':' + name.toLowerCase();
    }
    if (!groups.has(key)) {
      groups.set(key, { key, label, trips: [], unallocatedCount: 0, isSubcontract });
    }
    const row = groups.get(key);
    row.trips.push(trip);
    if (isUnallocated(trip)) row.unallocatedCount += 1;
  }

  const rows = Array.from(groups.values(), (row) => ({
    ...row,
    metrics: computeAggregateMetrics(row.trips)
  }));
  return { rows, total: computeAggregateMetrics(trips) };
}
