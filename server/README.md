# Kestrel server

The Kestrel server, on Bun 1.5. The web app in `web/` is served by it.

```sh
bun install        # at the root or here: the whole workspace
bun run dev        # on :7676, database in ../.dev/server
bun test
bun run test:aot   # the same tests, compiled ahead of time, as CI runs them
bun run check      # types and lint
bun run build      # dist/kestrel, one executable
```

Import needs `ffprobe` on the `PATH`, and YouTube needs `yt-dlp`, `ffmpeg` and QuickJS's `qjs`.

It serves the web app from `../web/dist`, so run `bun run build` in `web/` first. `bun run build` here puts that build into
the executable.

It reads `KESTREL_PORT`, `KESTREL_BASE_URL`, `KESTREL_CONFIG_DIR`, `KESTREL_DATA_DIR` (where the Root folders start
out), `KESTREL_API_KEY`, `KESTREL_CONFIG_FILE`, `KESTREL_LOG_LEVEL`, `KESTREL_TMDB_API_KEY`, `KESTREL_TVDB_API_KEY`
and `UMASK`, and the three provider URLs under Metadata.
`kestrel reset-password [--password-stdin]` sets a new admin password while the server runs.

## API

The contract is TypeScript: `src/api/contract/`, one file per area, imported by the server, the web app and the Silo
plugin. There is no spec to edit and nothing to generate; `{base}/api/v2/openapi.json` is built from it for outside
scripts. To add a route:

1. Declare it in your area's contract file with `route()` and the schemas in `schema.ts`.
2. Answer it with `handle()` (`src/api/router.ts`), which types the parameters, query, body and reply from the route.
   Throw a `Problem` to refuse. The third argument names what open tabs refetch afterwards.
3. Return the handlers from your module and add them in `createApp` (`src/app.ts`), which has `history`, `jobs`,
   `stream`, `documents`, `configFile` and `keys` to give them.

The JSON a `GET` answers is gzipped from 1 KB up, so a route that returns a secret must be a `POST`.

For a reply that is not JSON, give the route a `contentType` and return a `Response`. For a second success status, set
`status` in the context.

The router asks a `Guard` who is calling, refuses everything but the public routes without a login, and checks `Origin`
on writes. The guard is the accounts (`src/auth/accounts.ts`): a session cookie, `X-Api-Key` or a trusted reverse
proxy's login header.

`history.record()` writes the Log and tells the open streams; a request or a loop's pass supplies the trigger.
What a bulk change records for one Title goes into that Title's history only (`bulkKinds` in `history.ts`), and
`nameTitles()` words the one entry the Log shows instead.
`jobs.add()` registers a loop, `jobs.kick()` wakes it. There is no job queue: each loop works out what is due from the data itself. `stream.snapshot()` adds a live state to `/stream`.

## Logs

`KESTREL_LOG_LEVEL` silences the `console` methods below it (`src/log.ts`): `console.log` is info. For a debug line call
`debug(() => ...)`, whose function runs at that level only. Never put a secret or an indexer's link in one.

## Settings

Each section is one JSON document in the `settings` table (`src/settings/documents.ts`), read and changed with
`GET` and `PATCH {base}/api/v2/settings/{section}`. Declare both routes with `section()` in `contract/settings.ts` and
record what changed with `recordChange()`, which logs the keys and never the values.

To let the Config File declare something, add a `configSection()` to the list `createApp` applies
(`src/settings/sections.ts` has the first ones). It gets the value already checked against its schema, runs in one
transaction with every other section, and throws to stop the start. A secret is named as `<field>_env` and read with
`secretFrom()`. A write to what the file declares is refused with `configFile.refuse()`.

## Release names and scoring

`src/release` reads names as Radarr (Movies) and Sonarr (series) do, with their regexes in `regexes.ts`, and `src/scoring`
scores them against TRaSH's Custom Formats. Tests replay the data under `test/release/testdata` and
`test/scoring/testdata`, taken from the two programs; the README in each says how to record it again.

`src/scoring/trash.gen.ts`, which compiles the TRaSH snapshot in `trash/` in, is written by `bun scripts/gen-trash.ts`.
`THIRD_PARTY_NOTICES.md`, which About shows, is written by `bun scripts/gen-notices.ts`; `bun test` fails when the dependencies of the web app or the Silo plugin,
or the TRaSH snapshot, have moved on.

A name over 512 characters is not read at all, and the few
patterns that backtrack for seconds in `RegExp` run on `src/release/engine.ts`, which has a deadline.

Matching differs from the Go version:

- After heavy backtracking `RegExp` answers "no match" without saying so. A negated condition then holds, where Go skips
  a condition that timed out. None of TRaSH's patterns is known to get there.
- Names with the letter `İ`, full-width digits or characters outside the Basic Multilingual Plane (emoji) can read
  differently.
- A .NET-only construct that TRaSH does not use today (`\p{L}`, `(?s)`, `\z`) rejects the snapshot.

## Profiles and TRaSH updates

`src/profiles` owns the Profiles, the Version defaults and the Primary Language. A fresh install has the six builtin
Profiles and no Version defaults: setup asks for them. A Profile belongs to HD or UHD; `any` marks an HD one that takes
SD too.

The Config File declares them as `language_region`, `profiles` and `version_defaults`. `profiles` names every Profile the
household has, by key, each with `enabled` and `original_language`; one that is not builtin also gives `name`,
`release_family`, `resolution`, `any` if it takes SD, and `language_rule`. A Profile left out is disabled, and renamed
after its key if the file gives its name to another. `version_defaults` declares all four: one left out is off.

A Version default that the file's Profiles or Language leave without a fit (disabled, the other resolution, no TRaSH
profile for the kind) is turned off and logged. An unchanged Profile whose TRaSH profile has gone stays disabled rather
than stop the start; a new or changed one without a TRaSH profile ends it.

```yaml
profiles:
  hd-primary: { enabled: true, original_language: offer }
  remux-4k:
    {
      enabled: true,
      original_language: reject,
      name: 4K Remux,
      release_family: remux-web,
      resolution: uhd,
      language_rule: primary,
    }
version_defaults:
  movie: { hd: hd-primary, uhd: remux-4k }
  series: { hd: hd-primary }
```

The `trash` loop (`src/scoring/updates.ts`) asks GitHub once a day for TRaSH's newest set, and `POST /trash/update` asks
now. A set is taken whole or not at all: it is refused if it does not load or if a Profile in use would lose its TRaSH
profile. The last set is kept in the database, and a restart uses it unless the binary bundles a newer one. Stored files
are re-scored under a new set before it is kept, and the same happens when a Profile or the Primary Language changes.

## Database

`<config>/kestrel.db`, through `bun:sqlite`. The schema is `src/db/migrations/0001_init.sql`, with its conventions at
the top; `PRAGMA user_version` counts the migrations run. A database that has data is copied to `backups/` before an
upgrade, and daily, keeping a week of copies. The Go server's database is refused and left alone: an existing install
starts fresh and adopts the files on disk.

Against the Go schema: one account and API key table instead of JSON in settings, every instant in Unix milliseconds,
foreign keys to plugin instances and Profiles, and no Slots. A Title has at most one HD and one UHD Version. Each Profile
belongs to one of the two, and `version_defaults` holds what a new Title gets (no row: off). A Profile's height range and
backing TRaSH profiles are worked out from its recipe, not stored.

## Library

`src/library/` keeps the Titles: lookup, add, the HD and UHD Versions, episodes and monitoring. `rules.ts` holds when
something counts as released, what state a Version is in and what a monitoring mode covers; nothing of that is stored.

A Series is monitored episode by episode, for HD and UHD alike, and its UHD Version can leave episodes out: it wants an
episode that is monitored and has `uhd` set. The `uhd` of an episode or a season turns that on and off, and the Series'
`uhd_new_episodes` is what a new episode takes. Adding a UHD Version turns everything on; Adoption decides from the files; a UHD Grab by hand turns on what it covers. Turning episodes on, monitored or in UHD, makes their seasons due a search.

`refresh.ts` is the `refresh` loop: once a day it sweeps the poster cache and refreshes every Title TMDB or TheTVDB
reports changed, and any not refreshed for 30 days. `POST /titles/{id}/refresh` queues one Title. A frozen Title is
left alone. The loop has no "Run now", since it works at most once a day. `upcoming.ts` answers `/upcoming` and `/recent`. `bulk.ts` is
`POST /titles/bulk`. `due.ts` keeps when each Version is next searched.

## Acquire

`src/acquire/` searches, grabs and follows downloads. `search.ts` asks the indexers, `rss.ts` reads their feeds, and
both send what `decide.ts` picks through `grab.ts`. `track.ts` reads the download client and heals what fails,
`sweep.ts` runs the scheduled searches, `offers.ts` keeps Original Offers and `facts.ts` what each search found. Its
loops are `downloads`, `search` and `rss`. `importing.ts` is the seam to Import: `dueImports` and `recordImport`.
`attention.ts` builds the rows for stalled Imports and stuck downloads. Releases a search saw are held in memory for six
hours, so a grab by id answers `release_expired` after that or after a restart. A manual search (`releases` in
`search.ts`) stops at a deadline with what came in, and what the indexers answered is read again for the same search made
within five minutes, scored and checked as the Title stands then. Search now
answers with a `search_id`, and the stream's `search_finished` frame says what that search came to. The Config File declares Pause Grabs as
`pause_grabs`.

## Import

`src/imports/` puts finished downloads into the Library and changes the files already there. `src/probe/` reads them with
`ffprobe`.

- `loop.ts` is the `import` loop: it takes the due Grabs from acquire, imports them (`import.ts`) under the fixed names
  (`naming.ts`) and hands each outcome back. An Import can always be run again: a run that died is finished by the next.
- `organise.ts` renames after a refresh, moves a Title to another Root folder and deletes files. These and Imports take
  turns per Title.
- `rescore.ts` scores stored files from the parse and probe kept at Import, and marks the ones a Profile no longer
  accepts as misfits.
- `cleanup.ts` is Clean up: `/cleanup/preview` lists the Unmanaged files in Title folders and `/cleanup/run` deletes them.
- `refresher.ts` tells the media servers which Title folders changed, and records each in the feed behind
  `/folder-changes`.

## Requests and Reports

`src/requests/` takes asks from outside (`requests.ts`): a Request only ever adds a Title, a Version or season
monitoring, and turns UHD on for episodes a UHD Version left out only when the Request names UHD. Where it stands is worked out
on every read. `watch-ahead.ts` is the `watch-ahead` loop, which counts the
plays of the Silo instance named at `/settings/silo` (the Config File's `silo`). The `plays` loop
(`src/history/plays.ts`) stores those plays, from every Silo instance, with the Member who played, and
what was marked or imported (refs starting `mark:`), which Watch-ahead does not count. `attention.ts` flags the
open Requests Silo stopped asking about.

`src/reports/` blocklists the Release behind a reported file and starts an Upgrade search. While a Report is open any
acceptable Release replaces its files, whatever the Score: the Import and the search read that from `report_units`.

## Free up space

`src/space/` suggests what to delete from the stored plays (`space.ts`): `GET /space` works it out on every read, and
`POST /space/delete` moves only what is still suggested to the trash, unmonitoring it first.

`trash.ts` is that trash: `.kestrel-trash/<entry>/` in the Root folder, and the tables `trash_entries` and `trash_files`
with all it takes to put files back. Files only move by rename. Each move is committed as a plan first and settled by
what is on the disk after, so the `space-trash` loop can finish one that a crash cut short; the top of the file has the
steps. The same loop deletes for good what has waited 7 days.

## Adoption

`src/adoption/` takes over files already on disk, which is how an existing install moves over. `POST /adoption/scan`
builds one stored plan and writes nothing else (`planner.ts`): each entry of a Root folder is matched by ID tag or name,
and each video in it becomes the file of the HD or UHD Version, by what the probe says. A new Version with an SD file
goes under the Any Profile. A file of a resolution with
no enabled Profile stays where it is, and an entry with no other file is skipped. An ID tag TMDB does not know leaves the
entry to be chosen by hand. Of two files for one Version the higher Score wins and the other stays where it is. A file that would
replace one the Version holds starts unticked, and only the files held at the scan are replaced. `POST /adoption/commit`
renames the ticked files under the fixed names and writes one Title at a time (`adoption.ts`); a row that fails gets its
renames undone. A new Version is not searched on add, and its first Upgrade search waits 30 days. What is monitored but
has no file is Wanted as usual, except in UHD for a Series with an episode on disk only in HD: its new UHD Version wants
just the episodes it has a UHD file for, and no new ones. One taken for the whole Series is decided again when Adoption adds
the HD Version (`keptInUhd`).

## Health, statistics and updates

`src/health/` keeps Needs attention: `health.ts` stores the rows (`raise`, `clear`, a key per condition), `checks.ts`
decides when a failure is worth one and runs the `health` loop, `routes.ts` answers `/attention` and `/system/status`.
It hears of the plugins through `instances.onCheck`, so whatever records a call with `instances.observe` needs nothing
more, and of TMDB and TheTVDB through their clients' `onCall`. A new kind of row gets its buttons in `routes.ts`.

`src/stats/` works the Stats screen's figures out of the database at each request and writes nothing. `src/updates/` asks
GitHub once a day for a newer release and security advisories; `check_github_updates` (`/settings/updates`, and the
Config File under the same name) switches that and the daily TRaSH check off.

## Metadata

`src/metadata/` talks to TMDB and TheTVDB and caches posters. `KESTREL_TMDB_API_URL`, `KESTREL_TMDB_IMAGE_URL` and
`KESTREL_TVDB_API_URL` point it at stand-ins. Its keys are set at `/settings/metadata`. The release build passes the project's keys (`--define KESTREL_EMBEDDED_TMDB_KEY` and
`..._TVDB_KEY`, see `keys.ts`).

## Music

`KESTREL_MUSICBRAINZ_URL` points it at a stand-in for MusicBrainz.

`src/music/` keeps the Albums, which are not Titles: `music.ts` adds and removes them, `musicbrainz.ts` asks MusicBrainz
(one request at a time, a second apart, and again when it is busy) and `covers.ts` caches covers. An Album is a release
group; its tracks are those of the edition `pickEdition` takes. `match.ts` looks for the Album in a Release's name and reads
the quality from it. `grab.ts` sends a Release to the download client, in the category of its
`music_category` setting, which must exist there. From then on it is a Grab like any other, with an `album_id` and no Title.
`auto.ts` is the search Kestrel makes by itself, in the `search` job between the missing Titles and the Upgrades. Its
times and counts are on the `albums` row. Without a music Root folder nothing outside is asked, and the download client is asked about the
category only while an Album is being downloaded.

`import.ts` files a finished download as `Artist/Album/01 - Title`, or `101 - Title` with several discs. It makes a new
folder or nothing. `tracks.ts` says which file is which track, by tags, names and lengths, and the files must be one
edition as a whole: the one Kestrel holds, else another from MusicBrainz, whose track list then replaces it. `folders.ts`
looks for the Album in the music folders, also in another spelling; if it is there, the Import waits for a person. All
tracks are placed in a hidden folder `.kestrel-album-<grab>.partial`, their rows are written to `album_files`, and then
the folder gets its name in one step, so a stop or a full disk leaves no half Album. Tags are never changed. Removing an
Album with its files deletes only files Kestrel filed and nobody changed since, and is refused while the disk is not there. Plex and Jellyfin are told of the folder;
Silo plays no music and is not.

`youtube.ts` gets an Album from YouTube Music when a person asks. The Import's own code says whether what is there is the
Album. It is a Grab with `protocol` `youtube` and no download client: `acquire/track.ts` and `acquire/importing.ts` ask
`youtube.ts` in SABnzbd's place, so it is never lost, blocklisted or held up by SABnzbd. The queue of the YouTube downloads
gets it track by track into a hidden folder `.kestrel-youtube-album-<job>` of the music folder; a restart goes on with the
tracks that are not there. yt-dlp copies the AAC sound, and ffmpeg writes MusicBrainz's tags.

## Plugins, indexers and downloads

`src/plugins/` holds the three contracts (`indexer.ts`, `download-client.ts`, `media-server.ts`), the built-in adapters,
and `instances.ts`, which stores what a household set up. A secret goes in and never comes back out of the API.
`src/indexers/` searches and Grabs within each indexer's budget, and `src/downloads/` hands jobs to the download client.
Acquire searches and grabs through them, and Import and the health checks call them on their own. The Config File declares instances as
`plugin_instances`, a list of `name`, `plugin_id`, `enabled`, `priority` and `config`, with each secret as `<field>_env`.

## Build

`bun run build` compiles with [`--aot --trim`](https://bun.com/docs/compiler/aot). Bun calls `--aot` experimental, so
know what comes with it:

- It only builds for the platform it runs on: an arm64 and an x64 image each need a builder of their own.
- Built-in objects are read-only, which some packages do not survive. CI runs the tests compiled to catch that early.
- A type error fails the build.
- On Alpine the executable needs `libstdc++` and `libgcc`, which the base image lacks. The `Dockerfile` adds them.

A build from source calls itself `dev`, which is never offered an update or warned about an advisory. A release names
itself, and an edge build its commit too:

```sh
bun run build --define KESTREL_VERSION='"1.2.3"' --define KESTREL_COMMIT='"abc1234"'
```

Measured on the first skeleton with Bun 1.5.0 on Linux x64:

| Build                  | Executable | Start to first ping | Idle memory |
| ---------------------- | ---------- | ------------------- | ----------- |
| `--compile`            | 161 MB     | 14 ms               | 25 MB       |
| `--compile --bytecode` | 163 MB     | 13 ms               | 25 MB       |
| `--aot`                | 72 MB      | 12 ms               | 26 MB       |
| `--aot --trim`         | 45 MB      | 11 ms               | 25 MB       |
