-- What is on anyone's watchlist on a media server, as of its last read: never suggested for deleting. It does not say
-- whose. An id is NULL where the server has none.
CREATE TABLE watchlisted (
    instance_id INTEGER NOT NULL REFERENCES plugin_instances (id) ON DELETE CASCADE,
    kind        TEXT    NOT NULL CHECK (kind IN ('movie', 'series')),
    tmdb_id     INTEGER,
    tvdb_id     INTEGER
) STRICT;
-- Every server counts as unread until its watchlists have been read too.
UPDATE play_positions SET read_at = 0;
