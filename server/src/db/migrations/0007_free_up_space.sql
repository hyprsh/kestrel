-- A kept Title is never suggested for deleting.
ALTER TABLE titles ADD COLUMN keep INTEGER NOT NULL DEFAULT 0 CHECK (keep IN (0, 1));
-- When each server's history was last read to the end: nothing is suggested from an old read.
ALTER TABLE play_positions ADD COLUMN read_at INTEGER NOT NULL DEFAULT 0;
