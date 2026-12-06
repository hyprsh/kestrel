# Silo playback history: what per-person, per-Title data Kestrel can read

Answers hyprsh/kestrel#550.

## Sources

- **Silo server**, `github.com/Silo-Server/silo-server` (public), `main` at `835131fe13053363273196eaa29ac503e15aa350` (2026-12-06), shallow clone, nothing run. Cited as `silo:<path>`. No release tag was checked: **everything below is "as of that commit"**; Silo ships a feature-detection route (`GET /api/v2/admin/playback-history/capabilities`, below) for the version-dependent parts.
- **Kestrel's adapter**, cited as `kestrel:<path>`: `internal/plugin/adapters/silo/history.go` and `testdata/`.
- Nothing here was observed against a live Silo. The fixture is Kestrel's own, not a recording.

## 1. The row

The route is `GET /api/v2/admin/playback-history`, handler `silo:internal/apiv2/admin_playback_history.go` (struct `AdminPlaybackHistoryEntry`), prose in `silo:docs/admin-api.md` ("Playback history"). One row is one **finalized playback attempt** (one `session_id`), not one view of a Title.

Fields that matter for Kestrel:

| Field | Meaning | Source |
|---|---|---|
| `session_id` | unique per attempt; also the tiebreaker of the sort | `admin_playback_history.go` |
| `user_id`, `username` | the **login account**; `username` empty if the account is gone | same |
| `profile_id`, `profile_name` | the **household profile** that played; name as at play time (falls back to the id) | same |
| `media_item_id` | Silo catalog content id of the played item; **empty** when the attempt was not attributed to an item | same |
| `media_file_id` | the file the client **requested** (see §5) | same + `silo:internal/api/handlers/playback.go` (`requestedMediaFileID`) |
| `media_type` | `episode`, else the catalog item type (e.g. `movie`); empty when the item left the catalog | same + the SELECT in `silo:internal/api/handlers/admin_playback_history.go` (`COALESCE(CASE WHEN ep.content_id IS NOT NULL THEN 'episode' ELSE mi.type END, '')`) |
| `media_title`, `series_title`, `season_number`, `episode_number` | joined from the catalog at read time, so empty/null once the item or series is gone | same |
| `started_at`, `ended_at` | RFC 3339 instants | same |
| `end_position_seconds` | where the attempt ended; **not** watch time | same |
| `duration_seconds` | nullable: media duration, only known if the file still existed when the row was written | same + `playback.go` ~l.1375 |
| `completed` | bool, see §2 | same |
| `played_seconds`, `measured`, `start_position_seconds`, `paused_seconds`, `measured_since/until` | measured watch time; null on rows recorded before measurement existed | same |
| `play_method`, `video_decision`, `audio_decision`, `end_reason`, `device_id`, `device_platform`, `client_name`, `client_version`, `client_ip`, `subtitle`, route facts (`target_*`, `adaptation_reasons`, ...) | how it was delivered and on what device | same |
| `source_resolution`, `source_video_codec`, `source_hdr`, `source_video_range_type`, `source_container`, `source_bitrate_kbps`, `source_audio_*`, `library_id`, `library_name` | specs of the file that was played, **joined live from `media_files`** | same |

Item identification: **only Silo's own ids** (`media_item_id`, `media_file_id`) plus, for episodes, `series_title`/`season_number`/`episode_number`. The row carries **no guid (tmdb/tvdb/imdb) and no path.** Kestrel must resolve `media_item_id` through `GET /api/v2/catalog/items/{id}` (which has `series_id`, `tvdb_id`, `tmdb_id`, `imdb_id`; `kestrel:internal/plugin/adapters/silo/history.go` `catalogItem`) — that is already how the adapter finds the show. The same call should work for a movie's own provider ids (same struct; not checked against a movie fixture).

Movies **do appear**. `media_type` is the catalog item type for anything that is not an episode, and the fixture has a `movie` row (`kestrel:internal/plugin/adapters/silo/testdata/history_page1.json`, `"media_item_id": "movie-1"`). Kestrel drops them today: `kestrel:internal/plugin/adapters/silo/history.go` skips every row where `MediaType != "episode"`. (Only `movie` is seen in the fixture; other non-episode types, such as audiobooks, may also show up. Not enumerated.)

What Kestrel's adapter drops today: `user_id`, `username`, `profile_id`, `profile_name`, `media_file_id`, `session_id`, `started_at`, `watched_seconds`, `duration_seconds`, `played_seconds`, `end_position_seconds`, `end_reason`, and everything under `source_*`. All of it is in the response already; no new route is needed for the first cut.

## 2. Completed, partial, resume, abandoned

`completed` is computed **once, when the attempt is finalized**: `completed = thresholds.Watched(final_position, duration)`, only if the file still exists (`silo:internal/api/handlers/playback.go` ~l.1375–1383). `Watched` (`silo:internal/userstore/threshold.go`) is true when `position/duration` is **above the watched percentage (default 90, an admin setting)**, or the position has reached the file's **end-credits start** when known. It is a one-way latch across repeated finalizations of the same session (`completed = old OR new` in `silo:internal/api/handlers/playback_admin_store.go`).

Consequences:

- `completed` is about **position reaching the end**, not about time watched. A viewer who seeks to the credits gets `completed: true`. `played_seconds` (measured, excludes seeks, pauses and buffering) is the truthful watch time; it is null on old rows.
- `completed` is `false` and `duration_seconds` is null **if the file was gone when the attempt ended** (`if file != nil {...}`), so a play cut short by Kestrel deleting the file looks like an abandoned one.
- The threshold is server-side configuration; Kestrel cannot tell what it was when a row was written.

Distinguishing the cases (derived, Silo does not label them):

| Case | How it looks |
|---|---|
| Finished | `completed: true` |
| Partial / abandoned | `completed: false`; `played_seconds` small or `end_position_seconds/duration_seconds` low; `end_reason` `expired` (client went quiet), `aborted`, or `terminated` hints at abandonment, `stopped` at a deliberate stop |
| Resume | **Not a row type.** A resumed play is a new `session_id`; `start_position_seconds` > 0 (measured rows) and `end_position_seconds` past the resume point show it (`silo:docs/admin-api.md`). No link to the earlier attempt. |

`end_reason` is null on rows recorded before it existed and after some server teardowns. `completed=true` is available as a server-side filter, which is what the adapter uses; with `completed=all` (the default) Kestrel sees partials too.

## 3. Paging, backfill, retention, cost

- **Order** is `ended_at DESC, session_id DESC` (`adminPlaybackHistorySort`, `adminPlaybackHistoryTiebreaker` in `admin_playback_history.go`). The cursor is keyset on `(ended_at, session_id)`, so it walks **only toward older rows** — i.e. it *is* the backward-in-time direction. **It cannot page oldest-first**; the adapter comment says the same (`history.go`, "Silo cannot sort oldest first").
- **Backfill on first connection works**: omit `ended_after` and page until `has_more` is false, or bound a window with `ended_after` (inclusive) and `ended_before` (exclusive; `capabilities.ended_before`). Windows that share a bound never list a row twice (`silo:docs/admin-api.md`). Incremental reads are `ended_after = last seen`.
- The cursor is **opaque and bound** to operation, acting account+profile, every filter and the limit; changing a filter or `limit` mid-walk is refused, and `offset` is refused with 422 (`silo:docs/admin-api.md`, `Cursors` in `admin_playback_history.go`).
- **Page size**: default 50, **max 200**. There is **no total count** in the envelope, only `page.has_more` / `page.next_cursor`. A first full read costs `ceil(rows/200)` sequential requests, each a keyset query over `admin_playback_history` joined to users, items, episodes, files, libraries and nodes. Silo says pages "are one consistent read; later pages read the live log", so a row finalized mid-walk can appear or shift between pages. The adapter's "dedupe by session_id" is advisable.
- **Retention: Silo keeps playback history indefinitely as far as the source shows.** I searched Go and SQL for any `DELETE`/prune/retention applied to `admin_playback_history` and found none. The only retention setting found is `taskmanager.history_retention_days` (default 30), which is for the task-run history (`silo:internal/taskmanager/retention.go`, `.../tasks/cleanup_task_history.go`), not playback. History is part of backups (`silo:internal/backup/tables.go`). The one removal path found: **`user_id` has `ON DELETE CASCADE` to `users`** (`silo:migrations/sql/001_schema.sql`, `playback_history_admin_user_id_fkey`, never altered later), so **deleting an account deletes its history**. This contradicts the docs' "A deleted account lists with an empty `username`" (`silo:docs/admin-api.md`); I trust the migration over the sentence but did not run it.
- `silo:docs/admin-api.md` also notes older rows lack `played_seconds`, `end_reason`, device and route fields (nullable by design), so depth of history ≠ richness of history.
- **Auth**: an admin-account key. The narrower scope `admin:monitor:read` admits this route and its capabilities and detail routes (`silo:docs/api-keys-api.md`, "Monitoring and session control scopes"; `silo:internal/api/middleware/api_key_scopes.go`). That scope "never returns filesystem paths", which matters in §5.
- **Feature detection**: `GET /api/v2/admin/playback-history/capabilities` reports `available`, `ended_before`, `watch_measurement`, `route_facts`, `device_identity`, `end_reason`, `series_filter`, `session_detail` and others. Use it instead of version-sniffing.
- Server-side filters usable to shrink a read: `user_id`, `profile_id`, `media_item_id`, `series_id`, `library_id`, `completed`, `started_*`, `ended_*`.
- Also exists: `GET /api/v2/admin/insights/titles` ranks movies/series by plays/viewers and lists `least_finished` (needs at least 3 plays) (`silo:docs/admin-api.md`, "Insights"). It is an aggregate, not a source for per-person facts.

## 4. What `profile_id` is

- `GET /api/v2/profiles` lists the **household profiles of the key's own account** (`silo:internal/apiv2/profiles.go`; Kestrel's own comment in `history.go`: the catalog "answers only for a profile of the key's account"). Fields: `id`, `name`, `is_primary` ("the household parent (not the server admin role)"), `is_child`, `has_pin`, `max_content_rating`, `max_advisory_age`, `library_restrictions_enabled`, `allowed_library_ids`, `max_playback_quality`, `requests_allowed`, language prefs, avatar.
- So a profile is a **person-in-a-household** (parent, child, ...). A login **account** (`user_id`) owns several profiles ("A password belongs to a login account, not to an individual household profile", `silo:docs/auth-api.md`). Devices are a **separate registry** and are not profiles (`silo:docs/auth-api.md`, login sessions "separate from household profiles, registered devices and playback sessions"; `device_id` is its own field on the history row). A profile is therefore stable across a person's devices; there is no "device profile" in this sense.
- Gotchas:
  - `/api/v2/profiles` only lists the profiles of the calling key's account. For other accounts' profiles use the admin route `GET /api/v2/admin/users/{id}/profiles` (in the `admin:monitor:read` list, `silo:docs/api-keys-api.md`). The history row already carries `profile_id` + `profile_name` + `username`, so a name map needs no extra call.
  - `profile_id` is unique within the server only in combination with the account as far as the docs say; treat `(user_id, profile_id)` as the person key. (Not verified that profile ids are globally unique.)
  - `profile_name` is the name **at play time**; profiles can be renamed or deleted and old rows keep the old name.
  - One real person may have **two accounts** or share a profile; Silo cannot tell. A shared "Kids" profile is one viewer to Kestrel.
  - History is also written for Jellyfin-compat plays (`compat_origin`, `is_jellyfin_client`), mapped to the same profile model.

## 5. Which Variant was played

**Mostly yes, with one trap.**

- The row has **`media_file_id`**, and the joined `source_*` block (`source_resolution`, `source_video_codec`, `source_hdr`, `source_video_range_type`, `source_container`, `source_bitrate_kbps`, `source_audio_*`) describes the file played. So a "this was the 2160p copy" fact is directly on the row.
- To act on it, map `media_file_id` to a file Kestrel knows: `GET /api/v2/catalog/items/{id}/versions` (`listCatalogItemVersions`) lists versions with `file_id`, `resolution`, `codec_video`, `hdr`, `file_size`, `bitrate`, and `file_path` (`silo:internal/apiv2/catalog_items.go`, `FileVersion`), ordered 2160p > 1080p > ..., then HDR, then larger. `file_path` is **absent for viewers without file-path visibility** (`silo:docs/catalog-api.md`; and the `admin:monitor:read` scope never returns paths), so match Kestrel's file to Silo's `file_id` by resolution/size/codec or use a full-admin key. Not checked: which key class sees `file_path`.
- **Trap 1: requested vs effective file.** The row's `media_file_id` is the file the client **asked for** (`requestedMediaFileID`). The `source_*` specs are joined on `COALESCE(effective_media_file_id, media_file_id)` (SELECT in `admin_playback_history.go`), i.e. the file **actually played**. These differ when Silo falls back to another version (rejected or unplayable file, 4K/HDR or bitrate policy refusals; `silo:docs/playback-api.md`, "alternate versions"). The effective file's id is stored but **not exposed** in the API. Take Variant from `source_*`, not by looking up `media_file_id`, when they could disagree; and treat `media_file_id` matching a different resolution than `source_resolution` as a fallback case.
- **Trap 2: gone files.** `source_*`, `library_id` and `library_name` are **null when the file row has been removed** (doc strings in `admin_playback_history.go`). So once a copy is deleted and trashed, its history rows lose their resolution. They keep `media_file_id`, which is never reused (`silo:docs/architecture/missing-files.md`: "ids are never reused").
- **Trap 3: edition and multi-part.** One item can hold several files that are editions (`edition_key`) or parts of one presentation (`presentation_part_index`); a row names the one file played. How a multi-part play is split across rows was not checked.
- The row does not say which copy the viewer *chose* versus which Silo *picked*; there is no `chosen_by` field. `play_method` / `video_decision` describe delivery (direct/remux/transcode), and a **transcode of a 4K source to 1080p is recorded as a play of the 4K file**, with `target_resolution` showing delivery. For "nobody plays the 4K copy" this is the right way round (the 4K file was used), but one cannot tell whether a 1080p copy would have served the viewer.
- `/api/v2/profiles` carries `max_playback_quality` (1080p/2160p) and `quality_preference` per profile, which explains why a profile never plays 4K; useful context for a drop-the-4K proposal.

## 6. A file disappears

What the sources say (all from `silo:docs/architecture/missing-files.md` unless noted):

- **From a shelf (scan sees it gone):** the scanner marks the row `missing_since`; membership reconciliation removes the item's library memberships in the same pass, so catalog reads (browse, search, Home, counts) **hide it, even from an admin**; only a read by id still opens it. The item is held for the **removal grace (`scanner.file_removal_grace`, 24 h default)**: an orphaned movie/series survives with its collections, metadata, progress and artwork, so a replacement file relinks without a rematch. After the grace, reconciliation deletes the item. Missing file rows are removed by the trash sweep (`FileRepository.DeleteMissingByFolder`). Ebook/manga items are deleted immediately.
- **Safety:** a scan never marks files missing where its walk failed, or under an unreachable or suspect-empty library root. Deleting the **last** folder under a root leaves it suspect-empty and the titles **stay**. A scan scoped to a vanished sub-folder does mark them missing.
- **Arr webhooks:** Sonarr `SeriesDelete` / Radarr `MovieDelete` with `deletedFiles: true` become a scoped scan queued until the folder is really gone (checks for up to an hour). An upgrade as delete-then-import "only hides the title between the two" (`missing-files.md`). Whether Kestrel's own delete notifies Silo is Kestrel's adapter's concern; **a delete does nothing in Silo until a scan or webhook runs**, and Silo will keep listing and offering the file until then.
- **Playing a missing file:** serving an original, its subtitles or embedded tracks "is refused as for any missing file" (`missing-files.md`, stand-in rows). A file probed and rejected is tried against the item's other versions when alternates are allowed (`silo:docs/playback-api.md`).
- **Mid-watch:** **not documented.** I found no code or doc that describes a session whose source file is deleted while playing. Expect failure of whatever the file system does (an open file on Unix survives deletion; a seek, a new transcode segment or a replan to a different file would fail), and a final history row with `completed=false` and `duration_seconds` null, because completion needs the file row (§2). Treat it as "playback may break; unspecified" and have Kestrel check `GET /api/v2/admin/sessions` for live sessions on the item's `media_item_id` before deleting (that route is in the `admin:monitor:read` list, `silo:docs/api-keys-api.md`; its row shape was not read).
- **History after deletion:** rows survive (`admin_playback_history.media_file_id` has no foreign key to `media_files`, `silo:migrations/sql/001_schema.sql`), but lose the joined item title, file specs and library as above. The item itself is protected from orphan cleanup while history references it (`NOT EXISTS ... admin_playback_history` in `silo:internal/catalog/orphan_cleanup.go`).
- **Moved or retitled files** keep their `media_files.id` ("everything keyed to `media_files.id` follows it"), or are retitled to another item with a stand-in at the old path; a `media_item_id` in old history rows can be **re-attributed** by split/merge (`silo:internal/catalog/reattribute/reattribute.go` updates `admin_playback_history.media_item_id`). A Kestrel cache keyed on `media_item_id` can therefore go stale.

## 7. What we cannot get

- **A guid or path on the history row.** Only `media_item_id`/`media_file_id`; provider ids need one catalog call per distinct item, paths need a key that can see `file_path`.
- **The effective file's id** when it differs from the requested one; only its specs, and only while the file row exists.
- **A labelled "abandoned / partial / resume".** Derive it from `completed`, `played_seconds`, `end_position_seconds`, `duration_seconds` and `end_reason`; resumes are unlinked rows.
- **A reliable `completed` for plays that ended after the file vanished** (false, duration null).
- **The completion threshold in force when a row was written** (90% default, configurable, plus end-credits detection).
- **Oldest-first reads, a total count, or random access.** Only newest-to-oldest keyset paging, 200 per page, no `offset`.
- **History of deleted accounts** (cascade delete), **old fields on old rows** (`played_seconds`, `end_reason`, device, route facts are null before they existed), **the original profile name** if renamed (the stored one is as at play time; deleted profiles are not shown by `/profiles`).
- **A person who has two accounts** merged, or two people on one profile, split.
- **Anything about files outside Silo.** Silo's history is Silo plays only; Plex plays are a different connection.
- **Mid-watch deletion behaviour.** Not specified by Silo.
- **Cross-version guarantees.** Everything is as of the cited commit; nothing was run.

## 8. Verdict

Per-person (profile), per-Movie, completion-aware history **is obtainable** from the route Kestrel already calls: change the adapter to keep `user_id`, `profile_id`, `media_item_id`, `media_type`, `completed`, `played_seconds`, `duration_seconds`, `ended_at`, `media_file_id` and the `source_*` block, and stop discarding movies. Full backfill works (newest-first walk, 200 per page), retention looks unbounded, and **the Variant played is on the row** (specs always while the file exists; id with the requested-vs-effective caveat). The gaps are identity (Silo ids only, a catalog call to get guids), deleted-account history, and an undocumented mid-watch delete.
