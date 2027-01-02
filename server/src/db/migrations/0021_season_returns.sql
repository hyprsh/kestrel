-- The seasons Free up space deleted as "all but season 1": Watch-ahead brings them back one at a time, lowest first.
CREATE TABLE season_returns (
    title_id INTEGER NOT NULL REFERENCES titles (id) ON DELETE CASCADE,
    season   INTEGER NOT NULL,
    -- Plays count from here: the deletion, or the return of the season before it.
    since    INTEGER NOT NULL,
    -- What was on the disk or monitored, and in which Versions; nothing else comes back.
    episodes TEXT    NOT NULL CHECK (json_valid(episodes)),
    -- The trash entries it went to. Others of the same season were deleted without this choice.
    entries  TEXT    NOT NULL CHECK (json_valid(entries)),
    -- Watch-ahead has begun to bring it back: kept until that is done, so that a run that died is finished.
    started  INTEGER NOT NULL DEFAULT 0 CHECK (started IN (0, 1)),
    PRIMARY KEY (title_id, season)
) STRICT;
-- Whoever turns the season on, in whole or in part, has decided about it: nothing is left to bring back.
CREATE TRIGGER season_returns_end AFTER UPDATE OF monitored ON episodes WHEN NEW.monitored = 1 AND OLD.monitored = 0
BEGIN
    DELETE FROM season_returns WHERE title_id = NEW.title_id AND season = NEW.season AND started = 0;
END;
