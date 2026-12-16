// In-memory R2 stand-in for local runs and tests: put/get/delete/list.
export function makeR2() {
  const m = new Map();
  return {
    map: m,
    async put(key, value) { m.set(key, typeof value === 'string' ? value : Buffer.from(value).toString('utf8')); return { key }; },
    async get(key) { if (!m.has(key)) return null; const v = m.get(key); return { key, text: async () => v }; },
    async delete(keys) { for (const k of [].concat(keys)) m.delete(k); },
    async list({ prefix = '', cursor } = {}) {
      const keys = [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
      return { objects: keys.map((key) => ({ key })), truncated: false };
    },
  };
}
