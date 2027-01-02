# Configuration

Kestrel has two kinds of settings:

- **Bootstrap settings** are environment variables. They say where Kestrel listens and keeps its files. [Environment variables](#environment-variables) lists them.
- **Everything else** lives in the database and is set in the UI, under Settings.

Most people only need the `compose.yaml` from [Getting started](getting-started.md) and the UI. [Settings in the app](#settings-in-the-app) says what you can change there.

If you want Kestrel set up the same way every time, a [Config File](#the-config-file) declares the account, Profiles, download client, indexers and more. Whatever it declares, the UI shows read-only.

## Settings in the app

Kestrel works with the answers you gave in the setup screen. To change something, open Settings; "Find a setting" at the top of its list finds one by name.

| I want to…                                        | Do this                                                                                                                     |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Keep 1080p and 4K of some Titles                  | On the Title's page, add the other [Version](concepts.md#version) from the **...** menu, or switch both on while adding it. |
| Get one Title in its Original Language            | On its page, open a Version's **...** menu and choose **Switch Profile…**, such as HD Original.                             |
| Get an old Title that never had an HD Release     | **Switch Profile…** to Any.                                                                                                 |
| Stop Kestrel replacing files that are good enough | Set a Cutoff on the Profile ([Quality](concepts.md#profile)).                                                               |
| Keep files from getting too large                 | Set the size limits on the Profile ([Quality](concepts.md#profile)).                                                        |
| Keep kids' Titles in their own folder             | Add a second root folder and choose it when you add a Title ([Folders](#folders-and-indexers)).                             |
| Use a paid indexer only as a fallback             | Give it a higher priority number ([Indexers](#folders-and-indexers)).                                                       |
| Stop downloads for a while                        | Switch off **Grab automatically** in Settings > Downloads > Automatic Grabs.                                                |
| Let people ask for Titles                         | Use Silo with Kestrel's plugin ([Silo requests](#silo-requests)).                                                           |

### Folders and indexers

- **Root folders** (Settings > Library): a list for Movies, one for Series and one for [Music](#music), which is off while its list is empty. **Make Default** chooses the one new Titles start with, and **Move…**, under **Files** in a Title's **...** menu, moves it. Keep every root folder on the same mount as your downloads, or Imports can't hardlink.
- **Indexers** (Settings > Downloads): indexers with the same priority are asked together, lowest number first, and the next priority is asked only for what the earlier ones left. Each can have [limits](troubleshooting.md#an-indexers-daily-limit).
- **Media servers** (Settings > Media servers): Jellyfin, Plex and Silo are asked to refresh after an Import. All are optional.
- **TRaSH** (Settings > Profiles): **Check TRaSH daily and update automatically** and **Update from TRaSH**.
- **Display** (Settings > General): season order, how Manual search sorts and how Upcoming starts, for the whole household.

### YouTube sign-in

Kestrel downloads from [YouTube](#youtube) without an account. If YouTube often refuses your server, you can give Kestrel the cookies of a YouTube account in Settings > Downloads > YouTube sign-in.

**YouTube may ban the account, for a time or for good.** Use a separate one, not your family's main account. To put it at less risk, Kestrel signs in only after YouTube refused without it, and then for an hour.

1. In your browser, add an extension that exports cookies as `cookies.txt`, and allow it in private windows. yt-dlp names [Get cookies.txt LOCALLY](https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp) for Chrome and cookies.txt for Firefox. An extension like this can read your logins, so take care which one you add.
2. Open a private window and sign in to YouTube with the separate account.
3. In the same tab, open `https://www.youtube.com/robots.txt`. Have no other YouTube tab open in this window.
4. Export the cookies of youtube.com with the extension.
5. Close the private window and do not use it again. Otherwise YouTube changes the cookies and Kestrel's stop working.
6. In Kestrel, choose the file or paste its text, and save. Then delete the file.

Kestrel keeps only YouTube's cookies from the file, and never shows them again. Like the API keys, they are in the database and its backups. Settings says whether YouTube accepts them, once it answered a request made with them. If YouTube stops accepting them, Kestrel deletes them and you export new ones. Videos for a channel's paying members are still left out.

### What you can't change

The naming scheme, Custom Formats and their Scores, the download client (SABnzbd), the kind of indexer (Newznab; no torrents), the Primary Languages on offer (English, German and French) and any Profile outside a recipe TRaSH backs.

## Environment variables

| Variable               | Default   | What it does                                                                       |
| ---------------------- | --------- | ---------------------------------------------------------------------------------- |
| `PUID` / `PGID`        | `1000`    | The user and group Kestrel runs as. [Notes](#puid-and-pgid).                       |
| `UMASK`                | `002`     | The permission mask for files Kestrel creates.                                     |
| `TZ`                   | `UTC`     | Your time zone. Release days and daily limits go by UTC.                           |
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

Logs are text. Errors and warnings go to stderr, the rest to stdout. Each level shows what the one above it shows, and more:

- `error`: what failed, such as a background job or a download.
- `warn`: also what wants a look, such as a stalled Import.
- `info`: also the events Kestrel adds to the Log, apart from routine ones such as searches.
- `debug`: also each indexer query, with what was asked, how many Releases came back and how long it took; for each search, how many Releases each reason rejected and which one Kestrel picked; and each Grab that moved on in the download client.

Any other value stops startup. No level shows API keys, passwords or an indexer's download links.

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

`/config` holds `kestrel.db` (the SQLite database), `backups/`, `cache/posters/` and `bin/yt-dlp` ([YouTube](#youtube)).

Kestrel copies the database into `backups/` in two cases, and keeps each kind apart:

- Before each schema migration of an existing database, as `backups/kestrel-<schema>-<timestamp>.db`. The newest five are kept.
- Once a day, as `backups/kestrel-daily-<timestamp>.db`, by the **Backup** job (Health > Background jobs). The newest seven are kept, so a bad day is recoverable for a week. Kestrel checks hourly and takes one when the newest is about a day old, so a Kestrel that was off for a while backs up soon after it starts. The number kept is fixed, not a setting.

Health shows the database's size and how long ago the last daily backup was taken ("84 MB · last backup 3 h ago"). Each copy is a full, consistent copy of the database made while Kestrel runs, about as large as `kestrel.db`, so seven of them need roughly eight times its size in `/config`. Your media is never in a backup.

Kestrel never downgrades. If the database is newer than the binary, Kestrel refuses to start and names the folder of backups to restore from.

### Updates

Once a day, unless you switch off Settings > General > Updates > "Check GitHub daily" (or `check_github_updates: false` in the Config File), Kestrel asks GitHub, without signing in, for the latest release and the published security advisories of `hyprsh/kestrel`. The same switch covers the daily check for a newer TRaSH commit, so with it off Kestrel makes no request to GitHub at all. A newer release shows in Health and in Settings > About. An advisory that covers the version you run raises a "Security fix available" warning in Needs attention.

## The Config File

A Config File is for a deployment that wants Kestrel set up the same way every time, such as a homelab you rebuild from Git. `KESTREL_CONFIG_FILE` names a YAML file that declares sections of the settings.

On every start, after the database opens and before Kestrel serves anything, Kestrel checks the whole file with the rules the API uses. Then it brings each declared section to the file's state, writing only what differs. A file that fails a check stops startup before anything is written. The error names the file and the field. It never contains a secret.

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
  hd-primary: { enabled: true, original_language: offer }
  4k-primary: { enabled: true, original_language: offer }
  remux-4k:
    {
      enabled: true,
      original_language: reject,
      name: 4K Remux,
      release_family: remux-web,
      resolution: uhd,
      language_rule: primary,
    }

version_defaults: # the Profile a new Title gets; one you leave out is off
  movie: { hd: hd-primary, uhd: remux-4k }
  series: { hd: hd-primary }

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
  watch_ahead: true # required in this section: the default for a Silo Series Request that names no seasons
  instance: Silo # the name of a silo plugin instance, whose playback history Watch-ahead reads; needed once watch_ahead is true

display: # optional; each key you name is read-only in Settings > General > Display
  season_order: newest_first # oldest_first (default) or newest_first; Specials come first oldest first, last newest first
  manual_search_sort: best_first # best_first (default), or <column>_asc / <column>_desc
  upcoming_display: agenda # agenda (default) or month; a browser's own last choice wins
  upcoming_filters:
    kind: all # all (default), movie or series
    wanted_only: false
    hide_imported: false

pause_grabs: false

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

With every section declared, setup is complete at startup and the first page is the login. Setup completes as soon as nothing is left to do, from the file or from the UI. That takes an account, the language, an enabled download client, an enabled indexer, the root folders and a Version default for Movies and one for Series.

### How it behaves

- **Every section is optional.** A section the file leaves out stays in the UI, exactly as without a file. A section key with nothing under it (`profiles:` alone) fails startup: leave the key out instead. An unknown key fails startup.
- **Declared sections are read-only.** The UI shows them disabled. The API answers `409 conflict` to every write to a declared section, a declared instance or the declared account, including the password change and `POST /setup/account`. GET responses report `from_config_file`. `kestrel reset-password` refuses a declared account. To change a declared value, change the file and restart.
- **A section dropped from the file keeps its last value** and is the UI's to change again.
- **Secrets are never in the file.** A secret field is given only as `<field>_env`, naming the environment variable that holds it. A secret written inline, an unset or empty variable, or a value that isn't a variable name fails startup.
- **Not in the file:** TRaSH's daily update (`trash.auto_update`), the TMDB and TheTVDB key overrides and the YouTube cookies, which YouTube changes as they are used, stay in the UI. Use `KESTREL_TMDB_API_KEY` and `KESTREL_TVDB_API_KEY` for your own keys, and `KESTREL_API_KEY` for the API key.

### Sections

#### account

Created when there is none. The username is set from the file, and the password from its variable on every start. A password that changes ends every session.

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

| Field    | Value                                                  |
| -------- | ------------------------------------------------------ |
| `movies` | A list of folders. The first is the default.           |
| `series` | A list of folders. The first is the default.           |
| `music`  | Optional. A list of folders. Turns [Music](#music) on. |

Every folder must exist and be writable.

#### profiles

List every Profile you have, by key: lower-case letters and digits, with single hyphens between. The section is the whole set, so a Profile it leaves out is disabled and kept, and Settings > Profiles can't change any. The six built-in keys are `hd-primary`, `hd-original`, `any-primary`, `any-original`, `4k-primary` and `4k-original`: they take only `enabled` and `original_language`. Any other key is a Profile of your own and also gives `name`, `release_family`, `resolution` and `language_rule`. Every Profile gives `enabled` and `original_language`.

| Field               | Value                                                                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`           | `true` or `false`.                                                                                                                                                            |
| `original_language` | What the Profile does with a Release that has the Title's Original Language but no Primary-Language audio: `reject`, `offer` it for approval in Needs attention, or `accept`. |
| `name`              | At most 40 characters and unique.                                                                                                                                             |
| `resolution`        | `hd` (720p to 1080p) or `uhd` (2160p).                                                                                                                                        |
| `any`               | Optional. `true` makes an `hd` Profile take SD too, as Any does. Only with `bluray-web`.                                                                                      |
| `release_family`    | `bluray-web`, `remux-web`, `web` or `sqp`.                                                                                                                                    |
| `language_rule`     | `primary`, `original`, or one named language: `en`, `de` or `fr`. An `original` Profile has `original_language: reject`.                                                      |

- An enabled Profile's recipe needs a TRaSH profile for Movies or for Series in the language its rule names, and applies to the kinds that have one. Kestrel never falls back to another language, so German WEB is refused.
- The resolution of a Profile that a Version uses can't change, and a new recipe must still cover the kinds that use it.

#### version_defaults

The Profile a new Movie (`movie`) and a new Series (`series`) get for their HD Version (`hd`) and their 4K Version (`uhd`). The section declares all four: one you leave out is off. Each Profile named must be enabled, of that resolution, and cover that kind.

A default that no longer fits, because the file disables its Profile or a new Primary Language leaves it without a TRaSH profile, is turned off and logged.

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

| `plugin_id` | Fields                                                                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sabnzbd`   | `url`, `api_key` (secret), `movie_category` (default `movies`), `tv_category` (default `tv`), `music_category` (default `music`, used only for [Music](#music))                                                     |
| `newznab`   | `url`, `api_key` (secret), `movie_categories` (default `2000`), `tv_categories` (default `5000`), `search_gap_seconds` (default `2`, `0` for none), `api_requests_per_day` and `grabs_per_day` (empty for no limit) |
| `jellyfin`  | `url`, `api_key` (secret)                                                                                                                                                                                           |
| `plex`      | `url`, `token` (secret)                                                                                                                                                                                             |
| `silo`      | `url`, `api_key` (secret, the admin API key)                                                                                                                                                                        |

After applying the file, Kestrel tests the connection of each enabled declared instance. An instance that can't connect at startup is only logged as a warning, and Kestrel starts anyway.

#### reverse_proxy

All three fields, checked as in Settings > Security & Access > Reverse proxy.

| Field             | Value                                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trusted_proxies` | Addresses or ranges Kestrel believes `X-Forwarded-For` and `X-Forwarded-Proto` from, so the login throttle counts each client behind the proxy on its own. |
| `enabled`         | Adds login from `header`. Needs at least one trusted proxy. Keep it `false` unless an SSO portal sets the header.                                          |
| `header`          | The header that carries the username, such as `Remote-User`.                                                                                               |

List a proxy that ends TLS in `trusted_proxies` (here or in Settings > Security & Access > Reverse proxy), with `enabled: false` if you want no header login: Kestrel believes `X-Forwarded-Proto` from no other address, and without it the session cookie gets no `Secure` flag.

#### silo

[Watch-ahead for Silo](#watch-ahead-for-silo) explains the feature. Applied after the plugin instances. Checked with the rules of `PATCH /settings/silo`, against the instances the file declares.

| Field         | Value                                                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `watch_ahead` | Required: `true` or `false`.                                                                                            |
| `instance`    | The name of a `silo` plugin instance, declared in the same file or made in the UI. Needed once `watch_ahead` is `true`. |

#### display

The household-wide view defaults. Name any of the keys: each one you name is read-only in Settings, and each you leave out stays the UI's. They are where a view starts. A sort picked in Manual search and the Upcoming filter changed in a session still win.

| Field                | Value                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `season_order`       | `oldest_first` or `newest_first`. Newest first reverses the seasons and the episodes in each. Specials come before Season 1 oldest first, and last newest first.                                 |
| `seasons_open`       | Ignored: a Series page shows one season at a time. Still accepted, so an older Config File keeps working.                                                                                        |
| `manual_search_sort` | `best_first`, or a column and a direction such as `size_desc`. The columns are `score`, `release`, `quality`, `languages`, `formats`, `size`, `age` and `indexer`. `score_desc` is `best_first`. |
| `upcoming_display`   | `agenda` (default) or `month`: the display Upcoming opens with. A browser that picked its own display keeps it.                                                                                  |
| `upcoming_filters`   | `kind` (`all`, `movie` or `series`), `wanted_only` and `hide_imported`. Declared as a whole: a filter you leave out takes its default (`all`, `false`, `false`).                                 |

#### pause_grabs

`true` stops automatic Grabs, as **Grab automatically** switched off does in Settings > Downloads.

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

## Silo requests

Kestrel's Silo plugin (`kestrel-silo`) sends approved Silo Requests to Kestrel and reports progress back. Silo's `1080p` tier asks for the HD Version and its `2160p` tier, which is what `is_4k` means, for the 4K one.

The plugin's Kestrel connection takes Kestrel's address and an API key. Each of these can also be set per request route in Silo:

| Key             | What it does                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `1080p_profile` | The Profile of the HD Version. Left out, the Version default.                                                                         |
| `2160p_profile` | The Profile of the 4K Version. Left out, the Version default, and while new Titles have no 4K default, a `2160p` request asks for HD. |
| `root_folder`   | Where a Title Kestrel doesn't have yet is filed. Left out, the first root folder of its kind.                                         |
| `watch_ahead`   | Kestrel default, On or Off ([Watch-ahead](#watch-ahead-for-silo)).                                                                    |

**Kids and Mobile.** Silo's request routes and per-device caps are the recommended way to serve those audiences.

## Watch history from Silo

Kestrel reads the playback history of every Silo media-server instance that is on (and of the one Watch-ahead names), every 15 minutes, with its admin API key: all of it the first time, then what is new. It also reads what the profiles of the API key's own account marked as watched or imported; Silo does not give that for other accounts. And it reads what is on every profile's watchlist, for [Free up space](#free-up-space) alone, without keeping whose it is. A mark counts as watched when Silo last changed it. It keeps each play of a movie or an episode for good, finished or not, with the Silo profile that played it. [Watch-ahead](#watch-ahead-for-silo) counts what was played, not marks or imports, and [Free up space](#free-up-space) goes by them.

## Free up space

**More > Free up space** lists Movies and seasons with what deleting each frees. What takes the most room and has gone unwatched the longest comes first, never watched or not. It only suggests: tick what should go, then confirm. The files of both Versions and their subtitles go to the trash, and the Movie or season is no longer monitored, so Kestrel does not download it again until you or a new Request turn it back on.

**The seasons of a Series** are one entry, which says how many are listed, what they take together and when one was last played. Its box ticks all of them, and it opens to the single seasons. **Keep** is for the whole Series.

**Filter and sort** to get through a long list. The choices combine, are kept in the address, and the count, the total size and **Tick all shown** are of what is left. A Series shows only its seasons that match, and its box ticks only those. What a filter hides is never deleted, even if you ticked it before. In the suggested order and by size, the listed seasons of a Series count together. By last play it goes by the latest of any of them, and by the other dates it stands where the first of them would.

- **Movies or Series**, a name, and whether it was never, partly or all watched. An unused Version on its own counts as partly watched once any play of it is known.
- **Size**: at least 10, 25, 50 or 100 GB.
- **On the server** for over 6 months, or 1, 2 or 5 years. It counts from when Kestrel imported the download. A file that was already there when you ran Adopt counts from the date of the file itself. Of several files the newest counts. A whole Movie or season that was played before that date counts from its first play.
- **Last played** that long ago. Never played counts as the longest ago, here and when sorting.
- **Released** that long ago: a Movie's first release anywhere in cinemas, at home or on TV, a season's first air date. If only a Movie's year is known, or its first known release came later than the year after, the end of that year counts. An unknown date matches none of these and is sorted last.
- **What goes**: the whole Movie or season, or only its HD or its 4K Version.
- **All but season 1**: only seasons after season 1, and only where every episode of season 1 is on the disk and stays. See below.

**All but season 1** keeps the start of every Series and gives back the room of the rest. Pick it under **Seasons** in the filter, tick what should go and delete. Kestrel looks again at season 1 before it deletes.

- **The seasons come back** one at a time, as with [Watch-ahead](#watch-ahead-for-silo): once anyone has watched 2 episodes of the newest season before it, after the deletion, Kestrel gets the next one. Marks and imports do not count. What comes back is what was on the disk or monitored, in the same Versions, also where Kestrel did not monitor the season before. A season that Kestrel downloads again is monitored from then on, as any other.
- While a season is still in the trash, it is put back from there. Later Kestrel downloads it again, and **Usenet may no longer have an old season**: **Check Usenet** tells what is listed.
- **Watch-ahead has to be on** in Settings > Media servers > Silo when you delete. While it is off the screen says that the seasons will not come back. Switching it on later does not change that for what is already deleted; switching it off later only pauses it, also for a Series requested with Watch-ahead.
- It ends for a season once you undo its deletion, or you or a Request monitor any of it, and for the whole Series when you choose what to monitor of it anew or remove it. Seasons deleted without this choice stay gone, as described above.

**Check Usenet** on a row asks your indexers, only when you press it, whether that Movie or season could be had again, for each Version whose files would go. It says how many Releases they list, how old the newest is and how large the largest. It grabs nothing and ticks nothing.

- It counts the Releases of that Title in that Version, also those your Profile turns down for their quality, language, Score or size, because you can still grab these by hand. It leaves out what is for the other Version, on your Blocklist or likely something else.
- For a season only Releases of the whole season count. If there are only single episodes, or packs of several seasons that may not hold it, it says so.
- **Nothing found** means that every indexer answered. If one failed, is paused or took too long, the row names it instead.
- A listed Release is no promise: its articles may be gone from Usenet, which Kestrel does not check.

**One unused Version** can go by itself. When a Movie or a season is not listed as a whole, and you have it in HD and in 4K but only play one of them, the other is listed: "4K goes, HD stays". That takes all of this:

- The Version that stays was played in the last 365 days, and its files are on the disk. For a season it has every episode the other one has.
- The Version that goes was not played in the last 365 days and has been here at least that long, and the history reaches back that far.
- Every play of it in the last 365 days says which Version it was. Kestrel goes by the resolution Silo gives: 2160p or more is 4K, 1080p or less is HD, and without one, or with one it does not know, both stay. Marks and imports never name a Version, so they do not count here.
- Silo would call both by the same name as Kestrel. It calls a file wider than 2560 or higher than 1440 pixels 2160p; Kestrel's line lies elsewhere, so a file between the two keeps both.
- Nobody has reported a file of the Title and waits for another.

Only that Version's files and its own subtitles go to the trash. The Title stays monitored and the Version that stays is upgraded as before. Kestrel no longer fetches the one that went: not from RSS, not as an Upgrade, not for new episodes of that season. Undo brings its files back and makes it wanted again. So does a new Request for that Version, grabbing a Release for it yourself (for the episodes in it), removing the Version and adding it again, or turning it on by hand: **Monitor** on the Movie's Version, **Get in 4K** for a season or its episodes, or for HD tick them and choose **Monitor**. Monitoring many Titles at once does not, so that it cannot fetch every dropped Version again.

**The trash** keeps them for 7 days, then Kestrel deletes them for good. Until then they still take up their space. The screen lists what is in it, how large it is and when it goes:

- **Undo** puts the files back where they were, with what Kestrel knew about them and the monitoring as it was. It never overwrites: if something else is there by now, or the Title, its Version or its disk is gone, it says so and the files stay in the trash. If the Title has moved, its files go to its new folder. If TheTVDB has renumbered the season meanwhile, each file goes to its own episode. A file whose episode is gone while another has its number is put back on the disk but not into the Library, and Kestrel names it.
- **Delete Now**, on one entry or on all, frees the space at once. This is permanent.

The files wait in a hidden folder, `.kestrel-trash`, in their own Root folder. They are only ever moved within their disk, never copied, so a file that is on another disk than its Root folder is not deleted, and the screen says so. While a disk is not mounted, what is in its trash stays listed, does not expire and cannot be deleted. Kestrel cannot tell a missing disk from an emptied trash, so do not delete folders in `.kestrel-trash` by hand. Removing a Title does not empty its trash: the files stay until their day, but Undo needs the Title. If you restore an older copy of Kestrel's database, look in `.kestrel-trash` for files it no longer lists; Kestrel leaves those alone.

Only this screen uses the trash. Deleting files anywhere else is permanent.

Never listed:

- What you **Keep** with the button on its row (undo it under **Kept**, at the foot of the screen).
- A Title requested in the last 365 days or being downloaded.
- A Title on the Silo watchlist of any profile on any account. A season counts as its series.
- What was watched or downloaded in the last 30 days, and a partly watched season for a year after its last play. One unused Version goes by the rules above instead.
- Every season of a series with an episode watched in the last 30 days, but for an unused Version of it.
- A season with episodes still to air, and Specials.
- YouTube channels. They are not Titles, and a video deleted here might not be on YouTube any more.

How long something has been here comes from its download, or for an adopted file from the file's own date on disk. A row saying "no play found" means Kestrel saw none in the history it reads, not that nobody ever watched it.

**Only Silo's history counts**: what was played there, and what the profiles of the API key's own account marked as watched or imported. Silo does not give the marks and imports of other accounts. What is watched on Plex or Jellyfin does not, and the screen says so while one is switched on.

**Silo's watchlists** need Silo 0.24 or newer and an admin API key without scopes; with less, nothing is suggested. Silo leaves out a few things: what a profile put on its watchlist before Silo had it, until that profile next opens its watchlist or a home page that shows it; what the profile may no longer see; and, unless that is turned off in Silo, a movie it has finished, which Silo takes off the watchlist. A movie Silo has no TMDB id for, or a series with neither a TMDB nor a TheTVDB id, cannot be matched either.

The list is empty until Kestrel has read Silo's history and watchlists within the last day and the history holds at least one play, and Kestrel reads it again before it deletes. If Silo cannot say which movie or show some plays were, the screen says how many: what they watched may look never watched. A file also hardlinked from elsewhere frees nothing.

## Watch-ahead for Silo

A Series requested in Silo can come one season at a time too. Switch Watch-ahead on in Settings > Media servers > Silo (or declare `silo` in the Config File), and pick your Silo instance, whose [watch history](#watch-history-from-silo) it goes by.

A Silo Series Request that names no seasons then starts with season 1. Kestrel adds the next season once anyone, on any Silo account or profile, has watched 2 episodes of the newest one it holds.

- **Per request:** `watch_ahead` is the default. The Silo plugin's Watch-ahead option (Kestrel default, On or Off, also per Silo request route) sends `watch_ahead` with the Request and overrides it. The same field in `POST /requests` works for a script too. Left out, a script's Request asks for the whole Series.
- **Seasons deleted to free up space:** with "All but season 1" under [Free up space](#free-up-space) they come back the same way, whether or not the Series was requested.
- **Seasons asked for in Silo:** a Silo user who requests the remaining seasons themselves gets them at once.

## Replacing a file someone reports in Silo

Someone who hits a broken file in Silo can report it there ("Report an issue"). The Silo plugin's Kestrel issue tracker hands each report about the file itself (video, audio, subtitles or the wrong version) to Kestrel as a Report. Metadata and other reports stay in Silo.

1. Install the Silo plugin and add its Kestrel connection, as in the plugin's setup steps.
2. In Silo's issue settings, add an issue tracker connection of type Kestrel with Kestrel's address and an API key (or reuse the request server's), and make it the active tracker.

For each Report Kestrel:

- **Finds the file** that was played: the movie's, the episode's or every episode file of the season, in the Version whose file was played. With both Versions it goes by the resolution Silo reports. A report about a whole series, a Title Kestrel doesn't have or a file it can't tell apart stays in Silo, with the reason.
- **Blocklists its Release** and searches for another one at once. The old file stays until the new one is imported, and while the Report is open any acceptable Release replaces it, whatever its Score or the Cutoff. If nothing is found, the regular searches keep looking.
- **Reports back to Silo**: the issue's admin timeline says what Kestrel did, and the issue is resolved once the new file is in. The Title page shows an open Report on its Version.

Resolving or dismissing the issue in Silo stops the search; nothing comes off the Blocklist. Reopening it means the new file is bad too: Kestrel blocklists that one and replaces it in turn.

## Telling Silo about changed Title folders through Autoscan

The Silo plugin (`kestrel-silo`) can tell Silo which Title folders Kestrel changed, so Silo scans a new Import without the Silo media-server instance. The plugin's Kestrel Title folders scan source polls Kestrel's folder changes and hands Silo Autoscan the folders as paths. Kestrel keeps 30 days of changes and the plugin keeps no state: Silo stores the marker it polled up to, so a change Kestrel has recorded is still there after a restart of Kestrel or Silo. Kestrel records a Title folder's change once it settles, about 10 seconds after it changes, the same moment it tells the media servers.

1. Install the Silo plugin and add its Kestrel connection (Kestrel's address and an API key from Settings), as in the plugin's setup steps.
2. In Silo, open Admin > Libraries > Autoscan, enable Autoscan and choose Add source > Kestrel Title folders.
3. Bind the Kestrel connection. The scan source needs one, and uses the same base URL and API key as the request router.
4. If Silo mounts the media at a different path than Kestrel, add a path rewrite on the source from Kestrel's Root folder to the library path in Silo. Without one, Silo skips a folder that matches none of its libraries.

- **When Silo sees an Import:** Silo's poll interval (Autoscan settings, 600 seconds by default) decides it. A per-source interval can only make a source poll less often. Silo scans a new or changed Title folder. For a deleted one, and the old folder of a rename, it scans the Root folder, so the missing items are marked missing; when the Root folder is a Silo library root, that is a scan of the whole library.
- **After a long gap:** if Silo polls with a marker older than 30 days, or one from another Kestrel, Kestrel cannot say what changed, and Silo scans every Root folder once.
- **The Silo media-server instance:** it keeps working. Once the scan source works in your Silo, the media-server instance is no longer needed for scans.
- **Older Kestrel:** the scan source reports "no folder-change feed" in Silo's Autoscan activity log. Update Kestrel to the release that matches the plugin.

## YouTube

Kestrel downloads a YouTube video, playlist or channel when you ask. Paste the link into the command menu (<kbd>⌘</kbd> <kbd>K</kbd>, <kbd>Ctrl</kbd> <kbd>K</kbd> on Windows and Linux, or the **Search** tab on a phone) and choose **Download from YouTube**. Its page has the show the videos go into and, with more than one series Root folder, where that is filed; **Download** starts it. <kbd>⌘</kbd> <kbd>↵</kbd> on the link downloads with the defaults at once. **Activity** shows how the download goes. A channel brings its newest 50 videos. Videos only for a channel's paying members are left out. New videos come by themselves only from what you [follow](#following-a-channel-or-playlist).

A channel is filed like a series, so put its folder where your media server looks for series:

```
<series Root folder>/<Channel> (YouTube)/tvshow.nfo
<series Root folder>/<Channel> (YouTube)/Season 01/    videos asked for without a playlist
<series Root folder>/<Channel> (YouTube)/Season 02/    the first playlist, named in season.nfo
    <Channel> (YouTube) - S02E01 - <Title> [<video id>].mp4, with .nfo and -thumb.jpg
```

Episodes are numbered in playlist order, a channel's oldest first, and a number is never given out twice. A video is kept once, where it was first asked for. Videos are 1080p H.264 in MP4 where YouTube has it.

Kestrel waits 10 to 20 seconds between two videos, so that YouTube is less likely to refuse your server. If YouTube does refuse, all YouTube downloads wait and then go on by themselves: after 5 minutes, then 15, then an hour. Activity shows the time of the next try. Only if YouTube still refuses after that do they fail. Then paste the link again a few hours later: videos that are there already are not downloaded again.

**In Activity.** YouTube downloads stand among the others: **In progress** says how many videos are done ("4 of 13 videos"), and **History** has the finished and failed ones, which open to the full reason. **Stop** ends one that waits or runs, and **Clear** takes an ended one off the list; videos that arrived stay. **Open Channel** goes to its channel or show, whose page also lists what is on its way there. **Home** lists those that wait or run under **Downloading**. Type `kind:youtube` in the filter, or pick **YouTube** under **Kind**, to see only these. Downloads from before Kestrel kept where they went and when they ended have no **Open** and show the time you asked for them.

Delete a video or a whole channel from the channel's page. Deleting a channel removes its folder with everything in it; Kestrel refuses while the folder holds videos it did not file.

**Folders you already have.** Under the YouTube filter, **Match folders to channels** lists the folders in your series Root folders that are neither a Series' nor a channel's. A folder named like a Movie or Series, with a year such as `(2014)` or an ID such as `{tvdb-1234}`, is left out: [Adopt](moving-from-radarr-and-sonarr.md#point-kestrel-at-your-library) it instead. Pick a suggested channel or paste its link. A file whose name or `.info.json` holds a video's id, or whose name is or ends with a video's title, takes that video's name and its playlist's season; the others go to "Videos" under their own names. A channel that already has a folder takes the files into it. Files are renamed and moved, never deleted, and an existing NFO keeps what it says apart from the season and episode numbers, the show's name and the form of its dates. A `.jpg` named like a video becomes its thumbnail. What matched videos lack (description, date, thumbnail) is then fetched from YouTube. A channel with only Shorts or streams cannot be downloaded or matched by its link.

**Shows of your own.** **Show**, on a pasted link's page and in the matcher, is filled in with the channel. Pick another show or type a new name, and the videos go there, from whichever channel they are. A playlist remembers its show for the next time. A video already in the Library stays in the show it is in. A show you named has no channel picture, so its poster is a video's thumbnail until you put your own `poster.jpg` in its folder.

**Renaming a show.** On a show's page, **Rename** in the menu gives it another name (not while a YouTube download is running): its folder, files and NFOs follow, and it stays its channel's, so later downloads land there. A media server takes it for a new show, without what was watched.

**Age rating.** YouTube marks videos "made for kids". A show whose videos all carry the mark is rated TV-Y by itself, and loses that again when a video without it joins. A rating taken away is written as `NR`, since Silo keeps the old one when the NFO only stops naming it. On the show's page you can pick another rating or none, and that choice stays. The rating goes into `tvshow.nfo`; A rating written there by hand stays, until you pick one on the page. The mark gives no age, and Kestrel reads it off YouTube's watch page, which does not document it: if it cannot tell, the show stays unrated. Silo's kids profiles hide unrated shows and only see the Kids libraries, so a kids' show also has to be in the Kids Root folder. For a show already in Silo, refresh its metadata there after its rating changed, also when it lost one.

**"(YouTube)".** The folder, the file names and the show's title carry it, so Silo does not take a channel for a TV series of the same name; Kestrel shows the plain name. Channels filed without it are renamed.

**What Silo shows.** Kestrel writes NFO files and pictures beside the videos, and the media server reads those. Each video has its title, description, date and thumbnail. The show has the channel's name and description, its picture as `poster` and its banner as `fanart`; a `poster` of your own is kept. These are filled in shortly after a download or match, and for channels already there. One that keeps failing is left as it is after three tries.

**yt-dlp.** The image carries [yt-dlp](https://github.com/yt-dlp/yt-dlp). YouTube changes often, so once a day Kestrel updates its own copy in `/config/bin` with `yt-dlp -U`, which takes the newest release from GitHub. If that fails, it tries again an hour later. If an update does not start, the image's copy is used.

Downloading from YouTube is against its terms of service, even for your own viewing, and following does it without you asking each time.

From a script, `POST /api/v2/youtube/downloads` with `{"url": "…"}` and your API key queues a link, and `POST /api/v2/youtube/follows` follows one.

### Following a channel or playlist

**Follow** brings the new videos of a channel or playlist by themselves. Paste its link and choose **Follow** under **Download**, or press **Follow** on a show's page: beside the channel, or on a season that came from a playlist. Choose **Only new videos**, or also what is there now: a channel's newest 50 videos, or the whole playlist.

- Kestrel looks at each list twice a day, and downloads a new video some hours after it first saw it, because YouTube has 1080p only some time after the upload. So a new video can take most of a day.
- New in a playlist is every video added to it, also an old one. From a channel come its videos, not its Shorts or streams, and at most 50 per look.
- A new video that is in both a followed channel and a followed playlist goes to the playlist's season, if Kestrel finds it in both before it downloads it. Once in the Library, a video stays where it is.
- A video you deleted in Kestrel does not come back by itself. One whose download you stopped comes only if it turns up later as new in another list you follow. You can still paste the link of both.
- A show that is rated TV-Y [by itself](#youtube) takes only new videos made for kids. The page says how many were skipped. The videos you choose to bring along when you follow all come, like any download you ask for.
- A video that fails is tried three times, about 12 hours apart.
- If YouTube refuses, what you follow waits by itself: 5 minutes, 15, an hour, then 12, 24 and 48 hours. Downloads you ask for go first and do not wait for it.
- New videos also wait while the disk has less free space than Health warns about.

**Following** on a show's page lists what it follows, when Kestrel last looked, and why nothing new comes if something is wrong. **Unfollow** keeps the videos. Deleting the show ends what it follows too. No video is ever deleted by itself, so a followed channel takes more and more space.

## Music

Kestrel can keep albums in the Library beside Movies and Series. Music is off, and nothing of it shows, until you turn it on:

1. In SABnzbd, add a category for albums under Config > Categories. Kestrel expects `music`; if yours has another name, set it as the **Music category** of your download client in Settings > Downloads.
2. In Kestrel, open Settings > Library, edit the Root folders and add a folder under **Music**.

If your [Config File](#the-config-file) declares `root_folders` or the download client, set these there instead and restart Kestrel: `music: [/data/media/music]` under `root_folders`, and `music_category` in the download client's `config` if its name is not `music`. The folder must exist and be writable.

To add an album, type the artist and the name into the command menu (<kbd>⌘</kbd> <kbd>K</kbd>, <kbd>Ctrl</kbd> <kbd>K</kbd> on Windows and Linux, or the **Search** tab on a phone). Albums come from [MusicBrainz](https://musicbrainz.org), which can take a few seconds to answer, and are listed last, under **Add an Album**. Open one and choose **Add Album**, or press <kbd>⌘</kbd> <kbd>↵</kbd> on it. **Library** > **Music** shows your albums, and an album's page its tracks. You can also paste a link to an album from Spotify, Apple Music, Deezer, YouTube Music or MusicBrainz. Kestrel asks MusicBrainz which album it belongs to. MusicBrainz does not know every link: then Kestrel lists albums with a name like it where it can, or you type the artist and the name. Links to a song, an artist or a playlist, and short links such as `spotify.link`, do not work. Covers come from the [Cover Art Archive](https://coverartarchive.org); an album it has none for shows a disc.

**Kestrel searches by itself** for an album that is **Monitored**, which each album is until you switch it off on its page. It searches right after you add one, and then [as often as for a Movie](concepts.md#how-often-kestrel-searches): an album from the year you add it often, an older one a day later and then every 30 days. At most 5 albums are searched every 5 minutes, so many at once take a while. It takes only a Release that is clearly the whole album: FLAC in 16 bits, else FLAC in 24 bits, else MP3 at 320 kbit/s or V0. The album's page says when it searches next.

If a Release Kestrel picked fails to download, or its files are not the album, it goes on the Blocklist, its files are deleted and the next one is tried. After 3 in a row Kestrel stops and the Home screen asks you: **Keep Searching**, or pick a Release yourself. An album that is filed, whose folder is there already or whose download waits for you is not searched for. If you delete an album's folder, Kestrel searches for it again, unless you switch **Monitored** off. If a download fails because the disk is full, no Release is blamed and Kestrel tries again a day later. While **Grab automatically** is off, nothing is searched for and the album stays due.

**Picking one yourself.** On the album's page, **Search Releases** asks your indexers, and **Grab** downloads the Release you pick. If that one does not fit, it waits for you and nothing is deleted by itself. The best is on top: FLAC in 16 bits, FLAC in 24 bits, MP3 at 320 kbit/s or V0, then those whose name does not say. A Release that may be another album, such as a live recording, is marked. If you cancel or discard a download, Kestrel searches again a day later at the earliest and does not take the same Release again. When the download is done, its files go to

```text
<music Root folder>/<Artist>/<Album>/01 - <Title>.flac
<music Root folder>/<Artist>/<Album>/101 - <Title>.flac    with several discs
```

Kestrel reads the tags of a download from usenet and never changes them. It files all tracks or none, and always into a new folder: what is there already is never changed or replaced.

**From YouTube.** For an album usenet does not have, choose **Get from YouTube…** on its page. Kestrel looks on YouTube Music, which can take up to a minute, and shows the tracks with their lengths. It can download an album only if every track is there with its title and about the same length; of others it shows what is different. Nothing is downloaded until you confirm, and never by itself. Know before you do:

- The sound is lossy: AAC at about 130 kbit/s. It is not FLAC.
- Once the album is filed, Kestrel does not look for a better copy by itself. To replace it, delete its folder first.
- The tracks come one by one with a short pause, so an album takes some minutes. If YouTube refuses your server, the download is queued and goes on by itself. After several refusals it fails.
- SABnzbd has no part in it. **Cancel** stops it and deletes what came so far, and nothing goes on the Blocklist.
- The files get the titles, artist, album and year from MusicBrainz as their tags. They are filed like any other album: all tracks or none, and into a new folder.

While such a download runs, the album is not searched for on usenet. If it fails, Kestrel searches again a day later at the earliest. A [YouTube account](#youtube-sign-in) is used as for videos.

**When an album cannot be filed**, its download waits. The Home screen lists it under Needs attention, **Activity** shows it under In progress, **Library** > **Music** marks the album, and the album's page says why and what to do:

| It says                      | What to do                                                                                                                  |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| ... is there already         | To keep the folder you have, **Discard** the download. To use the download, move that folder away and choose **Retry Now**. |
| not the tracks of this album | The download is another album or another edition. Grab another Release in its place, or **Discard** it.                     |
| download folder not found    | Kestrel does not see SABnzbd's folder. Both need it [at the same path](getting-started.md).                                 |
| root folder unavailable      | The disk with the music folder is not there. Kestrel goes on by itself once it is back.                                     |

**Search Releases** is there while a download waits too, unless the album's folder is there already. **Grab Instead** downloads the Release you pick and discards the one that waits, with its files. If the new one cannot be fetched from the indexer, the waiting one stays.

**In Activity.** Album downloads stand among the others, and **Open** goes to the album's page. One that waits says why and what to do. Type `kind:music` in the filter, or pick **Music** under **Kind**, to see only these.

**Removing one.** **Remove Album** takes it out of the Library and stops a download of it. **Also delete files** deletes the files Kestrel filed, except those changed since.

To turn Music off again, remove its folder in Settings. The albums are kept and show again when you turn it back on.

## The API

The REST API, its API key and the `X-Api-Key` header are on the [API page](api.md).
