-- name: InsertReport :one
INSERT INTO reports (source, source_ref, version_id, target, season, episode, category, reporter, message, status, note, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
RETURNING id;

-- name: InsertReportUnit :exec
INSERT INTO report_units (report_id, episode_id, file_id) VALUES (?, ?, ?);

-- name: SetReportUnitFile :exec
UPDATE report_units SET file_id = ? WHERE report_id = ? AND coalesce(episode_id, 0) = coalesce(sqlc.narg(episode_id), 0);

-- name: ListReportUnits :many
SELECT episode_id, file_id FROM report_units WHERE report_id = ? ORDER BY coalesce(episode_id, 0);

-- name: GetReport :one
SELECT r.*, v.title_id, v.slot FROM reports r JOIN versions v ON v.id = r.version_id WHERE r.id = ?;

-- name: GetReportBySource :one
SELECT r.*, v.title_id, v.slot FROM reports r JOIN versions v ON v.id = r.version_id WHERE r.source = ? AND r.source_ref = ?;

-- name: ListOpenReportsOfTitle :many
SELECT r.*, v.title_id, v.slot FROM reports r JOIN versions v ON v.id = r.version_id
WHERE v.title_id = ? AND r.status = 'open' ORDER BY r.id;

-- name: SetReportStatus :exec
UPDATE reports SET status = ?, note = ?, updated_at = ? WHERE id = ?;

-- The note of an open Report; one closed meanwhile keeps its own.
-- name: SetOpenReportNote :exec
UPDATE reports SET note = ?, updated_at = ? WHERE id = ? AND status = 'open';
