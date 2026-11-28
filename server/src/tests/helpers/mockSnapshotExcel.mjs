// Daily-backup tests do not parse Excel. Isolate that adapter only, keeping the real
// SQLite, encryption, durable queue, HTTP router and export subprocess under test.
import { mock } from 'node:test';
mock.module(new URL('../../services/excelMonthService.js', import.meta.url).href, {
  namedExports: {
    excelMonthService: { groupAllocations: new Map(), cachedData: null },
    invalidateExcelMonthCache() {},
  },
});
