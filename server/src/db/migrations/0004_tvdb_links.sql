-- The TheTVDB id the admin set for a TMDB Series Kestrel could not match.
CREATE TABLE tvdb_links (
  tmdb_id INTEGER PRIMARY KEY,
  tvdb_id INTEGER NOT NULL UNIQUE
) STRICT;
