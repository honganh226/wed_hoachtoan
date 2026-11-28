// Explicit test-only loader for SQL/HTTP tests when the official XLSX CDN is
// unavailable. Any accidental spreadsheet operation fails; never loaded by app.
import { registerHooks } from 'node:module';
process.env.EXCEL_PARSER_ISOLATED = 'true';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (specifier === 'xlsx') return { url: new URL('./unavailableExcelParser.mjs', import.meta.url).href, shortCircuit: true };
  return nextResolve(specifier, context);
} });
