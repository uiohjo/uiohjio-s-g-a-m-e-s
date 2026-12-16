-- BYOG accounts D1 schema. Apply with:
--   npx wrangler d1 execute byog-accounts --remote --file=worker/schema.sql
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,          -- pbkdf2-sha256$iterations$salt$hash (never plaintext)
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                  -- SHA-256 hex of the cookie token
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS auth_attempts (
  key TEXT NOT NULL,                    -- e.g. login-user:<name>, login-ip:<ip>, signup-ip:<ip>
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_attempts_key_at ON auth_attempts(key, at);
CREATE INDEX IF NOT EXISTS auth_attempts_at ON auth_attempts(at);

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
