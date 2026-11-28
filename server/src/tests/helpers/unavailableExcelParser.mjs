const unavailable = () => { throw Error('Excel parsing is unavailable in this explicitly isolated SQL/HTTP test.'); };
export default { read: unavailable, readFile: unavailable, write: unavailable,
  utils: new Proxy({}, { get: () => unavailable }) };
