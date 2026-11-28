// Cache/bandwidth browser tests operate on synthetic SQLite rows, never Excel.
// Fail explicitly if a test accidentally attempts spreadsheet parsing.
const unavailable = () => { throw Error('SheetJS parsing is outside this isolated bandwidth test.'); };
export default { read: unavailable, readFile: unavailable, write: unavailable,
  utils: new Proxy({}, { get: () => unavailable }) };
