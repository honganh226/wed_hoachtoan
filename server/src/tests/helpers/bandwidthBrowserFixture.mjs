import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
await import('./mockUnusedSheetjs.mjs');
const root = path.resolve(process.argv[2]);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bandwidth-browser-fixture-'));
Object.assign(process.env, { NODE_ENV: 'test', IS_TEST: 'true', DB_PATH: path.join(temp, 'isolated.db'),
  GROUP_ALLOCATIONS_PATH: path.join(temp, 'groups.json'), BACKUP_DIR: path.join(temp, 'backups'), OFFSITE_HISTORY_FILE: path.join(temp, 'history.json'),
  SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_SECRET_KEY: '' });
fs.writeFileSync(process.env.DB_PATH, '');
const { default: app } = await import(pathToFileURL(path.join(root, 'server/src/index.js')));
const { db } = await import(pathToFileURL(path.join(root, 'server/src/db/database.js')));
await (await import('./bandwidthFixture.mjs')).seedBandwidthFixture(db, { trips: 1200 });
const server = app.listen(0, '127.0.0.1', () => process.send({ ready: true, port: server.address().port }));
process.on('message', async message => {
  if (message?.type === 'quota') {
    const meter = await import(pathToFileURL(path.join(root, 'server/src/services/bandwidth.service.js')));
    const status = meter.bandwidthStatus(); meter.recordBandwidth('http', Math.max(0, Math.round(status.limitBytes * message.percent / 100) - status.totalBytes));
    process.send({ type: 'quota', done: true }); return;
  }
  if (message?.type === 'signal') {
    const { broadcastPLUpdate } = await import(pathToFileURL(path.join(root, 'server/src/services/plEngine.service.js')));
    broadcastPLUpdate('DATA_MUTATED'); process.send({ type: 'signal', done: true }); return;
  }
  if (message === 'stop') {
    server.closeAllConnections(); server.close(() => { db.close(); fs.rmSync(temp, { recursive: true, force: true }); process.exit(0); });
  }
});
