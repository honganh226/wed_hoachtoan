// Per-session in-memory cache. No browser storage, no cross-user shared state.
export function createBusinessReadCache({ ttlMs = 30000, limit = 32, now = () => Date.now() } = {}) {
  const entries = new Map();
  let generation = 0;
  return {
    clear() { generation++; entries.clear(); },
    async read(key, load) {
      const hit = entries.get(key);
      if (hit && (hit.pending || hit.expires > now())) return structuredClone(await hit.promise);
      const version = generation;
      const entry = { pending: true, expires: 0 };
      entry.promise = Promise.resolve().then(load).then(value => {
        entry.pending = false;
        if (value?.success && generation === version && entries.get(key) === entry) entry.expires = now() + ttlMs;
        else if (entries.get(key) === entry) entries.delete(key);
        return value;
      }, error => { if (entries.get(key) === entry) entries.delete(key); throw error; });
      entries.set(key, entry);
      if (entries.size > limit) entries.delete(entries.keys().next().value);
      return structuredClone(await entry.promise);
    },
  };
}
