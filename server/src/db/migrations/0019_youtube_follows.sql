-- The channels and playlists followed: a job looks at them and queues what is new.
CREATE TABLE youtube_follows (
  -- Never given twice: a check may end after its follow did.
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  kind          TEXT NOT NULL CHECK (kind IN ('channel', 'playlist')),
  -- The channel's or the playlist's.
  youtube_id    TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  -- The show its videos go into.
  channel_id    INTEGER NOT NULL REFERENCES youtube_channels (id) ON DELETE CASCADE,
  -- When YouTube last showed the list.
  checked_at    INTEGER NOT NULL,
  next_check_at INTEGER NOT NULL,
  -- Why the last check failed.
  error         TEXT NOT NULL DEFAULT ''
);

-- Every video a follow has met. The order of the ids is the order they are downloaded in.
CREATE TABLE youtube_follow_videos (
  id          INTEGER PRIMARY KEY,
  follow_id   INTEGER NOT NULL REFERENCES youtube_follows (id) ON DELETE CASCADE,
  youtube_id  TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  -- seen: nothing to do. waiting: to be downloaded. failed: given up. skipped: not made for kids.
  -- closed: for the channel's paying members only, so new once it is public.
  state       TEXT NOT NULL CHECK (state IN ('seen', 'waiting', 'failed', 'skipped', 'closed')),
  tries       INTEGER NOT NULL DEFAULT 0,
  next_try_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE (follow_id, youtube_id)
);

-- The videos deleted in Kestrel, which no follow brings back.
CREATE TABLE youtube_deleted (
  youtube_id TEXT PRIMARY KEY
) WITHOUT ROWID;

ALTER TABLE youtube_downloads ADD COLUMN follow_id INTEGER REFERENCES youtube_follows (id) ON DELETE SET NULL;
-- What a follow's download fetches, as JSON; NULL for one asked for by hand, which fetches what its link names.
ALTER TABLE youtube_downloads ADD COLUMN videos TEXT;
