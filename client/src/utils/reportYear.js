import { todayInVietnam } from './businessDate.js';
import { getTripAccountingYear } from './tripFinancials.js';

function dataYears(data) {
  if (Array.isArray(data)) return data.map(getTripAccountingYear);
  return Object.keys(data || {})
    .filter(key => /^\d{4}-(0[1-9]|1[0-2])$/.test(key) && data[key] > 0)
    .map(key => key.slice(0, 4));
}

export function getReportYears(trips) {
  return [...new Set(['2026', todayInVietnam().slice(0, 4), ...dataYears(trips)])].sort().reverse();
}

export const getReportYearsFromMonths = getReportYears;

export function getDefaultReportYear(data) {
  const current = todayInVietnam().slice(0, 4);
  return [...new Set(dataYears(data))].sort().reverse().find(year => year <= current) || current;
}

export function getYearPeriodRange(filterKey, year) {
  const quarter = /^q_[1-4]$/.test(filterKey);
  if (!quarter && !/^month_(0[1-9]|1[0-2])$/.test(filterKey)) return {};
  const end = quarter ? Number(filterKey.slice(2)) * 3 : Number(filterKey.slice(6));
  const start = quarter ? end - 2 : end;
  const lastDay = new Date(Date.UTC(Number(year), end, 0)).getUTCDate();
  return {
    start_date: `${year}-${String(start).padStart(2, '0')}-01`,
    end_date: `${year}-${String(end).padStart(2, '0')}-${lastDay}`
  };
}
