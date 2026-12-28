# Configuration

Kestrel has two kinds of settings:

- **Bootstrap settings** are environment variables. They say where Kestrel listens and keeps its files. [Environment variables](#environment-variables) lists them.
- **Everything else** lives in the database and is set in the UI, under Settings.

Most people only need the `compose.yaml` from [Getting started](getting-started.md) and the UI. [Settings in the app](#settings-in-the-app) says what you can change there.

If you want Kestrel set up the same way every time, a [Config File](#the-config-file) declares the account, Profiles, download client, indexers and more. Whatever it declares, the UI shows read-only.

## Settings in the app

Kestrel works with the answers you gave in the setup screen. To change something, open Settings; "Find a setting" at the top of its list finds one by name.

| I want to…                                          | Do this                                                                                                           |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Keep 1080p and 4K of some Titles                    | Add a 4K Slot, with the 4K Profile as its default ([Versions](concepts.md#slot)). Turn it on when you add a Title. |
| Keep the dub and the Original Language side by side | Add a Slot whose default is HD Original ([Versions](concepts.md#slot)).                                            |
| Keep a Remux next to a smaller file                 | Add a Remux Slot, with a Remux Profile as its default ([Versions](concepts.md#slot)).                              |
| Get one Title in its Original Language              | On its page, open a Version's **...** menu and choose **Switch Profile…**, such as HD Original.                   |
| Get an old Title that never had an HD Release       | **Switch Profile…** to Any.                                                                                       |
| Stop Kestrel replacing files that are good enough   | Set a Cutoff on the Profile ([Quality](concepts.md#profile)).                                                       |
| Keep files from getting too large                   | Set the size limits on the Profile ([Quality](concepts.md#profile)).                                                |
| Keep kids' Titles in their own folder               | Add a second root folder and choose it when you add a Title ([Folders](#folders-and-indexers)).                                |
| Use a paid indexer only as a fallback               | Give it a higher priority number ([Indexers](#folders-and-indexers)).                                                         |
| Stop downloads for a while                          | Switch off **Grab automatically** in Settings > Downloads > Automatic Grabs.                                      |
| Let friends ask for Titles                          | Switch on Plex sign-in ([Requests](#requesters-plex-sign-in)).                                                                   |

### Folders and indexers

- **Root folders** (Settings > Library): a list for Movies and one for Series. **Make Default** chooses the one new Titles start with, and **Move…** in a Title's **...** menu moves it. Keep every root folder on the same mount as your downloads, or Imports can't hardlink.
- **Indexers** (Settings > Downloads): indexers with the same priority are asked together, lowest number first, and the next priority is asked only for what the earlier ones left. Each can have [limits](troubleshooting.md#an-indexers-daily-limit).
- **Media servers** (Settings > Media servers): Jellyfin, Plex and Silo are asked to refresh after an Import. All are optional.
- **TRaSH** (Settings > Slots & Profiles): **Check TRaSH daily and update automatically** and **Update from TRaSH**.
- **Display** (Settings > General): season order, how Manual search sorts and how Upcoming starts, for the whole household.

### What you can't change

The naming scheme, Custom Formats and their Scores, the download client (SABnzbd), the kind of indexer (Newznab; no torrents), the Primary Languages on offer (English, German and French) and any Profile outside a recipe TRaSH backs.

## Environment variables

| Variable               | Default   | What it does                                                                       |
| ---------------------- | --------- | ---------------------------------------------------------------------------------- |
| `PUID` / `PGID`        | `1000`    | The user and group Kestrel runs as. [Notes](#puid-and-pgid).                       |
| `UMASK`                | `002`     | The permission mask for files Kestrel creates.                                     |
| `TZ`                   | `UTC`     | Your time zone, for log timestamps and what counts as "today".                     |
| `KESTREL_PORT`         | `7676`    | The port Kestrel listens on.                                                       |
| `KESTREL_BASE_URL`     | empty     | A path prefix such as `/kestrel`, for a reverse proxy. [Notes](#kestrel_base_url). |
| `KESTREL_LOG_LEVEL`    | `info`    | `debug`, `info`, `warn` or `error`. [Notes](#kestrel_log_level).                   |
| `KESTREL_CONFIG_DIR`   | `/config` | Holds the database, its backups and the poster cache.                              |
| `KESTREL_DATA_DIR`     | `/data`   | Prefills the root folders, and is the mount the disk-space checks watch.           |
| `KESTREL_TMDB_API_KEY` | empty     | Your own TMDB key. [Notes](#provider-keys).                                        |
| `KESTREL_TVDB_API_KEY` | empty     | Your own TheTVDB key. [Notes](#provider-keys).                                     |
| `KESTREL_API_KEY`      | empty     | A fixed API key for scripts. [Notes](#kestrel_api_key).                            |
| `KESTREL_CONFIG_FILE`  | empty     | The path of a [Config File](#the-config-file). Unset, everything is set in the UI. |

### PUID and PGID

The container starts as root, takes ownership of `/config` (never `/data`) and then drops to `PUID` and `PGID`. Give Kestrel and SABnzbd the same two numbers, so each can read what the other writes. If you start the container as a non-root user with compose's `user:`, Kestrel skips the ownership step. [Troubleshooting](troubleshooting.md#permission-denied-or-a-folder-is-not-writable) covers permission errors.

### KESTREL_BASE_URL

The prefix goes in front of every route, including `/ping` and the API. With `KESTREL_BASE_URL=/kestrel`, Kestrel answers at `http://host:7676/kestrel/`. The image's health check calls the unauthenticated `GET {base}/ping`.

### KESTREL_LOG_LEVEL

Logs go to stdout as text. Each level shows what the one above it shows, and more:

- `error`: what failed, such as a background job's pass or a failed Grab.
- `warn`: also what wants a look, such as a stalled Import or a Needs attention row. This is how quiet the log was before Kestrel logged its jobs and the events it adds to the Log.
- `info`: also every finished pass of a background job, with how long it took, and every event added to the Log, with its kind, trigger, reason and IDs.
- `debug`: also the download poll and Import passes that found nothing to do, and the routine events, such as searches and finished downloads. On top of those: each indexer query, with what was asked, the Releases returned and how long it took; one line per search of a Version, with the Releases weighed, the rejections per code and the Release picked with its Score; for a manual search, each Release with its Score and rejections; and each Grab a download poll moved, with its old and new state and why it failed.

### Provider keys

Kestrel looks up Titles at [TMDB](https://www.themoviedb.org/settings/api) (Movies) and TheTVDB (Series). Release builds carry the project's own keys, so you don't need to do anything. To use your own, set the variables above or enter them in Settings > Library > Provider keys. The order, highest first, is a key saved in the UI, then the variable, then the embedded key.

### KESTREL_API_KEY

By default you generate the API key in Settings > Account > API key. Set `KESTREL_API_KEY` if a script wires Kestrel up and needs a key it knows in advance.

- It must look like a generated key: `kst_` followed by at least 32 characters from `A-Z` and `2-7`. Anything else stops startup. This makes one:

  ```sh
  echo kst_$(LC_ALL=C tr -dc A-Z2-7 </dev/urandom | head -c 52)
  ```

- While it is set, it replaces the key from Settings > Account > API key, which is deleted, and you can't rotate the key in the UI.
- Remove the variable and there is no key until you generate one in the UI.

### Your files in /config

`/config` holds `kestrel.db` (the SQLite database), `backups/` and `cache/posters/`.

Kestrel copies the database into `backups/` in two cases, and keeps each kind apart:

- Before each schema migration of an existing database, as `backups/kestrel-<schema>-<timestamp>.db`. The newest five are kept.
- Once a day, as `backups/kestrel-daily-<timestamp>.db`, by the **Backup** job (Health > Background jobs). The newest seven are kept, so a bad day is recoverable for a week. Kestrel checks hourly and takes one when the newest is about a day old, so a Kestrel that was off for a while backs up soon after it starts. The number kept is fixed, not a setting.

Health > Storage shows the database's size and how long ago the last daily backup was taken ("84 MB · last backup 3 h ago"). Each copy is a full, consistent copy of the database made while Kestrel runs, about as large as `kestrel.db`, so seven of them need roughly eight times its size in `/config`. Your media is never in a backup.

Kestrel never downgrades. If the database is newer than the binary, Kestrel refuses to start and names the backup to restore.

### Updates

Once a day, unless you switch off Settings > General > Updates > "Check GitHub daily" (or `check_github_updates: false` in the Config File), Kestrel asks GitHub, without signing in, for the latest release and the published security advisories of `hyprsh/kestrel`. The same switch covers the daily check for a newer TRaSH commit, so with it off Kestrel makes no request to GitHub at all. A newer release shows in Health and in Settings > About. An advisory that covers the version you run raises a "Security fix available" warning in Needs attention.

## The Config File

A Config File is for a deployment that wants Kestrel set up the same way every time, such as a homelab you rebuild from Git. `KESTREL_CONFIG_FILE` names a YAML file that declares sections of the settings.

On every start, after the database opens and before Kestrel serves anything, Kestrel checks the whole file with the rules the API uses. Then it brings each declared section to the file's state, writing only what differs. A file that fails a check stops startup before anything is written. The error names the file, the field and, where it can, the line. It never contains a secret.

### An example

This file declares every section. Every section is optional: leave one out and it stays in the UI.

```yaml kestrel.yaml
# Every section is optional: leave one out and it stays in the UI.
account:
  username: admin
  password_env: KESTREL_ADMIN_PASSWORD # a secret is named by its environment variable, never written here

language_region:
  primary_language: de # en, de or fr
  release_date_country: DE

root_folders: # the first of each list is the default
  movies: [/data/media/movies, /data/media/movies-kids]
  series: [/data/media/tv]

profiles: # every Profile you have, each with enabled and original_language
  hd-primary: { enabled: true, original_language: accept }
  4k-primary: { enabled: true, original_language: accept }
  remux-4k:
    {
      enabled: true,
      original_language: reject,
      name: 4K Remux,
      release_family: remux-web,
      resolution: 4k,
      language_rule: primary,
    }

slots: # in order; at least one, at most four, one on for new Titles
  - id: standard
    label: Standard
    default_movies: hd-primary
    default_series: hd-primary
    on_for_new_titles: true
  - label: Remux

plugin_instances: # known by name
  - name: SABnzbd
    plugin_id: sabnzbd
    enabled: true # optional: leave it out and the UI switches the instance on and off
    config:
      url: http://sabnzbd:8080
      api_key_env: SABNZBD_API_KEY
      movie_category: movies
      tv_category: tv
  - name: Indexer
    plugin_id: newznab
    priority: 0 # lower is asked first and wins between Releases of equal Score
    config:
      url: https://indexer.example
      api_key_env: INDEXER_API_KEY
      api_requests_per_day: 100
  - name: Jellyfin
    plugin_id: jellyfin
    enabled: true
    config:
      url: http://jellyfin:8096
      api_key_env: JELLYFIN_API_KEY
  - name: Plex
    plugin_id: plex
    config:
      url: http://plex:32400
      token_env: PLEX_TOKEN
  - name: Silo
    plugin_id: silo
    config:
      url: http://silo:8090
      api_key_env: SILO_API_KEY

reverse_proxy: # all three fields, as in Settings > Security & Access > Reverse proxy
  enabled: false
  trusted_proxies: [172.16.0.0/12]
  header: Remote-User

silo: # Watch-ahead for Silo; see "Watch-ahead for Silo"
  watch_ahead: true # optional, off until set: the default for a Silo Series Request that names no seasons
  instance: Silo # the name of a silo plugin instance, whose playback history Watch-ahead reads; needed once watch_ahead is true

display: # optional; each key you name is read-only in Settings > General > Display
  season_order: newest_first # oldest_first (default) or newest_first; Specials come first oldest first, last newest first
  seasons_open: none # none (default) opens no season on a Series page; latest_and_wanted opens its newest season and every season with something Wanted; all its first season with something Wanted, else its first
  manual_search_sort: best_first # best_first (default), or <column>_asc / <column>_desc
  upcoming_display: agenda # agenda (default) or month; a browser's own last choice wins
  upcoming_filters:
    kind: all # all (default), movie or series
    wanted_only: false
    hide_imported: false

check_github_updates: true
```

Add it to the `kestrel` service in your `compose.yaml`, and keep the secrets in a `.env` file next to it:

```yaml
services:
  kestrel:
    environment:
      - KESTREL_CONFIG_FILE=/kestrel.yaml
      - KESTREL_ADMIN_PASSWORD=${KESTREL_ADMIN_PASSWORD}
      - SABNZBD_API_KEY=${SABNZBD_API_KEY}
      - INDEXER_API_KEY=${INDEXER_API_KEY}
      - JELLYFIN_API_KEY=${JELLYFIN_API_KEY}
      - PLEX_TOKEN=${PLEX_TOKEN}
      - SILO_API_KEY=${SILO_API_KEY}
    volumes:
      - ./kestrel.yaml:/kestrel.yaml:ro
```

Mount the file outside `/config`. The entrypoint takes ownership of `/config`, which fails on a read-only mount. The file must be readable by `PUID`.

With every section declared, setup is complete at startup and the first page is the login. Setup completes as soon as nothing is left to do, from the file or from the UI. That takes an account, the language, an enabled download client, an enabled indexer, the root folders and, for every Slot that is on for new Titles, a default Profile for Movies and one for Series.

### How it behaves

- **Every section is optional.** A section the file leaves out stays in the UI, exactly as without a file. A section key with nothing under it (`profiles:` alone) fails startup: leave the key out instead. An unknown key fails startup with its line.
- **Declared sections are read-only.** The UI shows them disabled. The API answers `409 conflict`, naming the file, to every write to a declared section, a declared instance or the declared account, including the password change and `POST /setup/account`. GET responses report `from_config_file`. `kestrel reset-password` refuses a declared account. To change a declared value, change the file and restart.
- **A section dropped from the file keeps its last value** and is the UI's to change again.
- **Secrets are never in the file.** A secret field is given only as `<field>_env`, naming the environment variable that holds it. A secret written inline, an unset or empty variable, or a value that isn't a variable name fails startup.
- **Not in the file:** TRaSH's daily update (`trash.auto_update`) and the TMDB and TheTVDB key overrides stay in the UI. Use `KESTREL_TMDB_API_KEY` and `KESTREL_TVDB_API_KEY` for your own keys, and `KESTREL_API_KEY` for the API key.

### Sections

#### account

Created when there is none. The username is set from the file, and the password from its variable on every start. A password that changes ends the admin's sessions and leaves the Requesters' alone.

| Field          | Value                                             |
| -------------- | ------------------------------------------------- |
| `username`     | The admin's username.                             |
| `password_env` | The name of the variable that holds the password. |

#### language_region

A new Primary Language re-scores the files, as it does in Settings.

| Field                  | Value                                |
| ---------------------- | ------------------------------------ |
| `primary_language`     | `en`, `de` or `fr`.                  |
| `release_date_country` | A two-letter uppercase country code. |

#### root_folders

| Field    | Value                                        |
| -------- | -------------------------------------------- |
| `movies` | A list of folders. The first is the default. |
| `series` | A list of folders. The first is the default. |

Every folder must exist and be writable.

#### profiles

List every Profile you have, under a key of your choosing: lower-case letters and digits, with single hyphens between. The section is the whole set, so a Profile it leaves out is disabled and kept, and the Profile endpoints and Settings > Slots & Profiles are read-only. Any of the six builtin keys (`hd-primary`, `hd-original`, `any-primary`, `any-original`, `4k-primary` and `4k-original`) may appear, in any combination, and keeps its builtin recipe when it gives none. Any other key is a recipe Profile and gives its `name`, `release_family`, `resolution` and `language_rule`. Every Profile gives `enabled` and `original_language`, and startup fails if one is missing.

| Field               | Value                                                                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`           | `true` or `false`.                                                                                                                                                                                                                                                              |
| `original_language` | What the Profile does with a Release that has the Title's Original Language but no Primary-Language audio: `reject`, `offer` it for approval in Needs attention, or `accept`. The older `original_fallback` still works in its place (`true` is `accept`, `false` is `reject`). |
| `name`              | The Profile's name, at most 40 characters and unique. Required for a key that is not a builtin one; a builtin key keeps its own name when it leaves this out.                                                                                                                   |
| `resolution`        | `hd` (720p to 1080p), `4k` (2160p) or `any` (SD to 1080p). Required for a key that is not a builtin one; a builtin key keeps its own when it leaves this out.                                                                                                                   |
| `release_family`    | The Profile's Release Family: `bluray-web`, `remux-web`, `web` or `sqp`. Required for a key that is not a builtin one; a builtin key keeps its own (the six start as `bluray-web`) when it leaves this out. Any is only `bluray-web`.                                           |
| `language_rule`     | `primary`, `original`, or one named language: `en`, `de` or `fr`. Required for a key that is not a builtin one; a builtin key keeps its own when it leaves this out. A named-language Profile takes `original_language` like a `primary` one, judged against its own language.  |
| `default_movies`    | Ignored: the defaults for new Titles belong to the Slots (see `slots`). Kestrel logs a warning at startup naming each Profile that still sets it.                                                                                                                               |
| `default_series`    | Ignored, like `default_movies`.                                                                                                                                                                                                                                                 |

The rules of Settings > Slots & Profiles hold across the set:

- A Profile the file leaves out is disabled and kept, never deleted, and Kestrel logs one line at startup naming each. If a Version uses it or a Slot names it as its default (the file's Slots, else the saved ones), startup fails naming the Profile instead. Move the Versions or the default first, or keep the Profile in the file.
- A file that declares `profiles` and `slots` must give every Slot that is on for new Titles a default for Movies and for Series, or startup fails naming the Slot and the kind. Setup then finishes with no further check of the Slots.

- An enabled Profile's recipe needs a TRaSH profile for at least one of Movies and Series in the language its rule names, under the Primary Language the file declares (else the saved one), and applies to the kinds that have one. Kestrel never falls back to another language, so German WEB is refused, and so is Any with anything but `bluray-web`. SQP and French Remux have Movies only: such a Profile cannot be a Slot's default for Series, and the file is refused if it is.
- An Original-Language Profile (`language_rule: original`) always rejects.
- A Profile that a Slot names as its default stays enabled: declare the new default in `slots` before switching the old one off.

#### slots

A list of the library's Slots, in order. Declared, it names every Slot at once, and the Slot endpoints answer `409` and report `from_config_file`. Each entry takes:

| Field               | Value                                                                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`             | Required. 1 to 24 letters, digits, spaces, `-` or `+`, without a leading or trailing space, unique ignoring case. It names the files.               |
| `id`                | Optional. The Slot's fixed id, such as `standard`. Left out, an entry is the Slot with the same label, or a new Slot whose id comes from the label. |
| `default_movies`    | Optional. The key of the Profile a new Movie gets in this Slot. Left out, none.                                                                     |
| `default_series`    | Optional. The same for a new Series.                                                                                                                |
| `on_for_new_titles` | Optional, default `false`. Whether a new Title gets a Version in this Slot.                                                                         |

The rules of the Slot endpoints hold ([Slot](concepts.md#slot) explains them): at most four Slots, at least one, at least one on for new Titles, and a default Profile that is enabled. Slots are applied before `profiles`, so one file can move a default to another Profile and switch the old one off.

- **Renaming.** An entry with an `id` whose `label` changed renames the Slot, as Edit in Settings does: its files are renamed at startup, and the old label stays recognised as an alias. An entry with no `id` that matches no label is a new Slot.
- **Dropping.** A Slot that is in the database but missing from the file is removed at startup if no Version uses it. If Versions do, startup fails with an error naming the Slot and how many Versions it holds, so Kestrel never deletes files because a line went missing. Empty the Slot first (Settings > Slots & Profiles > Slots > Delete), or keep it in the file.
- **Leaving it out.** The Slots are then the UI's, and Settings > Slots & Profiles > Slots works as usual.

#### plugin_instances

A plugin instance is one connection to a service: your download client, an indexer, a media server, Plex or Silo. Each entry takes:

| Field       | Value                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| `name`      | The instance's name. The file knows instances by name.                                                  |
| `plugin_id` | `sabnzbd`, `newznab`, `jellyfin`, `plex` or `silo`.                                                     |
| `enabled`   | Optional. A new instance starts enabled when the file leaves it out. [Details](#plugin-instance-rules). |
| `priority`  | Optional, default `0`. For an indexer, lower is asked first and wins between Releases of equal Score.   |
| `config`    | The plugin's fields. The plugin's defaults fill the ones you leave out.                                 |

Indexers with the same `priority` form a group and are asked together. An automatic search (the sweeps and Search Now) asks the groups in turn, lowest first, and asks the next group only for what the earlier ones left: Wanted episodes or Upgrades with nothing to grab, and Versions that found only an Original Offer. An indexer that fails, is paused or is out of budget finds nothing for its group: what it would have found is left for the next group. A manual search and RSS ask every enabled indexer at once. With every indexer at the same priority, every search asks them all.

The fields of `config` (give a secret as `<field>_env`):

| `plugin_id` | Fields                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `sabnzbd`   | `url`, `api_key` (secret), `movie_category` (default `movies`), `tv_category` (default `tv`)                                                  |
| `newznab`   | `url`, `api_key` (secret), `movie_categories` (default `2000`), `tv_categories` (default `5000`), `search_gap_seconds` (default `2`, `0` for none), `api_requests_per_day` and `grabs_per_day` (empty for no limit) |
| `jellyfin`  | `url`, `api_key` (secret)                                                                                                                     |
| `plex`      | `url`, `token` (secret)                                                                                                                       |
| `silo`      | `url`, `api_key` (secret, the admin API key)                                                                                                  |

After applying the file, Kestrel tests the connection of each enabled declared instance. An instance that can't connect at startup is only logged as a warning, and Kestrel starts anyway.

#### reverse_proxy

All three fields, checked as in Settings > Security & Access > Reverse proxy.

| Field             | Value                                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trusted_proxies` | Addresses or ranges Kestrel believes `X-Forwarded-For` and `X-Forwarded-Proto` from, so the login throttle counts each client behind the proxy on its own. |
| `enabled`         | Adds login from `header`. Needs at least one trusted proxy. Keep it `false` unless an SSO portal sets the header.                                          |
| `header`          | The header that carries the username, such as `Remote-User`.                                                                                               |

Kestrel no longer believes `X-Forwarded-Proto` from an address outside `trusted_proxies`. If you upgrade, and a proxy that ends TLS sits in front of Kestrel with `trusted_proxies` empty, the session cookie used to get its `Secure` flag from that header and now silently doesn't. List the proxy in `trusted_proxies` (here or in Settings > Security & Access > Reverse proxy), with `enabled: false` if you want no header login.

#### plex_sign_in

Lets people who share your Plex server make Requests. [Requesters](#requesters-plex-sign-in) explains the feature. Applied after the plugin instances and the root folders. Checked with the rules of `PUT /settings/plex-sign-in`, against the instances and root folders the file declares.

| Field               | Value                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`           | `true` or `false`.                                                                                                                           |
| `instance`          | Needed when `enabled` is `true`: the name of a `plex` plugin instance, declared in the same file or made in the UI.                          |
| `users`             | Optional. Plex usernames, unique ignoring case. Leave it out or empty for everyone with access.                                              |
| `user_root_folders` | Optional. A map from a Plex user to `movies` and `series`, each optional and one of that kind's root folders. Keys are unique ignoring case. |
| `watchlist`         | Optional, off until set. Requests from Plex Watchlists.                                                                                      |
| `watch_ahead`       | Optional, off until set. A Requester's Series Request starts with season 1.                                                                  |
| `labels`            | Optional, off until set. Labels and a collection for requested Titles in Plex.                                                               |
| `poster_badge`      | Optional, off until set. A "Requested" badge on posters in Plex.                                                                             |
| `poster_badge_days` | Optional whole number, at least 1. Default 30.                                                                                               |

#### silo

[Watch-ahead for Silo](#watch-ahead-for-silo) explains the feature. Applied after the plugin instances. Checked with the rules of `PUT /settings/silo`, against the instances the file declares.

| Field         | Value                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `watch_ahead` | Optional, off until set.                                                                                                |
| `instance`    | The name of a `silo` plugin instance, declared in the same file or made in the UI. Needed once `watch_ahead` is `true`. |

#### display

The household-wide view defaults. Name any of the keys: each one you name is read-only in Settings, and each you leave out stays the UI's. They are where a view starts. A sort picked in Manual search and the Upcoming filter changed in a session still win.

| Field                | Value                                                                                                                                                                                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `season_order`       | `oldest_first` or `newest_first`. Newest first reverses the seasons and the episodes in each. Specials come before Season 1 oldest first, and last newest first.                                                              |
| `seasons_open`       | `none` (default) opens no season on a Series page, Settings' "Open the newest season" switched off. `latest_and_wanted` opens its newest season and every season with something Wanted, the switch on. `all` opens its first season with something Wanted, else its first season. A link to a season or an episode wins. |
| `manual_search_sort` | `best_first`, or a column and a direction such as `size_desc`. The columns are `score`, `release`, `quality`, `languages`, `formats`, `size`, `age` and `indexer`. `score_desc` is `best_first`.                              |
| `upcoming_display`   | `agenda` (default) or `month`: the display Upcoming opens with. A browser that picked its own display keeps it.                                                                                                               |
| `upcoming_filters`   | `kind` (`all`, `movie` or `series`), `wanted_only` and `hide_imported`. Declared as a whole: a filter you leave out takes its default (`all`, `false`, `false`).                                                              |

#### check_github_updates

`true` or `false`. See [Updates](#updates).

### Plugin instance rules

These rules matter once you move between the UI and the file, or rename an instance.

- **Instances are known by name.** A name is declared once. A declared instance is created when missing and updated in place when it differs.
- **Renaming deletes.** Renaming an instance in the file, or changing its `plugin_id`, deletes it and creates a new one. Don't rename a download client while Grabs are in flight. A Grab belongs to the instance it was sent to, and the new one is a different instance.
- **Removing deletes.** An instance removed from the file is deleted on the next start. `plugin_instances: []` declares none, and deletes the instances the file declared before. Leaving `plugin_instances` out instead hands its instances back to the UI, and once the section returns they count as instances created in the UI.
- **The UI's own instances are never touched.** The exception is the first start that declares a name: an instance created in the UI with that exact name and the same plugin is taken over instead of duplicated. A name the UI uses for another plugin, or for two instances, fails startup.
- **What the UI can do with a declared instance:** test it, and switch it on and off when the file leaves its `enabled` out (Kestrel keeps that value across restarts). It can't change or remove it. Creating or renaming an instance in the UI to a declared name answers `409 conflict`. Instances created in the UI may still share names with each other.
- **An `enabled` the file sets is enforced.** Switching that instance off is a file change and a restart, and a toggle in the UI answers `409 conflict`.
- **One download client may be enabled.** A file that would exceed a plugin contract's cap on enabled instances fails startup. Kestrel counts the enabled instances created in the UI and the stored `enabled` of declared instances whose `enabled` the file leaves out.

## Requesters (Plex sign-in)

People who share your Plex server can ask for Movies and Series in Kestrel, without an app like Seerr in front of it. Switch it on in Settings > Security & Access > Plex sign-in (or declare `plex_sign_in` in the Config File) and pick the Plex instance whose server and owner token decide who may sign in.

The login page then offers "Sign In With Plex". Kestrel sends the browser to plex.tv, plex.tv sends it back to Kestrel's login page with `?plex=1`, and Kestrel finishes the sign-in there. Only the browser that started a sign-in can finish it.

- **Who may sign in:** the server's owner, members of the owner's Plex Home, and friends whose share includes this server, read with the owner's token from the Plex instance. A list of `users` narrows that to those Plex usernames (or names, for a Home user without one), ignoring case. The Requester's own Plex token is used once, to learn who they are, and never stored.
- **What a Requester can do:** search Titles, make a Request and see their own Requests, and nothing else. Every other route answers `403 forbidden`. A Request names no Slot, so it gets every Slot that is on for new Titles, each under its default Profile, and goes in the kind's first root folder, unless `user_root_folders` names another for that user. It shows up in Requests and in the Log like any other, with the source `plex`.
- **Switches:** Settings > Security & Access > Plex sign-in (or `plex_sign_in` in the Config File) also holds four switches for what Kestrel does with the Plex server. Each is off until set and works only while Plex sign-in is on.
  - `watchlist` makes Requests from the Watchlists of the owner and of friends who may request.
  - `watch_ahead` makes a Requester's Series Request start with season 1, and adds the next season once anyone has watched 2 episodes of the newest. It counts plays on the Plex server, and on Silo too (see below).
  - `labels` marks requested Titles in Plex with labels and a collection.
  - `poster_badge` stamps a "Requested" badge on their posters for `poster_badge_days` days (30 unless set).
- **Sessions:** a Requester's session lasts 30 days from the last use, like the admin's. At most once an hour it is checked again against the owner's list. It ends when the account lost access, left `users`, or Plex sign-in was switched off. A plex.tv outage does not end sessions. Changing the admin password ends the other admin sessions only. "Log Out Everywhere" ends every session.
- **Network:** Kestrel calls plex.tv (`https://plex.tv`) to create and read PINs, learn an account and read the owner's shared users. It identifies itself with a client identifier it generates once per instance. Kestrel needs outbound access to plex.tv, and the browser needs to reach `https://app.plex.tv`.
- **Behind a TLS proxy:** the redirect back to Kestrel is built from the request: `https` when the request is secure, the `Host` header and the base URL. List the proxy in `trusted_proxies` (Settings > Security & Access > Reverse proxy, or `reverse_proxy` in the Config File), so Kestrel believes its `X-Forwarded-Proto` and `X-Forwarded-For` and the session and PIN cookies get `Secure`. The proxy must pass the `Host` header on unchanged.

## Silo requests and Slots

Silo asks for a Title in a resolution tier, and Kestrel files each tier in a Slot. The Silo plugin's instance settings, under "Slots, Profiles and folder", hold:

| Key                              | What it does                                                                                                                                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1080p_slot`                     | The Slot Silo's `1080p` tier fills. `standard` by default.                                                                                                                                                 |
| `2160p_slot`                     | The Slot the `2160p` tier fills, and what Silo's `is_4k` means. Left out, the first Slot whose default Profile has the `4k` resolution, else the `1080p` tier's Slot.                                      |
| `1080p_profile`                  | The Profile a `1080p` request gets. Left out, the Slot's default Profile for the kind.                                                                                                                     |
| `2160p_profile`                  | The same for `2160p`.                                                                                                                                                                                      |
| `standard_profile`, `4k_profile` | Aliases, kept so older setups work. Each sets the Profile of whichever tier maps to the `standard` or `4k` Slot. When that tier's own Profile is also set, the tier's wins, and the plugin logs a warning. |

- **One Slot for both tiers** is fine: the Request gets that Slot once, and each tier still has its own status in Silo.
- **A Slot no tier maps to** can't be requested from Silo and is never reported to it.
- **A missing Slot** fails the plugin's validation on the field `1080p_slot` or `2160p_slot`.
- **The 2160p default** is worked out when a Request arrives, in Slot order, so adding a 4K Slot later just works. A fresh install with only a Standard Slot sends `2160p` to it. The "Default" entry of the `2160p_slot` dropdown names the Slot it resolves to. A `2160p_slot` you set is kept as it is, including on an upgraded install.
- **Kids and Mobile.** Silo's request routes and per-device caps are the recommended way to serve those audiences. Use a Slot only when you want a separate file.

## Watch-ahead for Silo

A Series requested in Silo can come one season at a time too. Switch Watch-ahead on in Settings > Media servers > Silo (or declare `silo` in the Config File), and pick the Silo instance whose playback history Kestrel reads, with that media server's admin API key.

A Silo Series Request that names no seasons then starts with season 1. Kestrel adds the next season once anyone, on any Silo account or profile, has watched 2 episodes of the newest one it holds. Plays on the Plex server (when `plex_sign_in` has `watch_ahead` on) and on Silo count together.

- **Per request:** `watch_ahead` is the default. The Silo plugin's Watch-ahead option (Kestrel default, On or Off, also per Silo request route) sends `watch_ahead` with the Request and overrides it. The same field in `POST /requests` works for any source. Left out, every source but Silo asks for the whole Series.
- **Seasons asked for in Silo:** a Silo user who requests the remaining seasons themselves gets them at once.

## Replacing a file someone reports in Silo

Someone who hits a broken file in Silo can report it there ("Report an issue"). The Silo plugin's Kestrel issue tracker hands each report about the file itself (video, audio, subtitles or the wrong version) to Kestrel as a Report. Metadata and other reports stay in Silo.

1. Install the Silo plugin and add its Kestrel connection, as in the plugin's setup steps.
2. In Silo's issue settings, add an issue tracker connection of type Kestrel with Kestrel's address and an API key (or reuse the request server's), and make it the active tracker.

For each Report Kestrel:

- **Finds the file** that was played: the movie's, the episode's or every episode file of the season, in the Version whose file was played. With several Versions it goes by the resolution Silo reports. A report about a whole series, a Title Kestrel doesn't have or a file it can't tell apart stays in Silo, with the reason.
- **Blocklists its Release** and searches for another one at once. The old file stays until the new one is imported, and while the Report is open any acceptable Release replaces it, whatever its Score or the Cutoff. If nothing is found, the regular searches keep looking.
- **Reports back to Silo**: the issue's admin timeline says what Kestrel did, and the issue is resolved once the new file is in. The Title page shows an open Report on its Version.

Resolving or dismissing the issue in Silo stops the search; nothing comes off the Blocklist. Reopening it means the new file is bad too: Kestrel blocklists that one and replaces it in turn.

## Telling Silo about changed Title folders through Autoscan

The Silo plugin (`kestrel-silo`) can tell Silo which Title folders Kestrel changed, so Silo scans a new Import without the Silo media-server instance. The plugin's Kestrel Title folders scan source polls Kestrel's folder changes and hands Silo Autoscan the folders as paths. Kestrel keeps 30 days of changes and the plugin keeps no state: Silo stores the marker it polled up to, so a change Kestrel has recorded is still there after a restart of Kestrel or Silo. Kestrel records a Title folder's change once it settles, about 10 seconds after the last change to it, the same moment it tells the media servers.

1. Install the Silo plugin and add its Kestrel connection (Kestrel's address and an API key from Settings), as in the plugin's setup steps.
2. In Silo, open Admin > Libraries > Autoscan, enable Autoscan and choose Add source > Kestrel Title folders.
3. Bind the Kestrel connection. The scan source needs one, and uses the same base URL and API key as the request router.
4. If Silo mounts the media at a different path than Kestrel, add a path rewrite on the source from Kestrel's Root folder to the library path in Silo. Without one, Silo skips a folder that matches none of its libraries.

- **When Silo sees an Import:** Silo's poll interval (Autoscan settings, 600 seconds by default) decides it. A per-source interval can only make a source poll less often. Silo scans a new or changed Title folder. For a deleted one, and the old folder of a rename, it scans the Root folder, so the missing items are marked missing; when the Root folder is a Silo library root, that is a scan of the whole library.
- **After a long gap:** if Silo polls with a marker older than 30 days, or one from another Kestrel, Kestrel cannot say what changed, and Silo scans every Root folder once.
- **The Silo media-server instance:** it keeps working. Once the scan source works in your Silo, the media-server instance is no longer needed for scans.
- **Older Kestrel:** the scan source reports "no folder-change feed" in Silo's Autoscan activity log. Update Kestrel to the release that matches the plugin.

## The API

The REST API, its API key and the `X-Api-Key` header are on the [API page](api.md).
