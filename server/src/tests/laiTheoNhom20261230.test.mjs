import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAggregateMetrics, withAllocatedCosts } from '../../../client/src/utils/tripFinancials.js';
import { signedVnd } from '../../../client/src/data/unifiedBusinessData.js';
import { profitBreakdown } from '../../../client/src/utils/profitBreakdown.js';

const manual = { is_grouped: true, group_id: 1, allocation_status: 'MANUAL' };
const first = Object.freeze({
  ...manual, vehicle_plate: '15A', customer_name: 'A', route_name: 'Cảng',
  cuoc_goc: 2000000, tien_duong: 300000, cuoc_ra: 800000,
  allocated_toll: 0, allocated_subcontractor_cost: 200000
});
const second = {
  ...manual, so_xe: '15B', customer_name: 'B', route_name: 'Kho',
  tien_duong: 0, cuoc_ra: 0, allocated_toll: 300000, allocated_subcontractor_cost: 600000
};
const pending = { is_grouped: true, group_id: 2, allocation_status: 'UNALLOCATED', tien_duong: 50000 };

test('Ba cách gom đều giữ đủ chuyến và khớp tổng kỳ', () => {
  const trips = [first, second, pending, { is_subcontractor: true, cuoc_ra: 50000, dau_liters: 5 }];
  const expected = computeAggregateMetrics(trips);
  for (const dimension of ['VEHICLE', 'ROUTE', 'CUSTOMER']) {
    const { rows, total } = profitBreakdown(trips, dimension);
    for (const field of ['totalChenhLechSauTru17', 'totalChenhLechTruocTruGoc', 'totalChiPhiCongTy', 'completedCount']) {
      assert.equal(rows.reduce((sum, row) => sum + row.metrics[field], 0), expected[field]);
      assert.equal(total[field], expected[field]);
    }
    const originals = rows.flatMap((row) => row.trips);
    for (const trip of trips) assert.equal(originals.filter((t) => t === trip).length, 1);
    assert.equal(rows.reduce((sum, row) => sum + row.unallocatedCount, 0), 1);
    assert.equal(total.missingFuelPriceTrips, 1);
  }
});

test('Hai khách nhận đúng phần chi phí, kể cả số 0', () => {
  const { rows } = profitBreakdown([first, second], 'CUSTOMER');
  assert.equal(rows.find((r) => r.label === 'A').metrics.totalChiPhiCongTy, 200000);
  assert.equal(rows.find((r) => r.label === 'B').metrics.totalChiPhiCongTy, 900000);
  assert.equal(withAllocatedCosts({ ...first, allocated_subcontractor_cost: 0 }).cuoc_ra, 0);
  assert.equal(withAllocatedCosts({ ...first, allocated_toll: null }).tien_duong, 300000);
  assert.equal(withAllocatedCosts(pending), pending);
  assert.equal(profitBreakdown([pending, { is_grouped: true }], 'ROUTE').rows[0].unallocatedCount, 2);
});

test('Giữ dấu lỗ và định dạng tiền', () => {
  const loss = profitBreakdown([{ tien_duong: 1000 }], 'VEHICLE').rows[0];
  assert.equal(signedVnd(loss.metrics.totalChenhLechSauTru17), '−1.000 đ');
  assert.equal(signedVnd(1000), '+1.000 đ');
  assert.equal(signedVnd(0), '0 đ');
  for (const invalid of [null, undefined, NaN]) assert.equal(signedVnd(invalid), '—');
});

test('Gộp hoa thường, khoảng trắng và Unicode, giữ riêng tên gần giống', () => {
  for (const [dimension, field, empty] of [
    ['ROUTE', 'route_name', 'Chưa ghi tuyến'], ['CUSTOMER', 'customer_name', 'Chưa ghi khách']
  ]) {
    const trips = [' Hải Phòng ', 'HẢI   PHÒNG'.normalize('NFD'), 'Hai Phòng', '  '].map((name) => ({ [field]: name }));
    const { rows } = profitBreakdown(trips, dimension);
    assert.equal(rows.length, 3);
    assert.equal(rows.find((r) => r.label === 'Hải Phòng').trips.length, 2);
    assert.ok(rows.some((r) => r.label === empty));
  }
});

test('Biển trống và ký hiệu thanh toán không làm mất chuyến', () => {
  const trips = ['', ' ', 'Xe ngoài', 'ĐÃ TT', 'MẸ ĐÃ TT'].map((vehicle_plate) => ({ vehicle_plate }));
  trips.push({ is_subcontractor: true }, { is_subcontractor: true, vehicle_plate: '15A' });
  const { rows } = profitBreakdown(trips, 'VEHICLE');
  assert.equal(rows.find((r) => r.label === 'Chưa ghi biển số').trips.length, 5);
  assert.equal(rows.find((r) => r.isSubcontract).trips.length, 2);
});

test('Kỳ trống', () => {
  assert.deepEqual(profitBreakdown([], 'ROUTE'), { rows: [], total: computeAggregateMetrics([]) });
});

test('Cước gốc 2 triệu, tiền đường 300 nghìn', () => {
  const { total } = profitBreakdown([{ cuoc_goc: 2000000, tien_duong: 300000, cuoc_ra: 0 }], 'VEHICLE');
  assert.equal(total.totalVat8, 160000);
  assert.equal(total.totalCuocCoVat, 2160000);
  assert.equal(total.totalKhoanTru17, 367200);
  assert.equal(total.totalCuocSauTru17, 1792800);
  assert.equal(total.totalChenhLechSauTru17, 1492800);
});

for (const [status, shares, expected, pendingCount] of [
  ['MANUAL', [0, 300000], [0, 300000], 0],
  ['PROPORTIONAL', [100000, 200000], [100000, 200000], 0],
  ['PROPORTIONAL', [null, null], [300000, 0], 1],
  ['UNALLOCATED', [100000, 200000], [300000, 0], 1]
]) {
  test(`Hai xe chung tiền đường: ${status}, chưa chia mỗi xe ${pendingCount}`, () => {
    const trips = shares.map((allocated_toll, i) => ({
      ...manual, allocation_status: status, vehicle_plate: i ? '15B' : '15A',
      tien_duong: i ? 0 : 300000, allocated_toll, allocated_subcontractor_cost: null,
      cuoc_goc: 2000000
    }));
    const { rows, total } = profitBreakdown(trips, 'VEHICLE');
    assert.equal(total.totalToll, 300000);
    trips.forEach((trip, i) => {
      const row = rows.find((r) => r.label === trip.vehicle_plate);
      assert.equal(row.unallocatedCount, pendingCount);
      assert.equal(row.metrics.totalToll, expected[i]);
      assert.equal(row.metrics.totalChenhLechSauTru17, 1792800 - expected[i]);
      assert.deepEqual(computeAggregateMetrics([trip]), row.metrics);
    });
  });
}

test('Chia cước ra cho hai khách không chuyển công nợ giữa các chuyến', () => {
  const trips = [
    { ...first, is_subcontractor: true, sub_paid_amount: 500000 },
    { ...second, is_subcontractor: true, subcontractor_payment_status: 'DA_TT' }
  ];
  const before = computeAggregateMetrics(trips.map((t) => ({ ...t, is_grouped: false })));
  const { rows, total } = profitBreakdown(trips, 'CUSTOMER');
  assert.equal(total.totalDaTraNhaXe, 500000);
  assert.equal(total.totalConPhaiTraNhaXe, 300000);
  for (const field of ['totalDaTraNhaXe', 'totalConPhaiTraNhaXe']) {
    assert.equal(total[field], before[field]);
    assert.equal(rows.find((r) => r.label === 'A').metrics[field], before[field]);
    assert.equal(rows.find((r) => r.label === 'B').metrics[field], 0);
  }
  assert.equal(computeAggregateMetrics([trips[0]]).totalCuocRa, 200000);
  assert.equal(computeAggregateMetrics([trips[1]]).totalCuocRa, 600000);
});

test('Nhóm qua tháng 10 và 11 giữ tổng chi phí và chênh lệch trước chia', () => {
  const trips = [{ ...first, trip_date: '2026-10-31' }, { ...second, trip_date: '2026-11-01' }];
  const before = computeAggregateMetrics(trips.map((t) => ({ ...t, is_grouped: false })));
  const [oct, nov] = ['2026-10', '2026-11'].map((month) =>
    computeAggregateMetrics(trips.filter((t) => t.trip_date.startsWith(month)))
  );
  assert.equal(oct.totalChiPhiCongTy, 200000);
  assert.equal(nov.totalChiPhiCongTy, 900000);
  for (const field of ['totalChiPhiCongTy', 'totalChenhLechSauTru17', 'totalChenhLechTruocTruGoc']) {
    assert.equal(oct[field] + nov[field], before[field]);
  }
});
