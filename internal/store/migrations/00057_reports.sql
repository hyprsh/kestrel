-- +goose Up
-- A Report is a problem someone reported with a Version's file, such as from Silo's "Report an issue". Kestrel
-- blocklists the reported release and replaces the file with another one. (source, source_ref) makes a retry from
-- the source find the Report it already made.
CREATE TABLE reports (
    id         INTEGER PRIMARY KEY,
    source     TEXT    NOT NULL,
    source_ref TEXT    NOT NULL,
    version_id INTEGER NOT NULL REFERENCES versions (id) ON DELETE CASCADE,
    -- target is what the Report is about: a movie, a season or an episode.
    target     TEXT    NOT NULL CHECK (target IN ('movie', 'season', 'episode')),
    -- season and episode are in TheTVDB's numbering; NULL where the target has none.
    season     INTEGER,
    episode    INTEGER,
    category   TEXT    NOT NULL,
    reporter   TEXT    NOT NULL,
    message    TEXT    NOT NULL,
    status     TEXT    NOT NULL CHECK (status IN ('open', 'resolved')),
    -- note says what Kestrel did last, for the admin.
    note       TEXT    NOT NULL,
    created_at TEXT    NOT NULL,
    updated_at TEXT    NOT NULL,
    UNIQUE (source, source_ref)
) STRICT;
CREATE INDEX reports_version ON reports (version_id);

-- One row per unit a Report covers: the Movie (episode_id NULL) or an episode, with the file that held it when it
-- was reported. While the Report is open that file is reported for that unit: any acceptable Release replaces it.
-- file_id goes NULL when the file is deleted, so the unit stays in the Report's scope.
CREATE TABLE report_units (
    report_id  INTEGER NOT NULL REFERENCES reports (id) ON DELETE CASCADE,
    episode_id INTEGER REFERENCES episodes (id) ON DELETE CASCADE,
    file_id    INTEGER REFERENCES files (id) ON DELETE SET NULL
) STRICT;
CREATE UNIQUE INDEX report_units_unit ON report_units (report_id, coalesce(episode_id, 0));
CREATE INDEX report_units_file ON report_units (file_id);

-- +goose Down
DROP TABLE report_units;
DROP TABLE reports;
