-- A request may name the show its videos go into; a playlist's choice is remembered. A show that is not a channel
-- has a youtube_id starting with "show:".
ALTER TABLE youtube_downloads ADD COLUMN show TEXT NOT NULL DEFAULT '';

CREATE TABLE youtube_playlist_shows (
  playlist_id TEXT PRIMARY KEY,
  channel_id  INTEGER NOT NULL REFERENCES youtube_channels (id) ON DELETE CASCADE
);

-- A show's age rating: NULL is Kestrel's to decide, from whether YouTube marks every video "made for kids".
ALTER TABLE youtube_channels ADD COLUMN rating TEXT;
-- 1 made for kids, 0 not, NULL not asked yet; -1 to -3 count the times YouTube did not say.
ALTER TABLE youtube_videos ADD COLUMN kids INTEGER;
-- The rating Kestrel last wrote into the NFO: another one there was written by hand and stays.
ALTER TABLE youtube_channels ADD COLUMN written_rating TEXT NOT NULL DEFAULT '';
-- The video a second copy of one is, which keeps its own name and has no youtube_id.
ALTER TABLE youtube_videos ADD COLUMN copy_of TEXT;
