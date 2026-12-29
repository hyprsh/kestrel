-- A channel's description from YouTube, and whether descriptions, dates and pictures have been filled in:
-- the count of failed tries, 3 once done or given up.
ALTER TABLE youtube_channels ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE youtube_channels ADD COLUMN details INTEGER NOT NULL DEFAULT 0;
ALTER TABLE youtube_videos ADD COLUMN details INTEGER NOT NULL DEFAULT 0;
