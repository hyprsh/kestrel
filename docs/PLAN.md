# Plan

Kestrel is being rewritten in TypeScript on Bun. This is what comes later, and what was decided on the way.

## The rewrite

- A clean break: the API, database schema and config may be redesigned.
- Existing installs start fresh and Adopt the files on disk. There is no database import tool.
- Rewrite work collects on the `rewrite` branch.
- The web UI moves to shadcn on Base UI, the docs to Starlight, and CI is cut to a minimum.

## The new API

The Go API (`api/openapi.yaml`) is the starting point. A route keeps its path and shape unless this list changes it, so the web app and the Silo plugin move over mostly by renaming.

- **Base** `/api/v2`, and `api_major` is 2, so a client can tell the two servers apart.
- **Contract in TypeScript.** `server/src/api/contract/` declares each route with its request and response schemas. The server validates against them, the web app and the Silo plugin import their types, and `openapi.json` for outside scripts is generated from them. No hand-written spec and no committed generated code.
- **Unchanged conventions:** `snake_case`, integer ids, RFC 3339 UTC times, every field present (`null` for none), `application/problem+json` with a stable `code`, cursor paging, the session cookie, `X-Api-Key` and the one event stream.
- **No Slots.** A Title has `versions.hd` and `versions.uhd`, each a Version or `null`. `PUT /titles/{id}/versions/{resolution}` adds one or switches its Profile and `DELETE` removes it. Releases, search, file deletion and the Original Offer move under that path. `/versions/{id}` and `/slots` go.
- **Version defaults.** `/settings/version-defaults` holds the Profile a new Movie or Series gets for HD and for UHD, or off.
- **Requests and Reports** name `resolutions` instead of Slots.
- **Settings** are one document per section: `GET` and `PATCH /settings/{section}`. The download client's live status moves to `GET /downloads`.
- **Profiles** say `resolution` (`hd` or `uhd`) and `any`, and have no Slot fields, height range or TRaSH file names. A new one that has an Original-Language choice starts at `offer`.
- **TRaSH** has its own section, `/settings/trash`, with the daily switch and the commit in use.
- **File names** carry no label, so renaming a Slot's files goes.
- **The update check** has its own section, `/settings/updates`. Statistics and Needs attention name `resolution`s instead of Slots, and Long Missing gives `profile_key`.

## Port order

Each piece ports the Go tests that describe its behaviour to `bun test` and keeps to its own folders under `server/src/`. A piece adds its routes to its own contract file and its loops to the job runner.

| # | Piece | Folders | From Go | Needs |
|---|---|---|---|---|
| 3 | Release parsing, scoring, Profiles and TRaSH updates | `release/`, `scoring/`, `profiles/` | `release`, `scoring`, `resolution` | skeleton |
| 7 | Acquire: search, RSS, Grabs, tracking, blocklist, Original Offers, queue | `acquire/` | `acquire` | 3, 4, 6 |
| 8 | Import: probe, naming, renames, deletes, Clean up, media server refresh | `imports/`, `probe/` | `imports`, `probe` | 3, 4, 6 |
| 9 | Adoption | `adoption/` | `imports/adopt*` | 6, 8 |
| 10 | Requests, Reports and Watch-ahead | `requests/`, `reports/` | `requests`, `reports`, `watchahead` | 6, 7 |
| 11 | Health, Needs attention, statistics, update check, About | `health/`, `stats/`, `updates/` | `health`, `stats`, `updates` | 1, 4 |
| 12 | Switch over: the web app and demo on the new server, the image, then removing Go | | | all |

- Pieces 1 to 4, 6 and 11 are built: the HTTP core, accounts with settings, release parsing with Profiles and TRaSH updates, the plugins with indexers and downloads, the Library, and health with statistics and the update check. `server/README.md` says how to add a route and a Config File section.
- A piece brings its own settings and Config File sections: pausing Grabs, the update check, the Silo router.
- Not read yet: `KESTREL_LOG_LEVEL` has nothing to set until there are log levels.
- Left by 6 for the pieces that own them:
  - Acquire (7): the sweep and when a Version is next searched, `POST /titles/bulk`, search facts on Titles and episodes, a Movie Version showing `downloading`, the retry after a rejected Import (`retry` in `acquire.ts` does nothing), and giving a Release's unlisted episodes Placeholder Episodes (`unlistedOf`, `addPlaceholders`).
  - Import (8): moving a Title to another Root folder, deleting files with a Title or Version, re-scoring files when a Profile is switched, a file's quality, languages and Custom Formats (Upcoming lists no quality yet), and renaming a Title's folder and files when a refresh changes its English title or year.
  - Requests and Reports (10): who asked for a Title and which files are reported.
- Left by 3 for the pieces that own them:
  - Import (8): re-score stored files when the TRaSH data, a Profile or the Primary Language changes, and say so in the TRaSH update's Log entry. Count the files below their cutoff in `/profiles/details`.
  - Adoption (9): file an SD file under the Any Profile.
- Left by 11 for the pieces that own them:
  - Acquire (7): the stalled, stuck and Original Offer rows of Needs attention, `grabs_paused` in the system status, `current_bytes_per_second` in the statistics, `last_failure` on Long Missing items, and what a recovered connection's outage held up (`waited`, `lost`) on its `health_cleared` entry.
  - Import (8): raising its own Warnings (`exdev`, `refresh_failed`, `plex_no_section`), clearing `refresh_failed` when a media server passes a Test from Settings, asking `checkRootFolder` before each Import, and `below_cutoff` in the statistics.
  - Requests (10): the "Silo stopped asking" rows.
  - Switch over (12): `GET /about/notices`, once the notices are generated for this server.
- 7 and 8 in parallel.
- After 7 and 8: 9 and 10 in parallel.
- The web app moves to the new API area by area. Docker releases wait.

## Wanted, not built yet

- Music: find, download and file albums (#71).
- Maintenance: propose storage clean-up and smaller Versions from watch history (#363).
- Torrents: qBittorrent, Torznab and several download clients (#523).

## Left out

- IMDb and Rotten Tomatoes ratings. Neither has a free API, and OMDb needs a key from every user. TMDB's score is shown.

## How the Go version decided things

A starting point for the rewrite, which may change any of them.

- Movies take their metadata from TMDB. Series take seasons and episodes from TheTVDB in aired order, because indexers and Sonarr libraries number that way.
- Files have a fixed naming scheme with the Slot's label. The admin defines up to four Slots.
- One household Primary Language drives Profiles, parsing and search.
- Release parsing is a port of Radarr's and Sonarr's parsers, because TRaSH's Custom Formats are written against their output.
- A Profile is a recipe (resolution, release family, language) backed by a TRaSH profile, with the household's own limits on top.
- Automatic searches ask indexers by priority group, to spare small API quotas.
- A Release naming an episode TheTVDB does not list yet adds a placeholder episode.
- No job queue: periodic loops work out what is due from the data itself.
- The API is spec first. Live updates are one event stream that says what to refetch.
- A config file can declare settings, which the UI then can't change.
- Plugins are compiled in, behind stateless, data-only contracts.
- Silo sends Requests through its own router plugin, not by Kestrel posing as Radarr or Sonarr.
