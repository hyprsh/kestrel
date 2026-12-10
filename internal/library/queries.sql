-- name: InsertTitle :one
INSERT INTO titles (kind, tmdb_id, tvdb_id, imdb_id, title, original_title, primary_title, year, original_language,
                    overview, runtime, poster_path, monitored, series_monitor, root_folder, added_at, refreshed_at,
                    tmdb_vote_average, tmdb_vote_count)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING id;

-- name: InsertAlias :exec
INSERT INTO title_aliases (title_id, alias, country, language) VALUES (?, ?, ?, ?);

-- name: InsertReleaseDate :exec
INSERT INTO title_release_dates (title_id, country, type, date, certification) VALUES (?, ?, ?, ?, ?);

-- name: InsertVersion :one
INSERT INTO versions (title_id, slot, profile_key, added_at) VALUES (?, ?, ?, ?) RETURNING id;

-- name: InsertSearchState :exec
INSERT INTO search_state (version_id, season, next_missing_at, next_upgrade_at, fresh) VALUES (?, ?, ?, ?, ?);

-- name: GetTitleOfVersion :one
SELECT title_id FROM versions WHERE id = ?;

-- name: GetTitle :one
SELECT * FROM titles WHERE id = ?;

-- name: ListTitles :many
SELECT * FROM titles ORDER BY added_at DESC, id DESC;

-- The list's Titles and episodes without their overviews and names, which it never shows: a Library of thousands reads and
-- allocates megabytes of text for nothing otherwise. The columns keep the order of the tables, so a row converts to the model.
-- name: ListTitlesForList :many
SELECT id, kind, tmdb_id, tvdb_id, imdb_id, title, original_title, primary_title, year, original_language, '' AS overview, runtime, poster_path, monitored,
  series_monitor, metadata_frozen, root_folder, folder, added_at, refreshed_at, tmdb_vote_average, tmdb_vote_count, release_seen_at, network, tvdb_status,
  air_time, air_timezone, monitor_new_seasons, monitor_specials
FROM titles ORDER BY added_at DESC, id DESC;

-- The Titles with a monitored season: a Series counts as monitored by that too.
-- name: ListTitlesWithMonitoredSeason :many
SELECT DISTINCT title_id FROM seasons WHERE monitored = 1;

-- name: ListEpisodesForList :many
SELECT id, title_id, season, number, tvdb_id, '' AS name, air_date, monitored, '' AS primary_name, placeholder_at, '' AS overview
FROM episodes ORDER BY title_id, season, number;

-- name: ListVersions :many
SELECT id, title_id, slot, profile_key, added_at FROM versions ORDER BY title_id, id;

-- name: ListVersionsOfTitle :many
SELECT v.id, v.title_id, v.slot, v.profile_key, v.added_at FROM versions v JOIN slots s ON s.id = v.slot WHERE v.title_id = ? ORDER BY s.position, v.id;

-- name: ListFiles :many
SELECT id, version_id, path, size, release_name, parsed_release, probe, score, grab_id, imported_at FROM files;

-- The Library list and the agenda need each file's size and Version, not the kilobyte of release and probe JSON it holds.
-- name: ListFileSizes :many
SELECT id, version_id, size FROM files;

-- One Version's file for an episode and the parse of a Movie Version's file, misfits left out, for the agenda to ask only
-- about the entries it shows.
-- name: GetFileEpisodeRelease :one
SELECT f.parsed_release
FROM file_episodes fe JOIN files f ON f.id = fe.file_id
WHERE fe.version_id = ? AND fe.episode_id = ? AND f.id NOT IN (SELECT file_id FROM file_misfits);

-- name: GetVersionFileRelease :one
SELECT f.parsed_release FROM files f WHERE f.version_id = ? AND f.id NOT IN (SELECT file_id FROM file_misfits) ORDER BY f.id DESC LIMIT 1;

-- Bulk release lookups for the entries actually shown in an Upcoming window, replacing N+1 per-entry queries.
-- name: ListVersionFileReleasesOfVersions :many
SELECT f.version_id, f.parsed_release
FROM files f
WHERE f.version_id IN (sqlc.slice('version_ids')) AND f.id NOT IN (SELECT file_id FROM file_misfits)
ORDER BY f.id DESC;

-- name: ListFileEpisodeReleasesOfEpisodes :many
SELECT fe.version_id, fe.episode_id, f.parsed_release
FROM file_episodes fe JOIN files f ON f.id = fe.file_id
WHERE fe.episode_id IN (sqlc.slice('episode_ids')) AND f.id NOT IN (SELECT file_id FROM file_misfits);

-- Window-scoped Upcoming queries: avoid scanning the entire episode and file_episodes tables.
-- name: ListMovieFilledVersions :many
SELECT DISTINCT f.version_id
FROM files f JOIN versions v ON v.id = f.version_id JOIN titles t ON t.id = v.title_id
WHERE t.kind = 'movie' AND f.id NOT IN (SELECT file_id FROM file_misfits);

-- name: ListEpisodesInWindow :many
SELECT id, title_id, season, number, tvdb_id, name, air_date, monitored, primary_name, placeholder_at, overview
FROM episodes
WHERE air_date >= sqlc.arg('from_date') AND air_date <= sqlc.arg('to_date')
ORDER BY title_id, season, number;

-- name: ListUndatedEpisodes :many
SELECT id, title_id, season, number, tvdb_id, name, air_date, monitored, primary_name, placeholder_at, overview
FROM episodes
WHERE (air_date IS NULL OR air_date = '' OR length(air_date) != 10) AND season > 0 AND placeholder_at IS NULL
ORDER BY title_id, season, number;

-- name: ListSeasonBoundsOfTitles :many
SELECT title_id, season, CAST(MIN(number) AS INTEGER) AS first_num, CAST(MAX(number) AS INTEGER) AS last_num
FROM episodes
WHERE title_id IN (sqlc.slice('title_ids')) AND placeholder_at IS NULL
GROUP BY title_id, season;

-- name: ListFirstFiledOfEpisodes :many
SELECT fe.episode_id, CAST(MIN(f.imported_at) AS TEXT) AS imported_at
FROM file_episodes fe JOIN files f ON f.id = fe.file_id
WHERE fe.episode_id IN (sqlc.slice('episode_ids'))
GROUP BY fe.episode_id;

-- name: ListFilesOfTitle :many
SELECT f.id, f.version_id, f.path, f.size, f.release_name, f.parsed_release, f.probe, f.score, f.grab_id, f.imported_at
FROM files f JOIN versions v ON v.id = f.version_id WHERE v.title_id = ?;

-- name: ListAllReleaseDates :many
SELECT title_id, country, type, date, certification FROM title_release_dates;

-- name: ListReleaseDatesOfTitle :many
SELECT title_id, country, type, date, certification FROM title_release_dates WHERE title_id = ?;

-- name: ListAliasesOfTitle :many
SELECT alias, country, language FROM title_aliases WHERE title_id = ? ORDER BY id;

-- name: ListAliasesForSearch :many
SELECT title_id, alias FROM title_aliases;

-- name: FindTitlesByTMDB :many
SELECT id, tmdb_id FROM titles WHERE kind = ? AND tmdb_id IS NOT NULL;

-- name: FindTitleByKindTMDB :one
SELECT id FROM titles WHERE kind = ? AND tmdb_id = ? LIMIT 1;

-- name: FindTitlesByKindTMDBs :many
SELECT id, tmdb_id FROM titles WHERE kind = ? AND tmdb_id IN (sqlc.slice('tmdb_ids'));

-- name: FindTitleByTVDB :one
SELECT id FROM titles WHERE kind = 'series' AND tvdb_id = ?;

-- name: InsertSeason :exec
INSERT INTO seasons (title_id, number, monitored) VALUES (?, ?, ?);

-- name: InsertEpisode :exec
INSERT INTO episodes (title_id, season, number, tvdb_id, name, air_date, monitored, primary_name, overview) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);

-- name: ListSeasonsOfTitle :many
SELECT title_id, number, monitored FROM seasons WHERE title_id = ? ORDER BY number;

-- name: ListEpisodes :many
SELECT id, title_id, season, number, tvdb_id, name, air_date, monitored, primary_name, placeholder_at, overview FROM episodes ORDER BY title_id, season, number;

-- name: ListEpisodesOfTitle :many
SELECT id, title_id, season, number, tvdb_id, name, air_date, monitored, primary_name, placeholder_at, overview FROM episodes WHERE title_id = ? ORDER BY season, number;

-- A misfit file (it fails its Profile's gates) does not hold its episodes: they are Wanted again, as a misfit Movie is.
-- name: ListFileEpisodes :many
SELECT f.version_id, fe.episode_id, f.score FROM file_episodes fe JOIN files f ON f.id = fe.file_id
WHERE f.id NOT IN (SELECT file_id FROM file_misfits);

-- The Release each Version's file for an episode was parsed from, misfits left out as above.
-- name: ListFileEpisodeReleases :many
SELECT f.version_id, fe.episode_id, f.parsed_release
FROM file_episodes fe JOIN files f ON f.id = fe.file_id
WHERE f.id NOT IN (SELECT file_id FROM file_misfits);

-- name: ListFileEpisodesOfTitle :many
SELECT f.version_id, fe.episode_id, f.score
FROM file_episodes fe JOIN files f ON f.id = fe.file_id JOIN versions v ON v.id = f.version_id
WHERE v.title_id = ? AND f.id NOT IN (SELECT file_id FROM file_misfits);

-- The episodes of a Title that a Grab in flight covers, per Version: a Grab not yet Imported or Failed.
-- name: ListGrabbingEpisodesOfTitle :many
SELECT DISTINCT g.version_id, ge.episode_id
FROM grab_episodes ge JOIN grabs g ON g.id = ge.grab_id
WHERE g.title_id = ? AND g.version_id IS NOT NULL AND g.state NOT IN ('imported', 'failed');

-- name: ListAllFileEpisodesOfTitle :many
SELECT f.version_id, fe.episode_id, f.id AS file_id, f.path, f.size, f.release_name, f.parsed_release, f.probe, f.imported_at
FROM file_episodes fe JOIN files f ON f.id = fe.file_id JOIN versions v ON v.id = f.version_id WHERE v.title_id = ?;

-- When each episode's earliest file in any Version was imported, misfits included: a file shows the episode is out.
-- name: ListFirstFiled :many
SELECT fe.episode_id, CAST(MIN(f.imported_at) AS TEXT) AS imported_at
FROM file_episodes fe JOIN files f ON f.id = fe.file_id GROUP BY fe.episode_id;

-- name: ListFirstFiledOfTitle :many
SELECT fe.episode_id, CAST(MIN(f.imported_at) AS TEXT) AS imported_at
FROM file_episodes fe JOIN files f ON f.id = fe.file_id JOIN versions v ON v.id = f.version_id
WHERE v.title_id = ? GROUP BY fe.episode_id;

-- name: SetSeriesMonitor :exec
UPDATE titles SET series_monitor = ? WHERE id = ? AND kind = 'series';

-- name: SetSeriesMonitorOptions :exec
UPDATE titles SET monitor_new_seasons = ?, monitor_specials = ? WHERE id = ? AND kind = 'series';

-- name: SetEpisodeMonitored :exec
UPDATE episodes SET monitored = ? WHERE id = ?;

-- name: SetSeasonEpisodesMonitored :exec
UPDATE episodes SET monitored = ? WHERE title_id = ? AND season = ?;

-- name: SetSeasonMonitored :exec
UPDATE seasons SET monitored = ? WHERE title_id = ? AND number = ?;

-- name: RefreshSeasonsMonitored :exec
UPDATE seasons SET monitored = EXISTS (
    SELECT 1 FROM episodes e WHERE e.title_id = seasons.title_id AND e.season = seasons.number AND e.monitored = 1
) WHERE seasons.title_id = ?;

-- name: ListSearchStates :many
SELECT id, version_id, season, next_missing_at, last_missing_at, next_upgrade_at, last_upgrade_at, fresh, requested_by, missing_failures, retry_count, retry_not_before FROM search_state ORDER BY id;

-- A Title's search_state rows.
-- name: ListSearchStatesOfTitle :many
SELECT ss.* FROM search_state ss JOIN versions v ON v.id = ss.version_id WHERE v.title_id = ? ORDER BY ss.id;

-- The sweep's reads for some Titles only (a Title page, the Overview's Wanted list), as their unscoped twins above.
-- name: ListSearchStatesOfTitles :many
SELECT ss.* FROM search_state ss JOIN versions v ON v.id = ss.version_id WHERE v.title_id IN (sqlc.slice('title_ids')) ORDER BY ss.id;

-- name: ListSearchStatesOfVersions :many
SELECT * FROM search_state WHERE version_id IN (sqlc.slice('version_ids')) ORDER BY id;

-- name: ListTitleIDsOfVersions :many
SELECT DISTINCT title_id FROM versions WHERE id IN (sqlc.slice('version_ids')) ORDER BY title_id;

-- name: ListTitlesByIDs :many
SELECT * FROM titles WHERE id IN (sqlc.slice('title_ids')) ORDER BY added_at DESC, id DESC;

-- name: ListTitlesByIDsForList :many
SELECT id, kind, tmdb_id, tvdb_id, imdb_id, title, original_title, primary_title, year, original_language, '' AS overview, runtime, poster_path, monitored,
  series_monitor, metadata_frozen, root_folder, folder, added_at, refreshed_at, tmdb_vote_average, tmdb_vote_count, release_seen_at, network, tvdb_status,
  air_time, air_timezone, monitor_new_seasons, monitor_specials
FROM titles WHERE id IN (sqlc.slice('title_ids')) ORDER BY added_at DESC, id DESC;

-- name: ListVersionsOfTitles :many
SELECT id, title_id, slot, profile_key, added_at FROM versions WHERE title_id IN (sqlc.slice('title_ids')) ORDER BY title_id, id;

-- name: ListFilesOfTitles :many
SELECT f.id, f.version_id, f.path, f.size, f.release_name, f.parsed_release, f.probe, f.score, f.grab_id, f.imported_at
FROM files f JOIN versions v ON v.id = f.version_id WHERE v.title_id IN (sqlc.slice('title_ids'));

-- name: ListFileSizesOfTitles :many
SELECT f.id, f.version_id, f.size
FROM files f JOIN versions v ON v.id = f.version_id WHERE v.title_id IN (sqlc.slice('title_ids'));

-- name: ListReleaseDatesOfTitles :many
SELECT title_id, country, type, date, certification FROM title_release_dates WHERE title_id IN (sqlc.slice('title_ids'));

-- name: ListEpisodesOfTitles :many
SELECT id, title_id, season, number, tvdb_id, name, air_date, monitored, primary_name, placeholder_at, overview FROM episodes WHERE title_id IN (sqlc.slice('title_ids')) ORDER BY title_id, season, number;

-- name: ListEpisodesOfTitlesForList :many
SELECT id, title_id, season, number, tvdb_id, '' AS name, air_date, monitored, '' AS primary_name, placeholder_at, '' AS overview
FROM episodes WHERE title_id IN (sqlc.slice('title_ids')) ORDER BY title_id, season, number;

-- name: ListFileEpisodesOfTitles :many
SELECT f.version_id, fe.episode_id, f.score
FROM file_episodes fe JOIN files f ON f.id = fe.file_id JOIN versions v ON v.id = f.version_id
WHERE v.title_id IN (sqlc.slice('title_ids')) AND f.id NOT IN (SELECT file_id FROM file_misfits);

-- name: ListFirstFiledOfTitles :many
SELECT fe.episode_id, CAST(MIN(f.imported_at) AS TEXT) AS imported_at
FROM file_episodes fe JOIN files f ON f.id = fe.file_id JOIN versions v ON v.id = f.version_id
WHERE v.title_id IN (sqlc.slice('title_ids')) GROUP BY fe.episode_id;

-- A Version's search_state rows.
-- name: ListSearchStatesOfVersion :many
SELECT * FROM search_state WHERE version_id = ? ORDER BY id;

-- name: MarkSearchStateMissing :exec
UPDATE search_state SET last_missing_at = ?, next_missing_at = ?, missing_failures = ?, requested_by = NULL WHERE id = ?;

-- name: SetSearchStateRetry :exec
UPDATE search_state SET retry_count = ?, retry_not_before = ? WHERE version_id = ?;

-- name: SetSearchStateNextMissingBefore :exec
UPDATE search_state SET next_missing_at = ? WHERE version_id = ? AND (next_missing_at IS NULL OR next_missing_at > ?);

-- name: SetSearchStateNextUpgrade :exec
UPDATE search_state SET next_upgrade_at = ? WHERE id = ?;

-- name: SetSearchStateNextMissing :exec
UPDATE search_state SET next_missing_at = ?, requested_by = ? WHERE id = ?;

-- name: MarkUpgradeSearched :exec
UPDATE search_state SET last_upgrade_at = ?, next_upgrade_at = ? WHERE version_id = ?;

-- name: SetNextMissing :exec
UPDATE search_state SET next_missing_at = ? WHERE version_id = ?;

-- name: SetTitleFolder :exec
UPDATE titles SET folder = ? WHERE id = ? AND folder IS NULL;

-- name: ListFilesOfVersion :many
SELECT id, version_id, path, size, release_name, parsed_release, probe, score, grab_id, imported_at FROM files WHERE version_id = ?;

-- name: DeleteFile :exec
DELETE FROM files WHERE id = ?;

-- name: InsertFile :one
INSERT INTO files (version_id, path, size, release_name, parsed_release, probe, score, grab_id, imported_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
RETURNING id;

-- name: GetFileOfGrab :one
SELECT id, version_id, path, size, release_name, parsed_release, probe, score, grab_id, imported_at FROM files WHERE grab_id = ? AND version_id = ? LIMIT 1;

-- name: SetNextMissingSeason :exec
UPDATE search_state SET next_missing_at = ? WHERE version_id = ? AND season = ?;

-- name: FindTitleByKindTVDB :one
SELECT id FROM titles WHERE kind = ? AND tvdb_id = ?;

-- name: InsertFileEpisode :exec
INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (?, ?, ?);

-- name: GetFileOfVersionEpisode :one
SELECT file_id FROM file_episodes WHERE version_id = ? AND episode_id = ?;

-- name: DeleteFileEpisode :exec
DELETE FROM file_episodes WHERE version_id = ? AND episode_id = ?;

-- name: CountFileEpisodes :one
SELECT COUNT(*) FROM file_episodes WHERE file_id = ?;

-- name: GetFile :one
SELECT id, version_id, path, size, release_name, parsed_release, probe, score, grab_id, imported_at FROM files WHERE id = ?;

-- name: ListFilesOfGrab :many
SELECT id, version_id, path, size, release_name, parsed_release, probe, score, grab_id, imported_at FROM files WHERE grab_id = ? AND version_id = ? ORDER BY id;

-- name: ListMisfitFileIDs :many
SELECT file_id FROM file_misfits;

-- name: ClearMisfit :exec
DELETE FROM file_misfits WHERE file_id = ?;

-- name: SetMisfit :exec
INSERT OR IGNORE INTO file_misfits (file_id) VALUES (?);

-- name: ListOriginalFileIDs :many
SELECT file_id FROM file_originals;

-- name: ClearOriginal :exec
DELETE FROM file_originals WHERE file_id = ?;

-- name: SetOriginal :exec
INSERT OR IGNORE INTO file_originals (file_id) VALUES (?);

-- name: SetReplacedScore :exec
INSERT OR REPLACE INTO file_replaced_scores (file_id, score) VALUES (?, ?);

-- name: SetFileScore :exec
UPDATE files SET score = ? WHERE id = ?;

-- name: SetVersionProfile :exec
UPDATE versions SET profile_key = ? WHERE id = ?;

-- name: GetVersion :one
SELECT id, title_id, slot, profile_key, added_at FROM versions WHERE id = ?;

-- name: DeleteVersion :exec
DELETE FROM versions WHERE id = ?;

-- name: DeleteTitle :exec
DELETE FROM titles WHERE id = ?;

-- name: SetNextSearchesAll :exec
UPDATE search_state SET next_missing_at = ?, next_upgrade_at = ? WHERE version_id = ?;

-- name: ListRefreshable :many
SELECT id, kind, tmdb_id, tvdb_id, refreshed_at FROM titles WHERE metadata_frozen = 0 ORDER BY id;

-- name: SetMetadataFrozen :exec
UPDATE titles SET metadata_frozen = ? WHERE id = ?;

-- name: UpdateTitleMetadata :exec
UPDATE titles SET title = ?, original_title = ?, primary_title = ?, year = ?,
    original_language = ?, overview = ?, runtime = ?, poster_path = ?, refreshed_at = ?,
    tmdb_vote_average = ?, tmdb_vote_count = ?
WHERE id = ?;

-- What a refresh learned of a Series' network, status and air time. A value it
-- could not learn ('') leaves the stored one alone.
-- name: SetSeriesAiring :exec
UPDATE titles SET network = COALESCE(NULLIF(sqlc.arg(network), ''), network),
    tvdb_status = COALESCE(NULLIF(sqlc.arg(tvdb_status), ''), tvdb_status),
    air_time = COALESCE(NULLIF(sqlc.arg(air_time), ''), air_time),
    air_timezone = COALESCE(NULLIF(sqlc.arg(air_timezone), ''), air_timezone)
WHERE id = sqlc.arg(id);

-- name: DeleteAliasesOfTitle :exec
DELETE FROM title_aliases WHERE title_id = ?;

-- name: DeleteReleaseDatesOfTitle :exec
DELETE FROM title_release_dates WHERE title_id = ?;

-- name: UpdateEpisode :exec
-- TheTVDB lists every episode it updates, so a Placeholder Episode it matches is adopted.
UPDATE episodes SET season = ?, number = ?, tvdb_id = ?, name = ?, air_date = ?, primary_name = ?, overview = ?, placeholder_at = NULL
WHERE id = ?;

-- name: InsertPlaceholderEpisode :exec
INSERT INTO episodes (title_id, season, number, monitored, placeholder_at) VALUES (?, ?, ?, 1, ?)
ON CONFLICT (title_id, season, number) DO NOTHING;

-- name: ListFileEpisodesOfEpisode :many
SELECT file_id, version_id FROM file_episodes WHERE episode_id = ?;

-- name: MoveFileEpisode :exec
UPDATE file_episodes SET episode_id = sqlc.arg(to_episode) WHERE version_id = sqlc.arg(version_id) AND episode_id = sqlc.arg(from_episode);

-- name: DeleteEpisode :exec
DELETE FROM episodes WHERE id = ?;

-- The Placeholder Episodes of a Title that hold no file in any Version.
-- name: ListFilelessPlaceholders :many
SELECT id FROM episodes
WHERE episodes.title_id = ? AND episodes.placeholder_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM file_episodes fe WHERE fe.episode_id = episodes.id);

-- name: ParkEpisodeNumber :exec
UPDATE episodes SET number = -id WHERE id = ?;

-- name: ListSeasonNumbers :many
SELECT number FROM seasons WHERE title_id = ?;

-- name: ListFilesWithSlot :many
SELECT f.id, f.version_id, v.slot, f.path, f.parsed_release, f.probe
FROM files f JOIN versions v ON v.id = f.version_id WHERE v.title_id = ? ORDER BY f.id;

-- name: ListFileEpisodeRefs :many
SELECT fe.file_id, e.season, e.number
FROM file_episodes fe JOIN episodes e ON e.id = fe.episode_id JOIN files f ON f.id = fe.file_id JOIN versions v ON v.id = f.version_id
WHERE v.title_id = ? ORDER BY e.season, e.number;

-- name: SetFilePath :exec
UPDATE files SET path = ? WHERE id = ?;

-- name: ForceTitleFolder :exec
UPDATE titles SET folder = ? WHERE id = ?;


-- name: ListRecentFiles :many
SELECT f.id, f.version_id, v.title_id, v.slot, f.release_name, f.score, f.grab_id, f.imported_at, COALESCE(g.is_upgrade, 0) AS is_upgrade, r.score AS replaced_score
FROM files f JOIN versions v ON v.id = f.version_id LEFT JOIN grabs g ON g.id = f.grab_id LEFT JOIN file_replaced_scores r ON r.file_id = f.id
WHERE f.grab_id IS NOT NULL
ORDER BY f.imported_at DESC, f.id DESC LIMIT ?;

-- name: CountImportsSince :one
SELECT COUNT(DISTINCT grab_id) FROM files WHERE grab_id IS NOT NULL AND imported_at >= ?;

-- name: SetTitleMonitored :exec
UPDATE titles SET monitored = ? WHERE id = ? AND kind = 'movie';

-- name: MarkReleaseSeen :exec
UPDATE titles SET release_seen_at = COALESCE(release_seen_at, ?) WHERE id = ? AND kind = 'movie';

-- name: SetUpgradesDueSince :exec
UPDATE search_state SET next_upgrade_at = ? WHERE last_upgrade_at >= ?;

-- name: SetTitleRootFolder :exec
UPDATE titles SET root_folder = ? WHERE id = ?;

-- The files that Grabs (not Upgrades) filled a Version with in a window, one row per episode of a Series file and one for a Movie file.
-- name: ListGrabFilled :many
SELECT f.version_id, f.imported_at, CAST(coalesce(fe.episode_id, 0) AS INTEGER) AS episode_id
FROM files f JOIN grabs g ON g.id = f.grab_id LEFT JOIN file_episodes fe ON fe.file_id = f.id
WHERE g.is_upgrade = 0 AND f.imported_at >= sqlc.arg(from_at) AND f.imported_at < sqlc.arg(to_at);

-- The units an open Report holds reported, with the file reported for each: episode_id is NULL for a Movie.
-- name: ListReportedUnits :many
SELECT u.file_id, u.episode_id FROM report_units u JOIN reports r ON r.id = u.report_id
WHERE r.status = 'open' AND u.file_id IS NOT NULL;
