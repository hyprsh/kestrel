-- The Album a Release was blocklisted for; NULL for a Title's, and for those from before.
ALTER TABLE blocklist ADD COLUMN album_id INTEGER REFERENCES albums (id) ON DELETE SET NULL;
