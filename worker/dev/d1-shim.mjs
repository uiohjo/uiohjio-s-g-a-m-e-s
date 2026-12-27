// Minimal D1 stand-in over Node's built-in node:sqlite, for local runs and tests
// without wrangler or a Cloudflare account. Implements prepare/bind/first/all/run.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export function makeD1(file = ':memory:', { devices = true, people = true } = {}) { // false = a database from before schema-devices-recovery.sql or schema-people.sql
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  if (devices) db.exec(readFileSync(new URL('../schema-devices-recovery.sql', import.meta.url), 'utf8'));
  if (people) db.exec(readFileSync(new URL('../schema-people.sql', import.meta.url), 'utf8'));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async first(col) { const r = db.prepare(sql).get(...args); return r ? (col ? r[col] : { ...r }) : null; },
    async all() { return { results: db.prepare(sql).all(...args).map((r) => ({ ...r })), success: true }; },
    async run() { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
  });
  async function batch(list) { // one transaction, as on D1
    db.exec('BEGIN');
    try { const out = []; for (const s of list) out.push(await s.run()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  return { prepare: (sql) => stmt(sql), batch, raw: db };
}
