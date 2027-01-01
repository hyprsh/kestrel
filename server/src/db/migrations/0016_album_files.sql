-- The files Kestrel filed for an Album, one per track. size and mtime_ms are what they were then: a file that differs is
-- somebody else's work and is never deleted.
CREATE TABLE album_files (
  album_id    INTEGER NOT NULL REFERENCES albums (id) ON DELETE CASCADE,
  disc        INTEGER NOT NULL,
  number      INTEGER NOT NULL,
  grab_id     INTEGER REFERENCES grabs (id) ON DELETE SET NULL,
  path        TEXT    NOT NULL UNIQUE,
  size        INTEGER NOT NULL,
  mtime_ms    INTEGER NOT NULL,
  -- As ffprobe names it: "flac", "mp3", "aac".
  codec       TEXT    NOT NULL,
  -- In bits per second; 0 when ffprobe does not say.
  bitrate     INTEGER NOT NULL,
  -- 0 for a lossy codec, which has none.
  bit_depth   INTEGER NOT NULL,
  imported_at INTEGER NOT NULL,
  PRIMARY KEY (album_id, disc, number)
) STRICT, WITHOUT ROWID;
CREATE INDEX album_files_grab ON album_files (grab_id);
