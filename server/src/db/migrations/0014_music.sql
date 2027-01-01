-- Albums, which are not Titles. One is a MusicBrainz release group; its tracks are those of release_mbid, the edition
-- Kestrel took them from.
CREATE TABLE albums (
  -- Never given twice: a cover is cached by it.
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  mbid         TEXT    NOT NULL UNIQUE,
  release_mbid TEXT    NOT NULL,
  artist       TEXT    NOT NULL,
  title        TEXT    NOT NULL,
  -- "Album", "EP", "Other", with what else it is: "Album, Live". "" when MusicBrainz does not say.
  type         TEXT    NOT NULL,
  year         INTEGER,
  added_at     INTEGER NOT NULL
) STRICT;

CREATE TABLE album_tracks (
  album_id  INTEGER NOT NULL REFERENCES albums (id) ON DELETE CASCADE,
  disc      INTEGER NOT NULL CHECK (disc > 0),
  number    INTEGER NOT NULL CHECK (number > 0),
  title     TEXT    NOT NULL,
  artist    TEXT    NOT NULL,
  -- NULL when MusicBrainz does not know it.
  length_ms INTEGER,
  PRIMARY KEY (album_id, disc, number)
) STRICT, WITHOUT ROWID;
