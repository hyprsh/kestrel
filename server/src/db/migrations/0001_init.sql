-- The schema of the TypeScript server. Until its first release this file may still be edited; after that, add a new
-- migration instead.
--
-- Conventions: every table is STRICT. An instant is INTEGER Unix milliseconds. A calendar day (an air or release date)
-- is TEXT 'YYYY-MM-DD'. A boolean is INTEGER 0 or 1. A column holding JSON checks that it is valid.

-- Accounts, sessions and settings ------------------------------------------------------------------------------------

-- The one admin login.
CREATE TABLE account (
    id            INTEGER PRIMARY KEY CHECK (id = 1),
    username      TEXT    NOT NULL,
    password_hash TEXT    NOT NULL,
    created_at    INTEGER NOT NULL,
    updated_at    INTEGER NOT NULL
) STRICT;

-- The one API key. Only its SHA-256 and visible prefix are kept.
CREATE TABLE api_key (
    id         INTEGER PRIMARY KEY CHECK (id = 1),
    hash       TEXT    NOT NULL,
    prefix     TEXT    NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

-- `id` is the SHA-256 of the cookie value. The requester columns are all NULL for the admin, and set for a Requester who
-- signed in with Plex.
CREATE TABLE sessions (
    id                TEXT    PRIMARY KEY,
    created_at        INTEGER NOT NULL,
    expires_at        INTEGER NOT NULL,
    requester_id      TEXT,
    requester_name    TEXT,
    requester_title   TEXT,
    access_checked_at INTEGER,
    CHECK ((requester_id IS NULL) = (requester_name IS NULL))
) STRICT;
CREATE INDEX sessions_expires_at ON sessions (expires_at);

-- Every other setting, one JSON document per section.
CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL CHECK (json_valid(value))
) STRICT;

CREATE TABLE untrusted_proxy_headers (
    ip         TEXT    PRIMARY KEY,
    value      TEXT    NOT NULL,
    count      INTEGER NOT NULL CHECK (count > 0),
    first_seen INTEGER NOT NULL,
    last_seen  INTEGER NOT NULL
) STRICT;

-- Plugins -------------------------------------------------------------------------------------------------------------

CREATE TABLE plugin_instances (
    id               INTEGER PRIMARY KEY AUTOINCREMENT, -- never reused: budgets and Grab counts are kept by id
    contract         TEXT    NOT NULL,
    plugin_id        TEXT    NOT NULL,
    name             TEXT    NOT NULL,
    enabled          INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    priority         INTEGER NOT NULL DEFAULT 0,
    declared         INTEGER NOT NULL DEFAULT 0 CHECK (declared IN (0, 1)), -- from the config file
    config           TEXT    NOT NULL CHECK (json_valid(config)),
    checked_at       INTEGER,
    check_ok         INTEGER CHECK (check_ok IN (0, 1)),
    check_code       TEXT,
    check_message    TEXT,
    check_latency_ms INTEGER CHECK (check_latency_ms >= 0)
) STRICT;
CREATE INDEX plugin_instances_contract ON plugin_instances (contract, enabled);

CREATE TABLE indexer_searches (
    id           INTEGER PRIMARY KEY,
    indexer_id   INTEGER REFERENCES plugin_instances (id) ON DELETE SET NULL,
    indexer_name TEXT    NOT NULL,
    at           INTEGER NOT NULL,
    ok           INTEGER NOT NULL CHECK (ok IN (0, 1)),
    releases     INTEGER NOT NULL DEFAULT 0 CHECK (releases >= 0),
    fit          INTEGER NOT NULL DEFAULT 0 CHECK (fit IN (0, 1)),
    duration_ms  INTEGER NOT NULL CHECK (duration_ms >= 0)
) STRICT;
CREATE INDEX indexer_searches_at ON indexer_searches (at);

CREATE TABLE indexer_grab_counts (
    indexer_id INTEGER NOT NULL REFERENCES plugin_instances (id) ON DELETE CASCADE,
    day        TEXT    NOT NULL,
    grabs      INTEGER NOT NULL DEFAULT 0 CHECK (grabs >= 0),
    PRIMARY KEY (indexer_id, day)
) STRICT, WITHOUT ROWID;

-- Profiles --------------------------------------------------------------------------------------------------------------

-- NULL in an override column means "as TRaSH has it" (for the cutoff and the sizes: no limit). Sizes are bytes, per
-- Movie or per episode.
CREATE TABLE profiles (
    key               TEXT    PRIMARY KEY,
    name              TEXT    NOT NULL UNIQUE,
    resolution        TEXT    NOT NULL CHECK (resolution IN ('hd', 'uhd')), -- which Version it can be used for
    position          INTEGER NOT NULL,
    is_any            INTEGER NOT NULL DEFAULT 0 CHECK (is_any IN (0, 1)),
    custom            INTEGER NOT NULL DEFAULT 0 CHECK (custom IN (0, 1)),
    enabled           INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    release_family    TEXT    NOT NULL DEFAULT 'bluray-web' CHECK (release_family IN ('bluray-web', 'remux-web', 'web', 'sqp')),
    language_rule     TEXT    NOT NULL CHECK (language_rule IN ('primary', 'original', 'en', 'de', 'fr')),
    -- What to do with a Release that only has the Original Language. A new Primary-Language Profile starts at 'offer'.
    original_language TEXT    NOT NULL CHECK (original_language IN ('reject', 'offer', 'accept')),
    movie_qualities   TEXT    CHECK (json_valid(movie_qualities)),
    series_qualities  TEXT    CHECK (json_valid(series_qualities)),
    movie_cutoff      TEXT,
    series_cutoff     TEXT,
    upgrade_until     INTEGER,
    min_score         INTEGER,
    movie_min_size    INTEGER,
    movie_max_size    INTEGER,
    episode_min_size  INTEGER,
    episode_max_size  INTEGER,
    CHECK (is_any = 0 OR (release_family = 'bluray-web' AND resolution = 'hd')),
    UNIQUE (key, resolution), -- for the foreign keys that keep a Profile at its own resolution
    CHECK (language_rule <> 'original' OR original_language = 'reject')
) STRICT;

-- The Profile a new Title gets for each of its two Versions. No row means that Version is off for new Titles.
CREATE TABLE version_defaults (
    kind        TEXT NOT NULL CHECK (kind IN ('movie', 'series')),
    resolution  TEXT NOT NULL,
    profile_key TEXT NOT NULL,
    PRIMARY KEY (kind, resolution),
    FOREIGN KEY (profile_key, resolution) REFERENCES profiles (key, resolution) ON DELETE CASCADE
) STRICT;

-- Library ---------------------------------------------------------------------------------------------------------------

CREATE TABLE titles (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT, -- never given out again: posters are cached by it
    kind                TEXT    NOT NULL CHECK (kind IN ('movie', 'series')),
    tmdb_id             INTEGER,
    tvdb_id             INTEGER,
    imdb_id             TEXT,
    title               TEXT    NOT NULL, -- English
    original_title      TEXT    NOT NULL,
    primary_title       TEXT    NOT NULL, -- in the Primary Language, as of the last refresh
    year                INTEGER,
    original_language   TEXT, -- ISO 639-1
    overview            TEXT    NOT NULL DEFAULT '',
    runtime_minutes     INTEGER,
    poster_path         TEXT, -- TMDB path; the file is cached under <config>/cache/posters
    tmdb_vote_average   REAL,
    tmdb_vote_count     INTEGER,
    network             TEXT,
    tvdb_status         TEXT,
    air_time            TEXT,
    air_timezone        TEXT,
    monitored           INTEGER NOT NULL DEFAULT 1 CHECK (monitored IN (0, 1)),
    series_monitor      TEXT    CHECK (series_monitor IN ('all', 'future', 'none')), -- NULL for a Movie
    monitor_new_seasons INTEGER NOT NULL DEFAULT 1 CHECK (monitor_new_seasons IN (0, 1)),
    monitor_specials    INTEGER NOT NULL DEFAULT 0 CHECK (monitor_specials IN (0, 1)),
    metadata_frozen     INTEGER NOT NULL DEFAULT 0 CHECK (metadata_frozen IN (0, 1)),
    root_folder         TEXT    NOT NULL,
    folder              TEXT, -- the Title's folder name, set by the first Import
    release_seen_at     INTEGER, -- when a Release for it was first seen
    added_at            INTEGER NOT NULL,
    refreshed_at        INTEGER NOT NULL,
    CHECK (kind = 'series' OR series_monitor IS NULL),
    CHECK (tmdb_id IS NOT NULL OR tvdb_id IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX titles_tmdb ON titles (kind, tmdb_id) WHERE tmdb_id IS NOT NULL;
CREATE UNIQUE INDEX titles_tvdb ON titles (kind, tvdb_id) WHERE tvdb_id IS NOT NULL;

CREATE TABLE title_aliases (
    id       INTEGER PRIMARY KEY,
    title_id INTEGER NOT NULL REFERENCES titles (id) ON DELETE CASCADE,
    alias    TEXT    NOT NULL,
    country  TEXT, -- ISO 3166-1, for an alternative title
    language TEXT  -- ISO 639-1, for a translation
) STRICT;
CREATE INDEX title_aliases_title ON title_aliases (title_id);

-- TMDB release types: 1 premiere, 2 limited theatrical, 3 theatrical, 4 digital, 5 physical, 6 TV.
CREATE TABLE title_release_dates (
    title_id      INTEGER NOT NULL REFERENCES titles (id) ON DELETE CASCADE,
    country       TEXT    NOT NULL,
    type          INTEGER NOT NULL CHECK (type BETWEEN 1 AND 6),
    date          TEXT    NOT NULL,
    certification TEXT
) STRICT;
CREATE INDEX title_release_dates_title ON title_release_dates (title_id);

CREATE TABLE seasons (
    title_id  INTEGER NOT NULL REFERENCES titles (id) ON DELETE CASCADE,
    number    INTEGER NOT NULL,
    monitored INTEGER NOT NULL DEFAULT 1 CHECK (monitored IN (0, 1)),
    PRIMARY KEY (title_id, number)
) STRICT;

CREATE TABLE episodes (
    id             INTEGER PRIMARY KEY,
    title_id       INTEGER NOT NULL,
    season         INTEGER NOT NULL,
    number         INTEGER NOT NULL,
    tvdb_id        INTEGER,
    name           TEXT    NOT NULL DEFAULT '',
    primary_name   TEXT    NOT NULL DEFAULT '',
    overview       TEXT    NOT NULL DEFAULT '',
    air_date       TEXT,
    monitored      INTEGER NOT NULL DEFAULT 1 CHECK (monitored IN (0, 1)),
    placeholder_at INTEGER, -- set while TheTVDB does not list the episode yet
    UNIQUE (title_id, season, number),
    FOREIGN KEY (title_id, season) REFERENCES seasons (title_id, number) ON DELETE CASCADE
) STRICT;

-- A Title is kept in HD, in UHD or both.
CREATE TABLE versions (
    id          INTEGER PRIMARY KEY,
    title_id    INTEGER NOT NULL REFERENCES titles (id) ON DELETE CASCADE,
    resolution  TEXT    NOT NULL CHECK (resolution IN ('hd', 'uhd')),
    profile_key TEXT    NOT NULL,
    added_at    INTEGER NOT NULL,
    UNIQUE (title_id, resolution),
    FOREIGN KEY (profile_key, resolution) REFERENCES profiles (key, resolution)
) STRICT;

-- Grabs -----------------------------------------------------------------------------------------------------------------

-- A Grab outlives its Title, Version and plugin instances.
CREATE TABLE grabs (
    id                  INTEGER PRIMARY KEY,
    title_id            INTEGER REFERENCES titles (id) ON DELETE SET NULL,
    version_id          INTEGER REFERENCES versions (id) ON DELETE SET NULL,
    release_guid        TEXT    NOT NULL,
    release_name        TEXT    NOT NULL,
    indexer_id          INTEGER REFERENCES plugin_instances (id) ON DELETE SET NULL,
    indexer_name        TEXT    NOT NULL,
    protocol            TEXT    NOT NULL DEFAULT 'usenet',
    size                INTEGER NOT NULL,
    published_at        INTEGER NOT NULL,
    score               INTEGER NOT NULL,
    parsed              TEXT    NOT NULL CHECK (json_valid(parsed)),
    verdict             TEXT    NOT NULL CHECK (json_valid(verdict)),
    overridden          INTEGER NOT NULL DEFAULT 0 CHECK (overridden IN (0, 1)),
    is_upgrade          INTEGER NOT NULL DEFAULT 0 CHECK (is_upgrade IN (0, 1)),
    client_instance_id  INTEGER REFERENCES plugin_instances (id) ON DELETE SET NULL,
    client_job_id       TEXT    NOT NULL,
    state               TEXT    NOT NULL CHECK (state IN ('sent', 'downloading', 'completed', 'importing', 'imported', 'failed')),
    failure             TEXT,
    failure_message     TEXT, -- the download client's own words
    stalled_reason      TEXT,
    stalled_since       INTEGER,
    next_import_at      INTEGER,
    covers_wanted       INTEGER,
    replaces_files      INTEGER,
    score_delta         INTEGER,
    import_checking     INTEGER,
    import_replaced     INTEGER,
    download_started_at INTEGER,
    download_done_at    INTEGER,
    created_at          INTEGER NOT NULL,
    updated_at          INTEGER NOT NULL
) STRICT;
CREATE INDEX grabs_version ON grabs (version_id);
CREATE INDEX grabs_state ON grabs (state);
CREATE UNIQUE INDEX grabs_client_job ON grabs (client_instance_id, client_job_id);

CREATE TABLE grab_episodes (
    grab_id    INTEGER NOT NULL REFERENCES grabs (id) ON DELETE CASCADE,
    episode_id INTEGER NOT NULL REFERENCES episodes (id) ON DELETE CASCADE,
    PRIMARY KEY (grab_id, episode_id)
) STRICT;
CREATE INDEX grab_episodes_episode ON grab_episodes (episode_id);

-- Releases never to grab again.
CREATE TABLE blocklist (
    id           INTEGER PRIMARY KEY,
    release_name TEXT    NOT NULL,
    indexer_id   INTEGER REFERENCES plugin_instances (id) ON DELETE SET NULL,
    guid         TEXT    NOT NULL,
    published_at INTEGER NOT NULL,
    size         INTEGER NOT NULL,
    reason       TEXT    NOT NULL,
    title_id     INTEGER REFERENCES titles (id) ON DELETE SET NULL,
    grab_id      INTEGER REFERENCES grabs (id) ON DELETE SET NULL,
    created_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX blocklist_name ON blocklist (release_name);
CREATE INDEX blocklist_guid ON blocklist (indexer_id, guid);

CREATE TABLE files (
    id             INTEGER PRIMARY KEY,
    version_id     INTEGER NOT NULL REFERENCES versions (id) ON DELETE CASCADE,
    grab_id        INTEGER REFERENCES grabs (id) ON DELETE SET NULL,
    path           TEXT    NOT NULL,
    size           INTEGER NOT NULL,
    release_name   TEXT    NOT NULL,
    parsed_release TEXT    CHECK (json_valid(parsed_release)),
    probe          TEXT    CHECK (json_valid(probe)),
    score          INTEGER,
    replaced_score INTEGER, -- the Score of the file this one upgraded
    misfit         INTEGER NOT NULL DEFAULT 0 CHECK (misfit IN (0, 1)),
    original_only  INTEGER NOT NULL DEFAULT 0 CHECK (original_only IN (0, 1)), -- Original Language audio only
    imported_at    INTEGER NOT NULL
) STRICT;
CREATE INDEX files_version ON files (version_id);

CREATE TABLE file_episodes (
    file_id    INTEGER NOT NULL REFERENCES files (id) ON DELETE CASCADE,
    version_id INTEGER NOT NULL REFERENCES versions (id) ON DELETE CASCADE,
    episode_id INTEGER NOT NULL REFERENCES episodes (id) ON DELETE CASCADE,
    PRIMARY KEY (file_id, episode_id),
    UNIQUE (version_id, episode_id)
) STRICT;
CREATE INDEX file_episodes_episode ON file_episodes (episode_id);

-- Searching -------------------------------------------------------------------------------------------------------------

-- When a Version is next searched: one row per Movie Version, or per season of a Series Version.
CREATE TABLE search_state (
    id               INTEGER PRIMARY KEY,
    version_id       INTEGER NOT NULL REFERENCES versions (id) ON DELETE CASCADE,
    season           INTEGER,
    next_missing_at  INTEGER,
    last_missing_at  INTEGER,
    next_upgrade_at  INTEGER,
    last_upgrade_at  INTEGER,
    fresh            INTEGER NOT NULL DEFAULT 0 CHECK (fresh IN (0, 1)),
    requested_by     TEXT,
    missing_failures INTEGER NOT NULL DEFAULT 0,
    retry_count      INTEGER NOT NULL DEFAULT 0,
    retry_not_before INTEGER
) STRICT;
CREATE UNIQUE INDEX search_state_unit ON search_state (version_id, coalesce(season, -1));

-- What the last search found, for a Version (episode_id NULL) or for one of its episodes.
CREATE TABLE searches (
    version_id INTEGER NOT NULL REFERENCES versions (id) ON DELETE CASCADE,
    episode_id INTEGER REFERENCES episodes (id) ON DELETE CASCADE,
    at         INTEGER NOT NULL,
    releases   INTEGER NOT NULL CHECK (releases >= 0),
    outcome    TEXT    NOT NULL CHECK (outcome IN ('grabbed', 'nothing_fit', 'no_indexer', 'error')),
    reasons    TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(reasons)),
    upgrade    INTEGER NOT NULL DEFAULT 0 CHECK (upgrade IN (0, 1))
) STRICT;
CREATE INDEX searches_episode ON searches (episode_id);
CREATE UNIQUE INDEX searches_unit ON searches (version_id, coalesce(episode_id, 0));

-- The best Release with only Original Language audio found for a Movie Version or an episode.
CREATE TABLE original_offers (
    id           INTEGER PRIMARY KEY,
    version_id   INTEGER NOT NULL REFERENCES versions (id) ON DELETE CASCADE,
    episode_id   INTEGER REFERENCES episodes (id) ON DELETE CASCADE,
    release_guid TEXT    NOT NULL,
    release_name TEXT    NOT NULL,
    indexer_id   INTEGER REFERENCES plugin_instances (id) ON DELETE SET NULL,
    indexer_name TEXT    NOT NULL,
    download_url TEXT    NOT NULL,
    size         INTEGER NOT NULL,
    published_at INTEGER NOT NULL,
    score        INTEGER NOT NULL,
    parsed       TEXT    NOT NULL CHECK (json_valid(parsed)),
    verdict      TEXT    NOT NULL CHECK (json_valid(verdict)),
    pack         INTEGER NOT NULL DEFAULT 0 CHECK (pack IN (0, 1)),
    dismissed    INTEGER NOT NULL DEFAULT 0 CHECK (dismissed IN (0, 1)),
    found_at     INTEGER NOT NULL
) STRICT;
CREATE INDEX original_offers_episode ON original_offers (episode_id);
CREATE UNIQUE INDEX original_offers_unit ON original_offers (version_id, coalesce(episode_id, 0));

-- Requests --------------------------------------------------------------------------------------------------------------

CREATE TABLE requests (
    id                INTEGER PRIMARY KEY,
    source            TEXT    NOT NULL,
    source_request_id TEXT    NOT NULL,
    requester_id      TEXT    NOT NULL,
    requester_name    TEXT    NOT NULL, -- never an email address
    title_id          INTEGER REFERENCES titles (id) ON DELETE SET NULL,
    title_name        TEXT    NOT NULL DEFAULT '',
    outcome           TEXT    NOT NULL CHECK (outcome IN ('accepted', 'rejected')),
    reject_reason     TEXT    CHECK (reject_reason IN ('not_on_tvdb', 'unknown_title', 'no_enabled_profile')),
    watch_ahead       INTEGER NOT NULL DEFAULT 0 CHECK (watch_ahead IN (0, 1)), -- one season at a time
    silence_dismissed INTEGER NOT NULL DEFAULT 0 CHECK (silence_dismissed IN (0, 1)),
    created_at        INTEGER NOT NULL,
    last_asked_at     INTEGER,
    UNIQUE (source, source_request_id)
) STRICT;
CREATE INDEX requests_title ON requests (title_id);

-- No rows means the whole Series.
CREATE TABLE request_seasons (
    request_id INTEGER NOT NULL REFERENCES requests (id) ON DELETE CASCADE,
    season     INTEGER NOT NULL,
    PRIMARY KEY (request_id, season)
) STRICT;


-- What a Request asked for: HD, UHD or both.
CREATE TABLE request_versions (
    request_id  INTEGER NOT NULL REFERENCES requests (id) ON DELETE CASCADE,
    resolution  TEXT    NOT NULL CHECK (resolution IN ('hd', 'uhd')),
    profile_key TEXT    REFERENCES profiles (key) ON DELETE SET NULL,
    version_id  INTEGER REFERENCES versions (id) ON DELETE SET NULL,
    filled_at   INTEGER,
    PRIMARY KEY (request_id, resolution)
) STRICT;
CREATE INDEX request_versions_version ON request_versions (version_id);

CREATE TABLE reports (
    id         INTEGER PRIMARY KEY,
    source     TEXT    NOT NULL,
    source_ref TEXT    NOT NULL,
    version_id INTEGER NOT NULL REFERENCES versions (id) ON DELETE CASCADE,
    target     TEXT    NOT NULL CHECK (target IN ('movie', 'season', 'episode')),
    season     INTEGER, -- TheTVDB numbering
    episode    INTEGER,
    category   TEXT    NOT NULL,
    reporter   TEXT    NOT NULL,
    message    TEXT    NOT NULL,
    status     TEXT    NOT NULL CHECK (status IN ('open', 'resolved')),
    note       TEXT    NOT NULL, -- what Kestrel did last
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (source, source_ref)
) STRICT;
CREATE INDEX reports_version ON reports (version_id);

-- One row per Movie or episode a Report covers, with the file that held it then.
CREATE TABLE report_units (
    report_id  INTEGER NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
    episode_id INTEGER REFERENCES episodes (id) ON DELETE CASCADE,
    file_id    INTEGER REFERENCES files (id) ON DELETE SET NULL
) STRICT;
CREATE INDEX report_units_episode ON report_units (episode_id);
CREATE UNIQUE INDEX report_units_unit ON report_units (report_id, coalesce(episode_id, 0));
CREATE INDEX report_units_file ON report_units (file_id);

-- Log, health and jobs ----------------------------------------------------------------------------------------------------

-- Append-only. Rows outlive what they point at.
CREATE TABLE events (
    id            INTEGER PRIMARY KEY AUTOINCREMENT, -- never reused: the Log pages by it
    at            INTEGER NOT NULL,
    kind          TEXT    NOT NULL,
    routine       INTEGER NOT NULL DEFAULT 0 CHECK (routine IN (0, 1)),
    title_id      INTEGER REFERENCES titles (id) ON DELETE SET NULL,
    version_id    INTEGER REFERENCES versions (id) ON DELETE SET NULL,
    episode_id    INTEGER REFERENCES episodes (id) ON DELETE SET NULL,
    grab_id       INTEGER REFERENCES grabs (id) ON DELETE SET NULL,
    request_id    INTEGER REFERENCES requests (id) ON DELETE SET NULL,
    trigger_kind  TEXT    NOT NULL,
    trigger_actor TEXT,
    trigger_via   TEXT,
    reason        TEXT,
    message       TEXT    NOT NULL DEFAULT '',
    data          TEXT    CHECK (json_valid(data)) -- shaped by kind
) STRICT;
CREATE INDEX events_episode ON events (episode_id);
CREATE INDEX events_routine_at ON events (routine, at);

CREATE TABLE health_issues (
    id           INTEGER PRIMARY KEY,
    key          TEXT    NOT NULL UNIQUE,
    kind         TEXT    NOT NULL,
    severity     TEXT    NOT NULL CHECK (severity IN ('blocking', 'warning')),
    subject      TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(subject)),
    message      TEXT    NOT NULL,
    dismissible  INTEGER NOT NULL DEFAULT 0 CHECK (dismissible IN (0, 1)),
    count        INTEGER NOT NULL DEFAULT 1,
    first_at     INTEGER NOT NULL,
    last_at      INTEGER NOT NULL,
    dismissed_at INTEGER
) STRICT;

CREATE TABLE job_runs (
    id          INTEGER PRIMARY KEY,
    name        TEXT    NOT NULL,
    started_at  INTEGER NOT NULL,
    finished_at INTEGER NOT NULL,
    error       TEXT -- NULL when the pass succeeded
) STRICT;
CREATE INDEX job_runs_name ON job_runs (name, id);

CREATE TABLE folder_changes (
    id   INTEGER PRIMARY KEY AUTOINCREMENT, -- readers keep it as their marker
    at   INTEGER NOT NULL,
    path TEXT    NOT NULL,
    kind TEXT    NOT NULL CHECK (kind IN ('created', 'modified', 'deleted'))
) STRICT;
CREATE INDEX folder_changes_path ON folder_changes (path, id);

-- Adoption ----------------------------------------------------------------------------------------------------------------

CREATE TABLE adoption_plan (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    state          TEXT    NOT NULL CHECK (state IN ('idle', 'scanning', 'planned', 'committing')),
    monitor        TEXT    NOT NULL DEFAULT 'all',
    revision       INTEGER NOT NULL DEFAULT 0,
    done           INTEGER NOT NULL DEFAULT 0,
    total          INTEGER NOT NULL DEFAULT 0,
    error          TEXT,
    scanned_at     INTEGER,
    adopted        INTEGER,
    failed         INTEGER,
    adopted_titles TEXT    CHECK (json_valid(adopted_titles))
) STRICT;

CREATE TABLE adoption_rows (
    id     INTEGER PRIMARY KEY,
    status TEXT    NOT NULL CHECK (status IN ('matched', 'needs_choice', 'skipped')),
    ticked INTEGER NOT NULL DEFAULT 1 CHECK (ticked IN (0, 1)),
    data   TEXT    NOT NULL CHECK (json_valid(data))
) STRICT;

-- Plex ----------------------------------------------------------------------------------------------------------------

-- Accounts whose Watchlist has been taken as a baseline.
CREATE TABLE watchlist_accounts (
    account_id  TEXT    PRIMARY KEY,
    uuid        TEXT    NOT NULL,
    baseline_at INTEGER NOT NULL
) STRICT;

CREATE TABLE watchlist_entries (
    account_id    TEXT    NOT NULL REFERENCES watchlist_accounts (account_id) ON DELETE CASCADE,
    plex_guid     TEXT    NOT NULL,
    kind          TEXT    NOT NULL CHECK (kind IN ('movie', 'series', 'other')),
    title         TEXT    NOT NULL,
    tmdb_id       INTEGER,
    tvdb_id       INTEGER,
    first_seen_at INTEGER NOT NULL,
    request_id    INTEGER REFERENCES requests (id) ON DELETE SET NULL,
    PRIMARY KEY (account_id, plex_guid)
) STRICT;

-- What Kestrel marked in Plex, so it takes back only its own labels and badges.
CREATE TABLE plex_marks (
    title_id        INTEGER PRIMARY KEY REFERENCES titles (id) ON DELETE CASCADE,
    instance_id     INTEGER NOT NULL REFERENCES plugin_instances (id) ON DELETE CASCADE,
    section_key     TEXT    NOT NULL,
    item_id         TEXT    NOT NULL,
    item_kind       TEXT    NOT NULL CHECK (item_kind IN ('movie', 'series')),
    labels          TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(labels)),
    labelled_at     INTEGER,
    badge_at        INTEGER,
    badge_until     INTEGER,
    original_poster TEXT,
    badge_poster    TEXT
) STRICT;

CREATE TABLE plex_history_position (
    instance_id INTEGER PRIMARY KEY REFERENCES plugin_instances (id) ON DELETE CASCADE,
    viewed_at   INTEGER NOT NULL
) STRICT;

-- tvdb_id is NULL for a show Plex has no TheTVDB id for.
CREATE TABLE plex_shows (
    instance_id INTEGER NOT NULL REFERENCES plugin_instances (id) ON DELETE CASCADE,
    show_key    TEXT    NOT NULL,
    tvdb_id     INTEGER,
    resolved_at INTEGER NOT NULL,
    PRIMARY KEY (instance_id, show_key)
) STRICT;

-- Episodes anyone on the Plex server has played, kept even before the Series is a Title.
CREATE TABLE watch_ahead_plays (
    tvdb_id       INTEGER NOT NULL,
    season        INTEGER NOT NULL,
    episode       INTEGER NOT NULL,
    first_seen_at INTEGER NOT NULL,
    PRIMARY KEY (tvdb_id, season, episode)
) STRICT;
