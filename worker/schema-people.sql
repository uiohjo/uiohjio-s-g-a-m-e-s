-- People (Milestone 10.5): friends, who is online, files sent to a friend, watch rooms.
-- Additive: the Worker works without these tables, and older Workers ignore them.

CREATE TABLE IF NOT EXISTS friends (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL,                  -- asked (user_id asked other_id) | friends (a row each way) | blocked (user_id blocked other_id)
  created_at INTEGER NOT NULL,          -- unix seconds
  PRIMARY KEY (user_id, other_id)
);
CREATE INDEX IF NOT EXISTS friends_other ON friends(other_id, state);

CREATE TABLE IF NOT EXISTS presence (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  seen_at INTEGER NOT NULL,             -- unix seconds; a desktop of this person is open
  active_at INTEGER NOT NULL DEFAULT 0, -- unix seconds; it was last in use
  hidden INTEGER NOT NULL DEFAULT 0,    -- 1 = appears offline to everyone
  doing TEXT NOT NULL DEFAULT '',       -- the game being played, only if the person shares it
  room_id TEXT,                         -- the watch room this person is in
  room_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS presence_room ON presence(room_id);

CREATE TABLE IF NOT EXISTS transfers (
  id TEXT PRIMARY KEY,                  -- random; the file itself is the R2 object "t/<id>"
  from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,                -- bytes
  state TEXT NOT NULL,                  -- new (upload not finished) | waiting | taken | declined
  created_at INTEGER NOT NULL           -- unix seconds; everything is removed after 7 days
);
CREATE INDEX IF NOT EXISTS transfers_to ON transfers(to_id, state);
CREATE INDEX IF NOT EXISTS transfers_from ON transfers(from_id);
CREATE INDEX IF NOT EXISTS transfers_at ON transfers(created_at);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  host_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited TEXT NOT NULL DEFAULT '[]',   -- JSON list of user ids; only the host changes it
  video TEXT NOT NULL,                  -- YouTube video id
  title TEXT NOT NULL DEFAULT '',
  playing INTEGER NOT NULL DEFAULT 0,
  position REAL NOT NULL DEFAULT 0,     -- seconds into the video at set_at
  set_at INTEGER NOT NULL,              -- server time, ms
  rev INTEGER NOT NULL DEFAULT 1,       -- goes up with every change
  created_at INTEGER NOT NULL           -- unix seconds
);
CREATE INDEX IF NOT EXISTS rooms_host ON rooms(host_id);
