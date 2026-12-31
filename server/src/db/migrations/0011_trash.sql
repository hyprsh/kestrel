-- What Free up space deleted and a person can still put back. An entry is one Movie or season; its `id` names its
-- folder in the Root folder's trash. `moving` and `returning` are written before files move, so that a run that died
-- half way can be told from the disk and finished.
CREATE TABLE trash_entries (
    id          TEXT    PRIMARY KEY,
    title_id    INTEGER REFERENCES titles (id) ON DELETE SET NULL,
    title       TEXT    NOT NULL,
    year        INTEGER,
    season      INTEGER, -- NULL for a Movie
    root_folder TEXT    NOT NULL, -- whose trash it is in
    folder      TEXT, -- the Title's folder then
    monitoring  TEXT    NOT NULL CHECK (json_valid(monitoring)), -- as it was before
    state       TEXT    NOT NULL CHECK (state IN ('moving', 'held', 'returning')),
    expires_at  INTEGER NOT NULL
) STRICT;

CREATE TABLE trash_files (
    id       INTEGER PRIMARY KEY,
    entry_id TEXT    NOT NULL REFERENCES trash_entries (id) ON DELETE CASCADE,
    name     TEXT    NOT NULL, -- in the entry's folder
    path     TEXT    NOT NULL, -- where it was
    target   TEXT, -- where it goes back to, set while `returning`
    size     INTEGER NOT NULL,
    mtime    REAL    NOT NULL,
    inode    TEXT    NOT NULL, -- with the size and mtime, tells the file from another one put in its place
    record   TEXT    CHECK (json_valid(record)) -- the `files` row with its resolution and episodes; NULL for a subtitle
) STRICT;
CREATE INDEX trash_files_entry ON trash_files (entry_id);
