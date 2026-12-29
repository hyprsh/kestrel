-- Set on the episodes a season pack was grabbed for and turned out to hold no file of.
ALTER TABLE grab_episodes ADD COLUMN not_in_pack INTEGER NOT NULL DEFAULT 0 CHECK (not_in_pack IN (0, 1));
