import assert from 'node:assert/strict';
import { createBusinessReadCache } from '../../../client/src/services/businessReadCache.js';
import * as mode from '../../../client/src/services/bandwidthState.js';
const storage = new Map();
globalThis.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) };
globalThis.window = new EventTarget();
const api = await import('../../../client/src/services/api.js');
const realFetch = globalThis.fetch;
let passed = 0;
const test = async (name, run) => { await run(); passed++; console.log('PASS', name); };
try {
  await test('30s cache expires; cloned objects cannot mutate another consumer', async () => {
    let time = 0, calls = 0; const cache = createBusinessReadCache({ now: () => time });
    const load = async () => ({ success: true, data: { amount: ++calls } });
    const a = await cache.read('session:query', load); a.data.amount = 999;
    assert.equal((await cache.read('session:query', load)).data.amount, 1);
    time = 30001; assert.equal((await cache.read('session:query', load)).data.amount, 2);
  });
  await test('Concurrent debts requests coalesce, query parameter order is normalized', async () => {
    api.setAuthToken('session-one'); let calls = 0;
    globalThis.fetch = async () => { calls++; await Promise.resolve(); return Response.json({ success: true, data: { value: calls } }); };
    await Promise.all([api.fetchBusinessDebtsApi({ start_date: '2026-01-01', end_date: '2026-01-31' }), api.fetchBusinessDebtsApi({ end_date: '2026-01-31', start_date: '2026-01-01' })]);
    assert.equal(calls, 1);
  });
  await test('Business event invalidates reads, mutations invalidate without waiting for SSE', async () => {
    let calls = 0; globalThis.fetch = async () => { calls++; return Response.json({ success: true, data: {} }); };
    api.clearBusinessReadCache(); await api.fetchBusinessDebtsApi(); await api.fetchBusinessDebtsApi(); assert.equal(calls, 1);
    window.dispatchEvent(new Event('business-data-changed')); await api.fetchBusinessDebtsApi(); assert.equal(calls, 2);
    await api.apiFetch('/api/v1/manage/trips', { method: 'POST' }); await api.fetchBusinessDebtsApi(); assert.equal(calls, 4);
  });
  await test('Different accounts/roles never reuse each other cached responses', async () => {
    let calls = 0; globalThis.fetch = async (_url, options) => { calls++; return Response.json({ success: true, data: { authorization: options.headers.Authorization } }); };
    api.setAuthToken('director-session'); api.setStoredUser({ id: 'director', role: 'DIRECTOR' });
    assert.equal((await api.fetchBusinessDebtsApi()).data.authorization, 'Bearer director-session');
    api.setAuthToken('manager-session'); api.setStoredUser({ id: 'manager', role: 'AREA_MANAGER' });
    assert.equal((await api.fetchBusinessDebtsApi()).data.authorization, 'Bearer manager-session'); assert.equal(calls, 2);
  });
  await test('Failed responses are never retained; invalidated in-flight work cannot refill the cache', async () => {
    let calls = 0, resolve; const cache = createBusinessReadCache();
    await cache.read('x', async () => { calls++; return { success: false }; });
    await cache.read('x', async () => { calls++; return { success: false }; }); assert.equal(calls, 2);
    const pending = cache.read('late', () => new Promise(r => { resolve = r; })); await Promise.resolve();
    cache.clear(); resolve({ success: true, data: 'old' }); await pending;
    assert.equal((await cache.read('late', async () => ({ success: true, data: 'new' }))).data, 'new');
  });
  await test('Saving mode suppresses automatic refresh, manual refresh invalidates and remains available', async () => {
    mode.applyBandwidthMode({ savingMode: true, critical: false }); let refreshes = 0;
    const listener = e => { if (mode.shouldAutoRefresh(e)) refreshes++; };
    window.addEventListener('business-data-changed', listener);
    mode.notifyBusinessUpdate({ event: 'DATA_MUTATED' }); assert.equal(refreshes, 0); assert.equal(mode.getBandwidthMode().pending, true);
    assert.equal(mode.shouldAutoRefresh(), false);
    mode.refreshPendingBusinessData(); assert.equal(refreshes, 1); assert.equal(mode.getBandwidthMode().pending, false);
    window.removeEventListener('business-data-changed', listener);
  });
  await test('Public response flags drive the critical banner and reset on logout', async () => {
    mode.observeBandwidthHeaders(new Headers({ 'X-Bandwidth-Mode': 'saving', 'X-Bandwidth-Critical': 'true' }));
    assert.equal(mode.getBandwidthMode().critical, true);
    api.setAuthToken(null); assert.deepEqual(mode.getBandwidthMode(), { savingMode: false, critical: false, pending: false });
  });
  console.log(`PASS bandwidth client: ${passed} cases.`);
} finally { globalThis.fetch = realFetch; }
