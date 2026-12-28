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
- **Settings** are one document per section: `GET` and `PATCH /settings/{section}`. A Primary Language change applies before
  the answer, so there is no pending Language, and there are no settings warnings (two Profiles with one recipe). The download client's live status moves to `GET /downloads`.
- **Profiles** say `resolution` (`hd` or `uhd`) and `any`, and have no Slot fields, height range or TRaSH file names. A new one that has an Original-Language choice starts at `offer`.
- **TRaSH** has its own section, `/settings/trash`, with the daily switch and the commit in use.
- **File names** carry no label, so renaming a Slot's files goes.
- **Adoption** files a video under HD or UHD by what the probe says, so `slot` and `slot_guessed` go; a file says `resolution` and `profile_key`.
- **4K per episode.** A Series' UHD Version wants a monitored episode only where the episode's `uhd` is on. Adopting a Series partly in 4K does not fetch the rest; one wholly in 4K stays so.
- **The update check** has its own section, `/settings/updates`. Statistics and Needs attention name `resolution`s instead of Slots, and Long Missing gives `profile_key`.

## Port order

Each piece ports the Go tests that describe its behaviour to `bun test` and keeps to its own folders under `server/src/`. A piece adds its routes to its own contract file and its loops to the job runner.

| # | Piece | Folders | From Go | Needs |
|---|---|---|---|---|
| 3 | Release parsing, scoring, Profiles and TRaSH updates | `release/`, `scoring/`, `profiles/` | `release`, `scoring`, `resolution` | skeleton |
| 7 | Acquire: search, RSS, Grabs, tracking, blocklist, Original Offers, queue | `acquire/` | `acquire` | 3, 4, 6 |
| 11 | Health, Needs attention, statistics, update check, About | `health/`, `stats/`, `updates/` | `health`, `stats`, `updates` | 1, 4 |
| 12 | Switch over: the image, then removing Go | | | all |

- Pieces 1 to 4 and 6 to 11 are built: the HTTP core, accounts with settings, release parsing with Profiles and TRaSH updates, the plugins with indexers and downloads, the Library, search with downloads, Import, Adoption, Requests with Reports and Watch-ahead, and health with statistics and the update check. `server/README.md` says how to add a route and a Config File section.
- A piece brings its own settings and Config File sections: pausing Grabs, the update check, the Silo router.
- Not read yet: `KESTREL_LOG_LEVEL` has nothing to set until there are log levels.
- Left by 11 for the pieces that own them:
  - Switch over (12): `GET /about/notices`, once the notices are generated for this server.
- Left by 7:
  - Switch over (12), if the web app still wants them: `next_search_at` on a Version,
    one Log entry for a bulk change (each Title writes its own now), a Log entry of its own for pausing and resuming Grabs (it reads "Settings changed"),
    naming who asked for a bulk search or "Search all Wanted", and a deadline on the manual search.
  - Not ported: reusing a search's answers for a moment (`reuse.go`) and the log of skipped Releases (`skips.go`).
- Left by the Silo plugin (`silo-plugin/`), for Switch over (12): release its binaries (one build machine per
  platform) with `silo-repository.json`, give it `cmd/kestrel-silo`'s place, and rewrite the guide's "Silo requests and
  Slots" for HD and UHD.
- The web app uses the new API, all but About's notices, and the demo runs on the new server, which serves the app's
  build. Docker releases wait.
- Not ported with the web app's Library: "Upgrade wanted" on a row and "Upgrading to Cutoff" or "At Cutoff" on a Title page
  (the API does not say whether a file is below the Cutoff), the time of the next search (`next_search_at` above), and what
  the last search found, on the Overview's Searching card.
- Not ported with the web app's search and downloads: how many indexers a manual search asked and reusing its
  answers (`reuse.go` above), manual search of several chosen episodes (it searches their season), "checking N
  files" while an Import runs, and saying at once that an Upgrade search had nothing to look for.
- Not ported with the web app's Activity: the episodes and the Release count of the search running now (it names the
  Title, and the season where it is one).
- The guide still describes the Go version's Slots; rewrite it for HD and UHD Versions at the switch.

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
