-- The Version that Free up space dropped while the other stayed: it wants the Movie or the episode no more. A season's is
-- what its new episodes take.
ALTER TABLE titles ADD COLUMN dropped TEXT CHECK (dropped IN ('hd', 'uhd'));
ALTER TABLE seasons ADD COLUMN dropped TEXT CHECK (dropped IN ('hd', 'uhd'));
ALTER TABLE episodes ADD COLUMN dropped TEXT CHECK (dropped IN ('hd', 'uhd'));
-- The Version an entry holds the files of; NULL for the whole Movie or season.
ALTER TABLE trash_entries ADD COLUMN copy TEXT CHECK (copy IN ('hd', 'uhd'));
