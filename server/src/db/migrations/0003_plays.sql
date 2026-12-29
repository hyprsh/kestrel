-- Who played what, kept for good. A Member is a person of the household; each server profile is one of their identities.
CREATE TABLE members (
    id         INTEGER PRIMARY KEY,
    name       TEXT    NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE member_identities (
    id          INTEGER PRIMARY KEY,
    member_id   INTEGER NOT NULL REFERENCES members (id),
    source      TEXT    NOT NULL, -- the media server's plugin id
    account_key TEXT    NOT NULL,
    profile_key TEXT    NOT NULL,
    name        TEXT    NOT NULL, -- the profile's name, as the newest play has it
    UNIQUE (source, account_key, profile_key)
) STRICT;

-- One row per viewing. It names no Title: the ids outlast one. They are NULL where the server had none to give when the
-- play was read, and such a play says nothing about what has not been watched.
CREATE TABLE plays (
    id               INTEGER PRIMARY KEY,
    source           TEXT    NOT NULL,
    instance_id      INTEGER NOT NULL, -- the instance that last listed it; a play outlives it
    ref              TEXT    NOT NULL, -- the server's id for the viewing
    identity_id      INTEGER NOT NULL REFERENCES member_identities (id),
    kind             TEXT    NOT NULL CHECK (kind IN ('movie', 'episode')),
    item_key         TEXT    NOT NULL, -- the server's key for the movie or episode
    tmdb_id          INTEGER, -- the movie's, or the episode's show's
    tvdb_id          INTEGER,
    season           INTEGER,
    episode          INTEGER,
    ended_at         INTEGER NOT NULL,
    completed        INTEGER NOT NULL CHECK (completed IN (0, 1)),
    played_seconds   REAL,
    duration_seconds REAL,
    file_key         TEXT,
    resolution       TEXT,
    UNIQUE (source, ref)
) STRICT;
CREATE INDEX plays_tvdb ON plays (tvdb_id, season);
CREATE INDEX plays_tmdb ON plays (tmdb_id);

CREATE TABLE play_positions (
    instance_id INTEGER PRIMARY KEY REFERENCES plugin_instances (id) ON DELETE CASCADE,
    through     INTEGER NOT NULL
) STRICT;

-- What an item's ids are, so each is asked once.
CREATE TABLE play_items (
    instance_id INTEGER NOT NULL REFERENCES plugin_instances (id) ON DELETE CASCADE,
    item_key    TEXT    NOT NULL,
    show_key    TEXT,
    tmdb_id     INTEGER,
    tvdb_id     INTEGER,
    resolved_at INTEGER NOT NULL,
    PRIMARY KEY (instance_id, item_key)
) STRICT;

-- Watch-ahead reads these plays now. The first read fills them from the oldest one again.
DROP TABLE watch_ahead_plays;
DROP TABLE plex_history_position;
DROP TABLE plex_shows;
