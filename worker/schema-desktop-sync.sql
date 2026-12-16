-- BYOG accounts: desktop sync (settings, icon positions, Files, game shortcuts). Additive and safe to run more than once.
-- Apply BEFORE deploying the Worker that has /desktop:
--   npx wrangler d1 execute byog-accounts --remote --file=worker/schema-desktop-sync.sql
CREATE TABLE IF NOT EXISTS desktop_items (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                   -- settings | file | shortcut
  item_key TEXT NOT NULL,               -- settings: desktop/icons; file: path; shortcut: id
  data TEXT NOT NULL DEFAULT '',        -- JSON; empty for a deletion marker
  size INTEGER NOT NULL DEFAULT 0,      -- length of data
  deleted INTEGER NOT NULL DEFAULT 0,   -- 1 = removed on some device; kept so other devices remove it too
  rev INTEGER NOT NULL,                 -- goes up by 1 on every write
  updated_at INTEGER NOT NULL,          -- server time, ms
  PRIMARY KEY (user_id, kind, item_key)
);
