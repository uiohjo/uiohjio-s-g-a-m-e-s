-- BYOG accounts: adds cloud saves and the account game shelf. Safe to run more than once.
-- Account features (cloud saves + account game shelf). Additive: existing tables are unchanged.
-- Apply with: npx wrangler d1 execute byog-accounts --remote --file=worker/schema-account-features.sql
CREATE TABLE IF NOT EXISTS cloud_saves (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_hash TEXT NOT NULL,              -- same content hash the site's local saves use
  name TEXT,                            -- game file name, for display
  entries TEXT NOT NULL,                -- JSON [[key, value], ...]
  rev INTEGER NOT NULL,                 -- goes up by 1 on every write
  updated_at INTEGER NOT NULL,          -- server time, ms
  PRIMARY KEY (user_id, game_hash)
);

CREATE TABLE IF NOT EXISTS shelf_games (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL,                   -- base64 of the game file
  updated_at INTEGER NOT NULL,          -- server time, ms
  PRIMARY KEY (user_id, game_hash)
);
