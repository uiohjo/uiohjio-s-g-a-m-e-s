-- BYOG accounts: signed-in devices and recovery codes. Additive and safe to run more than once; existing tables are unchanged.
-- Apply BEFORE deploying the Worker that has /sessions and /recovery:
--   npx wrangler d1 execute byog-accounts --remote --file=worker/schema-devices-recovery.sql
CREATE TABLE IF NOT EXISTS session_devices (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                   -- browser and system, e.g. "Safari on iPhone"; no address or location
  last_seen INTEGER NOT NULL            -- unix seconds, written at most once an hour
);

CREATE TABLE IF NOT EXISTS recovery_codes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,              -- SHA-256 hex of the code (80 random bits), never the code
  created_at INTEGER NOT NULL,
  used_at INTEGER,                      -- set once, when the code is used
  PRIMARY KEY (user_id, code_hash)
);
