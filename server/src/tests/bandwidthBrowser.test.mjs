// Real five-tab benchmark on a synthetic SQLite fixture, not production/company data.
// Build both client versions first. BROWSER_DEPS_DIR supplies Playwright and optionally
// @sparticuz/chromium; BASELINE_ROOT points to the archived ticket-one source/build.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const deps = createRequire(path.join(process.env.BROWSER_DEPS_DIR || root, 'package.json'));
let playwright; try { playwright = deps('playwright-core'); } catch { playwright = deps('playwright'); }
let provider; try { provider = deps('@sparticuz/chromium').default; } catch {}
const browser = await playwright.chromium.launch({ headless: true,
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || (provider ? await provider.executablePath() : undefined),
  args: [...(provider?.args || []), '--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND'],
});
const jwt = createRequire(new URL('../../package.json', import.meta.url))('jsonwebtoken');
async function measure(project, label) {
  const secret = randomBytes(48).toString('hex');
  const child = fork(fileURLToPath(new URL('./helpers/bandwidthBrowserFixture.mjs', import.meta.url)), [project], {
    execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, JWT_SECRET: secret },
  });
  let logs = ''; child.stdout.on('data', c => { logs = (logs + c).slice(-2000); }); child.stderr.on('data', c => { logs = (logs + c).slice(-2000); });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Fixture did not start: ' + logs)), 30000);
    child.once('message', msg => { clearTimeout(timer); resolve(msg.port); });
    child.once('exit', code => { clearTimeout(timer); reject(Error('Fixture exited ' + code + ': ' + logs)); });
  });
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'allow' });
  try {
    const token = jwt.sign({ userId: 'director' }, secret, { expiresIn: '10m' });
    await context.addInitScript(({ token }) => {
      localStorage.setItem('hoachtoan_auth_token', token);
      localStorage.setItem('hoachtoan_auth_user', JSON.stringify({ id: 'director', username: 'director', role: 'DIRECTOR', full_name: 'TEST director' }));
    }, { token });
    const page = await context.newPage(); const errors = [], requests = [], statuses = [];
    page.on('pageerror', e => errors.push(e.message));
    const pending = new Set(); let changed = Date.now();
    page.on('request', req => { const u = new URL(req.url()); if (u.pathname.startsWith('/api/') && !u.pathname.endsWith('/events')) { pending.add(req); changed = Date.now(); requests.push(u.pathname); } });
    const done = req => { pending.delete(req); changed = Date.now(); };
    page.on('requestfinished', done); page.on('requestfailed', done);
    const cdp = await context.newCDPSession(page); await cdp.send('Network.enable');
    const sameOriginIds = new Set(); let bytes = 0;
    cdp.on('Network.requestWillBeSent', e => { if (e.request.url.startsWith(`http://127.0.0.1:${port}/`)) sameOriginIds.add(e.requestId); });
    cdp.on('Network.loadingFinished', e => { if (sameOriginIds.has(e.requestId)) bytes += e.encodedDataLength; });
    cdp.on('Network.responseReceivedExtraInfo', e => { if (sameOriginIds.has(e.requestId)) statuses.push(e.statusCode); });
    async function settle() {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) { if (!pending.size && Date.now() - changed > 350) return; await new Promise(r => setTimeout(r, 100)); }
      throw Error('API requests did not settle.');
    }
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-navigation="two-level"]').waitFor(); await settle();
    const navigation = page.locator('[data-navigation="two-level"]');
    async function round() {
      const count = requests.length, start = bytes;
      const clicks = [() => page.getByTestId('nav-tab-financial-report').click(),
        () => navigation.getByRole('button', { name: 'Chuyến xe', exact: true }).click(),
        () => navigation.getByRole('button', { name: 'Công nợ', exact: true }).click(),
        () => navigation.getByRole('button', { name: 'Dữ liệu & chỉnh sửa', exact: true }).click(),
        () => navigation.getByRole('button', { name: 'Tổng quan kinh doanh', exact: true }).click()];
      const steps = [];
      for (const click of clicks) { const i = requests.length; await click(); await settle(); steps.push(requests.slice(i)); }
      return { encodedBytes: bytes - start, apiRequests: requests.slice(count), steps };
    }
    const first = await round(), second = await round();
    // Let the in-memory TTL expire without disabling HTTP cache: the third round
    // must still be small because unchanged JSON revalidates with 304.
    await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 31000; });
    const revalidated = await round();
    let savingModeChecked = false, criticalRoles = [];
    if (label === 'after') {
      const command = message => new Promise(resolve => { child.once('message', resolve); child.send(message); });
      await command({ type: 'quota', percent: 80 });
      await navigation.getByRole('button', { name: 'Cẩm nang & Quản trị', exact: true }).click(); await settle();
      await navigation.getByRole('button', { name: 'Sao lưu & Kỹ thuật', exact: true }).click(); await settle();
      await page.getByRole('region', { name: 'Băng thông tháng này' }).waitFor();
      const beforeSignal = requests.length; await command({ type: 'signal' }); await settle();
      assert.equal(requests.length, beforeSignal, 'SSE must not trigger REST fetches in saving mode.');
      await page.getByRole('button', { name: 'Có dữ liệu mới — bấm để tải', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Có dữ liệu mới — bấm để tải', exact: true }).click(); await settle();
      assert.ok(requests.length > beforeSignal, 'Manual refresh must still work.'); savingModeChecked = true;
      await command({ type: 'quota', percent: 95 });
      await page.getByRole('region', { name: 'Băng thông tháng này' }).getByRole('button', { name: 'Làm mới', exact: true }).click(); await settle();
      await page.getByRole('alert').filter({ hasText: 'Sắp hết hạn mức băng thông tháng' }).waitFor(); criticalRoles.push('DIRECTOR');
      await page.getByRole('region', { name: 'Băng thông tháng này' }).screenshot({ path: '/tmp/bandwidth-card.png' });
      for (const [id, role] of [['accountant', 'ACCOUNTANT'], ['manager-a', 'AREA_MANAGER'], ['secretary', 'SECRETARY']]) {
        const other = await browser.newContext({ viewport: { width: 1366, height: 900 } });
        try {
          const userToken = jwt.sign({ userId: id }, secret, { expiresIn: '10m' });
          await other.addInitScript(({ token, id, role }) => {
            localStorage.setItem('hoachtoan_auth_token', token);
            localStorage.setItem('hoachtoan_auth_user', JSON.stringify({ id, username: id, role }));
          }, { token: userToken, id, role });
          const p = await other.newPage(); await p.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
          await p.getByRole('alert').filter({ hasText: 'Sắp hết hạn mức băng thông tháng' }).waitFor();
          assert.equal(await p.getByRole('region', { name: 'Băng thông tháng này' }).count(), 0, 'Non-directors must not see quota totals.');
          criticalRoles.push(role);
        } finally { await other.close(); }
      }
    }
    assert.deepEqual(errors, [], `${label}: JavaScript errors`);
    const result = { label, fixtureTrips: 1200, first, second, revalidated, http304: statuses.filter(s => s === 304).length, savingModeChecked, criticalRoles };
    console.log(JSON.stringify(result)); return result;
  } finally { await context.close(); child.send('stop'); await new Promise(r => child.once('exit', r)); }
}
try {
  const before = process.env.BASELINE_ROOT ? await measure(path.resolve(process.env.BASELINE_ROOT), 'before-42b2855') : null;
  const after = await measure(root, 'after');
  assert.ok(after.second.encodedBytes < 500000, 'Second five-tab round must stay below 500 KB.');
  assert.ok(after.revalidated.encodedBytes < 500000, 'Five tabs after TTL expiry must also stay below 500 KB.');
  assert.ok(after.second.steps.every(step => step.filter(p => p === '/api/v1/business/debts').length <= 1), 'No duplicate debts request per tab.');
  const output = process.env.BANDWIDTH_BROWSER_REPORT || '/tmp/bandwidth-browser-results.json';
  fs.writeFileSync(output, JSON.stringify({ before, after }, null, 2));
  console.log('PASS browser five-tab benchmark; report: ' + output);
} finally { await browser.close(); }
