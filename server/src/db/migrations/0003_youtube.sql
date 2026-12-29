-- YouTube channels filed as shows, their playlists as seasons, and the download queue. They are not Titles.
CREATE TABLE youtube_channels (
  id          INTEGER PRIMARY KEY,
  youtube_id  TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  root_folder TEXT NOT NULL,
  folder      TEXT NOT NULL,
  added_at    INTEGER NOT NULL,
  UNIQUE (root_folder, folder)
);

-- Season 1 holds the videos of no playlist and has playlist_id ''.
CREATE TABLE youtube_seasons (
  channel_id  INTEGER NOT NULL REFERENCES youtube_channels (id) ON DELETE CASCADE,
  number      INTEGER NOT NULL,
  playlist_id TEXT NOT NULL,
  title       TEXT NOT NULL,
  -- Never goes down, so a deleted video's number is not given to another one.
  next_number INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (channel_id, number),
  UNIQUE (channel_id, playlist_id)
);

CREATE TABLE youtube_videos (
  -- Never given twice: a thumbnail is cached by it.
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  -- NULL for a file the matcher could not tie to a video.
  youtube_id TEXT UNIQUE,
  channel_id INTEGER NOT NULL REFERENCES youtube_channels (id) ON DELETE CASCADE,
  season     INTEGER NOT NULL,
  number     INTEGER NOT NULL,
  title      TEXT NOT NULL,
  path       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  added_at   INTEGER NOT NULL,
  UNIQUE (channel_id, season, number)
);

CREATE TABLE youtube_downloads (
  id          INTEGER PRIMARY KEY,
  url         TEXT NOT NULL,
  root_folder TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed')),
  title       TEXT NOT NULL DEFAULT '',
  total       INTEGER NOT NULL DEFAULT 0,
  done        INTEGER NOT NULL DEFAULT 0,
  error       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
