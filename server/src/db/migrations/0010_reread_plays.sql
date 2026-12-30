-- Plays are now also read from what was marked or imported, so an item's kind and numbers are kept with its ids, and
-- every server's history counts as unread until that has been read too.
DELETE FROM play_items;
ALTER TABLE play_items ADD COLUMN kind TEXT;
ALTER TABLE play_items ADD COLUMN season INTEGER;
ALTER TABLE play_items ADD COLUMN episode INTEGER;
UPDATE play_positions SET read_at = 0;
