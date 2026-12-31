import test from 'node:test';
import assert from 'node:assert/strict';
import { todayInVietnam } from '../../../client/src/utils/businessDate.js';
import { getTripAccountingMonth, getTripAccountingYear, computeAggregateMetrics } from '../../../client/src/utils/tripFinancials.js';
import {
  getDefaultReportYear, getReportYears, getReportYearsFromMonths, getYearPeriodRange
} from '../../../client/src/utils/reportYear.js';

const trips = [
  { id: 'a', trip_date: '2026-01-05', cuoc_goc: 100 },
  { id: 'b', trip_date: '2027-01-05', cuoc_goc: 200 },
  { id: 'c', source_sheet: 'T1-26', trip_date: '2025-01-15', cuoc_goc: 300 }
];
const counts = { '2026-01': 2, '2027-01': 1, '2062-02': 1 };
const current = todayInVietnam().slice(0, 4);

test('T1 theo năm hạch toán, ưu tiên sheet khi gõ sai ngày', () => {
  const january = year => trips.filter(t => getTripAccountingMonth(t) === year + '-01');
  assert.deepEqual(january('2026').map(t => t.id), ['a', 'c']);
  assert.deepEqual(january('2027').map(t => t.id), ['b']);
  const yearTrips = trips.filter(t => getTripAccountingYear(t) === '2026');
  assert.deepEqual(computeAggregateMetrics(yearTrips), computeAggregateMetrics([trips[0], trips[2]]));
  assert.equal(computeAggregateMetrics(yearTrips).totalCuocGoc, 400);
});

test('Năm mặc định có chuyến, không lấy năm tương lai', () => {
  const withTypo = [...trips, { trip_date: '2062-01-01' }];
  const expected = [...new Set(['2062', '2027', '2026', current])].sort().reverse();
  assert.deepEqual(getReportYears(withTypo), expected);
  assert.deepEqual(getReportYearsFromMonths(counts), expected);
  assert.equal(getDefaultReportYear(withTypo), current >= '2027' ? '2027' : '2026');
  assert.equal(getDefaultReportYear(counts), getDefaultReportYear(withTypo));
  assert.equal(getDefaultReportYear({ '2026-01': 1, '2027-02': 0 }), '2026');
  assert.equal(getDefaultReportYear([trips[0]]), '2026');
  assert.equal(getDefaultReportYear([]), current);
  assert.equal(getDefaultReportYear({ '2062-01': 1 }), current);
});

test('Khoảng tháng, quý, năm nhuận và kỳ không giới hạn', () => {
  assert.deepEqual(getYearPeriodRange('month_02', '2028'), { start_date: '2028-02-01', end_date: '2028-02-29' });
  assert.equal(getYearPeriodRange('month_02', 2027).end_date, '2027-02-28');
  assert.equal(getYearPeriodRange('month_12', 2027).end_date, '2027-12-31');
  assert.deepEqual(getYearPeriodRange('q_2', '2027'), { start_date: '2027-04-01', end_date: '2027-06-30' });
  assert.deepEqual(getYearPeriodRange('all', '2027'), {});
});
