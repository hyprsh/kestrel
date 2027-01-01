-- The show a download went into, and when it was done or failed; NULL for those from before.
ALTER TABLE youtube_downloads ADD COLUMN channel_id INTEGER REFERENCES youtube_channels (id) ON DELETE SET NULL;
ALTER TABLE youtube_downloads ADD COLUMN finished_at INTEGER;
