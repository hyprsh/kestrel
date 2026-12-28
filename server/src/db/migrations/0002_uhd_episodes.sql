-- The UHD Version wants a monitored episode only where `uhd` is set; `uhd_new_episodes` is what a new episode takes.
ALTER TABLE titles ADD COLUMN uhd_new_episodes INTEGER NOT NULL DEFAULT 1 CHECK (uhd_new_episodes IN (0, 1));
ALTER TABLE episodes ADD COLUMN uhd INTEGER NOT NULL DEFAULT 1 CHECK (uhd IN (0, 1));
