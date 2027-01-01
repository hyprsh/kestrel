-- A Grab can be for an Album, which then has no Title and no Version.
ALTER TABLE grabs ADD COLUMN album_id INTEGER REFERENCES albums (id) ON DELETE SET NULL;
CREATE INDEX grabs_album ON grabs (album_id);

ALTER TABLE events ADD COLUMN album_id INTEGER REFERENCES albums (id) ON DELETE SET NULL;
CREATE INDEX events_album ON events (album_id);
