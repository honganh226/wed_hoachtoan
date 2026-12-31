import { useCallback, useEffect, useMemo, useState } from 'react';
import { getDefaultReportYear, getReportYears } from './reportYear.js';

export function useReportPeriod(data, initialPeriod = 'all') {
  const [dateFilter, setPeriod] = useState(initialPeriod);
  const [chosenYear, setYear] = useState(null);
  const year = useMemo(() => chosenYear ?? getDefaultReportYear(data), [chosenYear, data]);
  const years = useMemo(() => {
    const options = getReportYears(data);
    return options.includes(year) ? options : [...options, year].sort().reverse();
  }, [data, year]);

  // Giữ năm đầu tiên có dữ liệu, kể cả khi tải lại làm thay đổi danh sách năm.
  useEffect(() => {
    if (Array.isArray(data) ? data.length : Object.values(data || {}).some(n => n > 0)) {
      setYear(previous => previous ?? year);
    }
  }, [data, year]);

  const setDateFilter = useCallback(next => {
    setYear(year);
    setPeriod(next);
  }, [year]);

  return { year, years, setYear, dateFilter, setDateFilter };
}
