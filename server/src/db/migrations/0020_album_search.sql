-- Kestrel searches for an Album by itself while it is monitored.
ALTER TABLE albums ADD COLUMN monitored INTEGER NOT NULL DEFAULT 1 CHECK (monitored IN (0, 1));
ALTER TABLE albums ADD COLUMN last_search_at INTEGER;
-- NULL until the first search, which is due at once.
ALTER TABLE albums ADD COLUMN next_search_at INTEGER;
-- Searches in a row that could not finish, and Releases in a row that Kestrel picked and that were no good.
ALTER TABLE albums ADD COLUMN search_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE albums ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;
