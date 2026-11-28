let mode = { savingMode: false, critical: false, pending: false };
const listeners = new Set();
export const getBandwidthMode = () => mode;
export function subscribeBandwidthMode(listener) { listeners.add(listener); return () => listeners.delete(listener); }
function change(patch) {
  const next = { ...mode, ...patch };
  if (Object.keys(next).every(k => next[k] === mode[k])) return;
  mode = next; listeners.forEach(listener => listener(mode));
}
export function resetBandwidthMode() { change({ savingMode: false, critical: false, pending: false }); }
export function applyBandwidthMode(value) { change({ savingMode: !!value.savingMode, critical: !!value.critical }); }
export function observeBandwidthHeaders(headers) {
  const value = headers?.get?.('X-Bandwidth-Mode');
  if (value) applyBandwidthMode({ savingMode: value === 'saving', critical: headers.get('X-Bandwidth-Critical') === 'true' });
}
export function shouldAutoRefresh(event) {
  if (event?.detail?.manual) return true;
  if (!mode.savingMode) return true;
  if (event) change({ pending: true });
  return false;
}
export function notifyBusinessUpdate(detail = {}) {
  if (mode.savingMode) { change({ pending: true }); return; }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('business-data-changed', { detail }));
}
export function refreshPendingBusinessData() {
  change({ pending: false });
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('business-data-changed', { detail: { manual: true } }));
}
