# qBittorrent WebUI API

Research for [#534](https://github.com/hyprsh/kestrel/issues/534), part of the torrent map [#523](https://github.com/hyprsh/kestrel/issues/523). Question: what a stateless `download_client.v1` adapter for qBittorrent needs from the WebUI API v2. That covers auth, adding a torrent, listing it, share limits, removal, `Status`, and the oldest version worth supporting.

Researched 2026-12-02. Sources, pinned where they are code:

- **qBittorrent WebUI API wiki**, revision `d11aff8`: [WebUI API (qBittorrent 5.0)][wiki] (cited as **WIKI**) and [API Key Authentication (≥ v5.2.0)][wiki-key] (cited as **KEY**). The wiki lags behind the source: it still lists `pausedUP` and the `paused` parameter. Where the two disagree, the source wins.
- **qBittorrent source**, tag `release-5.3.1` (`f3cfbcc`, 2026-11-24, the current stable). That includes [WebAPI_Changelog.md][changelog] (cited as **CL**), which covers API 2.11.6 onwards. Older releases are cited by tag where it matters.
- **libtorrent** `RC_2_0` `12048d6`: [info_hash.hpp][lt-ih].
- **Radarr**, develop `33b361f`, and **Sonarr**, develop `03f822c`. Their qBittorrent clients are nearly line-for-line identical. Sonarr differs only where noted.

Glossary terms are capitalised (Grab, Import, Blocklist, Stalled Grab, Version). "Job" means one torrent in qBittorrent.

## Versions at a glance

The WebAPI version (`app/webapiVersion`) is what clients gate features on. Mapping, read from `API_VERSION` in `src/webui/webapplication.h` at each tag:

| qBittorrent | WebAPI | What changed for Kestrel |
|---|---|---|
| 4.1.0 (2018) | 2.0.0 | API v2 (`/api/v2/…`). Older releases speak API v1 and are out of scope. |
| 4.3.9 | 2.8.2 | `ratioLimit`/`seedingTimeLimit` accepted on `torrents/add` (since 2.8.1, **WIKI** add table) |
| 4.4.0 | 2.8.4 | BitTorrent v2 (libtorrent 2.0): `infohash_v1`/`infohash_v2` in `torrents/info`, `download_path`, `forcedMetaDL` |
| 4.6.0 (2023-10) | 2.9.2 | `inactiveSeedingTimeLimit`; Sonarr gates on it ([QBittorrentProxyV2.cs][s-proxy] L243) |
| 4.6.7 (2024-09) | 2.9.3 | the last 4.x release |
| 5.0.0 (2024-09) | 2.11.2 | **`paused*` states renamed `stopped*`**, add parameter `paused` → `stopped` (2.11.0), `root_path` |
| 5.1.0 (2025-04) | 2.11.4 | — |
| 5.2.0 (2026-05) | 2.15.1 | **API key** (Bearer), Basic auth, `torrents/add` returns `added_torrent_ids`, 409 on failure, login 401/204, cookie renamed `QBT_SID_<port>`, per-torrent `shareLimitAction` (2.12.0) |
| 5.3.0 (2026-10) | 2.16.2 | **15-session cap** (`web_ui_sessions_count_limit`), `app/getFreeSpaceAtPath` (2.15.2), `shareLimitsMode` required on `setShareLimits` (2.15.3) |

---

## 1. Auth

### 1.1 The four ways in

Every endpoint except `auth/login` needs a session. A request without one gets **403** ([webapplication.cpp][qb-webapp] L328, public API list L181). `app/version` is not public either. Radarr uses that 403 as a cheap "this is API v2" probe ([QBittorrentProxyV2.cs][r-proxy] `IsApiSupported`, L27).

1. **Cookie login** (every version). `POST /api/v2/auth/login` with `username` and `password` form fields. The response is a session cookie: `SID` up to 5.1, and `QBT_SID_<webui-port>` from 5.2 ([webapplication.cpp@5.1.0][qb-webapp-51] L73; [5.3.1][qb-webapp] L77, L506). **WIKI** says to reuse whatever name `Set-Cookie` returns, which a Go `cookiejar` does. Failure answers:
   - up to 5.1: **200 with the body `Fails.`**, and `Ok.` on success. Radarr checks the body ([QBittorrentProxyV2.cs][r-proxy] `AuthenticateClient`, L429).
   - 5.2 and later: **401** on failure, **204** on success (**CL** 2.14.0, **WIKI** Login).
   - any version: **403** once the IP is banned. The ban comes after 5 failures and lasts 3600 s by default ([preferences.cpp][qb-prefs] L934, L947; [webapplication.cpp][qb-webapp] `validateCredentials`, L1079).
2. **API key** (5.2.0+, WebAPI 2.14.1, **KEY**). Send `Authorization: Bearer qbt_…`. It is stateless by design: "authenticate … without the use of cookies". There is one key, and rotating it invalidates the old one. A Bearer request skips the CSRF check, and auth endpoints refuse it with 403 ([webapplication.cpp][qb-webapp] `processRequest`, L682–745). The server keeps one session keyed by the API key itself, so repeated calls do not create new sessions (`apiKeySessionInitialize`, L818). A wrong or deleted key gets 403. Radarr and Sonarr already support it: an `ApiKey` setting that sends the Bearer header and must not be combined with username and password ([QBittorrentProxyV2.cs][r-proxy] L350; [QBittorrentSettings.cs][r-settings] L16–21).
3. **HTTP Basic** (5.2.0+, WebAPI 2.15.0, **CL**). `Authorization: Basic …` on any request. qBittorrent validates it and **starts a new cookie session** (`cookieSessionInitialize`, L776–816). Radarr sends Basic alongside its cookie login (L354).
4. **Auth bypass.** "Bypass authentication for clients on localhost" is **off by default** (`WebUI/LocalHostAuth` defaults to `true`, i.e. auth is required, [preferences.cpp][qb-prefs] L789). The subnet whitelist is off by default too (L802). When either applies, `isAuthNeeded()` is false (L858) and a cookie-less request is let in by **starting a new session** (L806).

### 1.2 CSRF and Host header checks

- **CSRF** (on by default, [preferences.cpp][qb-prefs] L999): a request counts as cross-site only when it carries `Sec-Fetch-Site`, `Origin` or `Referer` and that header does not match `Host`. A request with none of them passes: "Web API clients don't send any of these headers" ([webapplication.cpp][qb-webapp] `isCrossSiteRequest`, L969–1032). Go's `http.Client` sends none of them. **Kestrel must not set `Referer` or `Origin`**, or must set them to exactly the URL's host and port as **WIKI** advises. Bearer requests skip the check entirely.
- **Host header validation** (on by default, L1025): the `Host` port must equal qBittorrent's listening port, and the host must be its local address or match `WebUI/ServerDomains`, which defaults to `*` ([webapplication.cpp][qb-webapp] `validateHostHeader`, L1035; [preferences.cpp][qb-prefs] L842). This matters behind Docker port remapping (`-p 8081:8080` makes `Host: x:8081`). It also matters behind a reverse proxy that rewrites the port.
- Both failures answer **401 `Unauthorized`**, the same code as a bad login on 5.2+ ([webapplication.cpp][qb-webapp] L701–705). The adapter cannot tell them apart from the response. Its auth error message should mention the port and Host check, as the SABnzbd adapter's message does for SAB's hostname whitelist.

### 1.3 The session problem a stateless adapter runs into

Every path except the API key creates a server-side session per request unless the client sends the cookie back:

- Sessions expire after **3600 s** idle (`WebUI/SessionTimeout`, [preferences.cpp][qb-prefs] L960).
- **From 5.3, at most 15 sessions** exist (`WebUI/SessionsCountLimit`, L973). Starting a 16th **deletes the least recently used one** ([webapplication.cpp][qb-webapp] `sessionStartImpl`, L893–905). A cookie-less poller making a few calls a minute would therefore **log the user's own browser out** of the WebUI. Before 5.3, sessions simply pile up: about 180 live sessions for 3 calls a minute.
- A login costs a PBKDF2 check with 100,000 iterations ([password.cpp][qb-pw] L52).
- Wrong credentials polled once a minute get Kestrel's IP **banned for an hour after five tries**.

Radarr keeps a cookie cache per `url:username:password` and logs in again once on a 403 ([QBittorrentProxyV2.cs][r-proxy] `ProcessRequest`, `AuthenticateClient`).

### 1.4 How this fits ADR 0008

ADR 0008 says "a plugin keeps no state: every call gets a `Connection{id, config}`". Three options:

| Option | Requests per call | Notes |
|---|---|---|
| **A. API key** (5.2+) | 1 | Truly stateless. No cookies, no session churn, no CSRF. |
| **B. Login, call, logout** for every call | 3 | Truly stateless. Logout (`auth/logout`) ends the session, so nothing piles up. Costs a PBKDF2 check per call. In bypass mode (no credentials) the adapter still has to log out after each call, or the 5.3 cap evicts browser sessions. |
| **C. Cookie cache inside the adapter**, keyed by the Connection's URL and credentials, with one re-login on 403 | 1, plus 1 after expiry | What Radarr does. It holds state, but only state that can be rebuilt from the Connection: losing it costs one login, never correctness. That puts it in the same class as the keep-alive pool the SABnzbd adapter's `*http.Client` already holds. An out-of-process plugin keeps its own cache the same way, so liftability is unaffected. |

**Recommendation:**
- Offer **API key first** (option A). Fall back to username and password for qBittorrent < 5.2 or a user without a key, using **option C**.
- Add one sentence to ADR 0008 so a cache rebuildable from the Connection is explicitly allowed. That is a decision for the contract owner. Option B is the fallback if that sentence is unwelcome.
- Either way, on a 401 or ban 403 the adapter returns `CodeAuth`, and the host must **not** keep retrying the login every poll, or it gets Kestrel's IP banned.
- Fields: `url` (with any URL base), `api_key` (secret, optional), `username` and `password` (optional), `movie_category`, `tv_category`.

---

## 2. Add

### 2.1 The call

`POST /api/v2/torrents/add`, multipart ([torrentscontroller.cpp][qb-tc] `addAction`, L1139; **WIKI** Add new torrent):

- **`.torrent` bytes:** a file part named `torrents`, with any filename. An invalid file gives **415** (L1331, `BadData` → 415 in [webapplication.cpp][qb-webapp] L449).
- **magnet:** the form field `urls`, newline-separated.
- **`category`:** a category that doesn't exist yet is **created on the fly** ([sessionimpl.cpp][qb-session] `initLoadTorrentParams`, L2829 ff.).
- **`tags`**, comma-separated. Optional; a `kestrel` tag would mark ownership in the qBittorrent UI.
- **`stopped`** (5.0+) or **`paused`** (4.x). Unknown form fields are ignored, so sending `stopped=false&paused=false` works on every version without a version check. Radarr checks the API version instead ([QBittorrentProxyV2.cs][r-proxy] L252: `stopped` from 2.11.0).
- **`savepath`**, `downloadPath`, `useDownloadPath` and `autoTMM`. Leave `savepath` unset and let the category decide (§5.2).
- **`ratioLimit`**, `seedingTimeLimit` and `inactiveSeedingTimeLimit` (minutes, `-2` = use the default, `-1` = no limit). From 5.2 also `shareLimitAction` and `shareLimitsMode` (L1157–1161). See §4.
- Also accepted, but not needed: `rename`, `upLimit`, `dlLimit`, `sequentialDownload`, `firstLastPiecePrio`, `contentLayout`, `addToTopOfQueue`, `forced`, `stopCondition`, `seedMode`.

Response:

- **Up to 5.1:** always **200**, with the body `Ok.` if at least one torrent was added and `Fails.` otherwise ([torrentscontroller.cpp@5.1.0][qb-tc-51] L902–905). **No id comes back.**
- **5.2 and later:** 200 with `{"success_count", "failure_count", "pending_count", "added_torrent_ids": [...]}`, or 202 when an HTTP URL is still being fetched. When nothing was added it answers **409** (L1335–1353, **CL** 2.14.0).
- **A duplicate counts as a failure.** Adding a torrent qBittorrent already has fails: `Fails.` before 5.2, 409 from 5.2 ([addtorrentmanager.cpp][qb-atm] `processTorrent`, L220). Depending on the "merge trackers" setting, qBittorrent merges the new trackers into the existing torrent. Radarr turns the 409 into a rejected-release error ([QBittorrent.cs][r-qbt] L72 ff.). For Kestrel this means the same Release is already in qBittorrent. The adapter can treat a 409 or `Fails.` for an infohash that `torrents/info` already lists as success and return that id. That is the idempotent answer.

The add is **asynchronous inside qBittorrent**: libtorrent's `async_add_torrent` ([sessionimpl.cpp][qb-session] L3141, L3330). Radarr polls `torrents/properties` up to 10 × 100 ms before it touches a fresh torrent (`WaitForTorrent`, [QBittorrent.cs][r-qbt] L205). Kestrel's host treats a job missing from two polls in a row as lost (`internal/acquire/heal.go`). A one-minute poll interval covers that gap.

### 2.2 The stable id: compute the infohash up front

Kestrel does not need qBittorrent to return an id. **The infohash is known before the add** for both payloads:

- **`.torrent`:** SHA-1 of the bencoded `info` dictionary (v1), or SHA-256 for v2. Radarr parses it with MonoTorrent ([TorrentFileInfoReader.cs][r-tfi] L25; [TorrentClientBase.cs][r-tcb] L200).
- **magnet:** `xt=urn:btih:<40 hex or 32 base32>` (v1), or `xt=urn:btmh:1220<64 hex>` (v2) ([TorrentClientBase.cs][r-tcb] L224, `MagnetLink.Parse(...).InfoHashes.V1OrV2`).

That is the only id available on qBittorrent < 5.2 anyway. On 5.2+ `added_torrent_ids` gives the same value, but computing it keeps one code path.

**The trap is hybrid (v1 + v2) torrents.** qBittorrent's `hash` field, the torrent id that every per-torrent endpoint takes, is libtorrent's `get_best()`: "the v2 (truncated) info-hash, if there is one, otherwise … the v1 info-hash" ([info_hash.hpp][lt-ih] L121–126; [infohash.cpp][qb-ih] `toTorrentID`, L83). So:

- For a v1-only torrent, `hash` is the v1 hash.
- For a hybrid or v2-only torrent, `hash` is **the first 20 bytes of the v2 SHA-256**, not the v1 hash.
- A hybrid added through a v1-only magnet starts with its v1 id. **The id changes to the truncated v2 once metadata arrives** (`handleTorrentInfoHashChanged`, [sessionimpl.cpp][qb-session] L5703–5715).
- `torrents/delete` and the `hashes=` filter of `torrents/info` look up the **current id only** ([torrentscontroller.cpp][qb-tc] `applyToTorrents`, L176–194). Only the duplicate check also tries the v1 alias (`findTorrent`, [sessionimpl.cpp][qb-session] L2604).

Radarr hashes `V1OrV2`, which gives the v1 hash for a hybrid. That does not match what qBittorrent reports, and Radarr's own warning admits it "could potentially lose track of the download" ([TorrentClientBase.cs][r-tcb] L209, L241).

For Kestrel the stakes are higher. A ClientID that vanishes from `List` becomes a **lost Grab, which is failed and Blocklisted** (`internal/acquire/heal.go`). **Recommendation:**

- **ClientID = lowercase `infohash_v1` when non-empty, otherwise `hash`.** That is the v1 hash for v1 and hybrid torrents, stable across the metadata switch, and the truncated v2 for v2-only torrents, which is qBittorrent's own id. `infohash_v1` exists from 4.4.0.
- `Add` returns the same value, computed from the payload.
- `Remove` (and any per-torrent call) first maps ClientID → `hash` through one `torrents/info` read, because qBittorrent does not accept the v1 alias there.

---

## 3. List

### 3.1 The call and the fields

`GET /api/v2/torrents/info?category=<cat>` ([torrentscontroller.cpp][qb-tc] `infoAction`, L665; **WIKI** Get torrent list). Other parameters:

- `filter` (`all`, `downloading`, `seeding`, `completed`, `stopped`, `active`, `inactive`, `running`, `stalled`, `stalled_uploading`, `stalled_downloading`, `errored`)
- `tag`, `hashes` (`|`-separated, current ids only), `sort`, `reverse`, `limit`, `offset`
- `includeFiles` (5.2+, 2.11.8)

There is no history: a torrent is listed until it is removed. The fields Kestrel needs, per [serialize_torrent.cpp][qb-ser] and **WIKI**:

| Field | Kestrel use |
|---|---|
| `hash`, `infohash_v1`, `infohash_v2` | ClientID (§2.2) |
| `name`, `category`, `tags` | `Item.Name`, `Item.Category` |
| `state` | `Phase`, `Seeding`, `Failure` (§3.2) |
| `size` (selected files), `total_size`, `amount_left`, `progress` | `BytesTotal` = `size`, `BytesLeft` = `amount_left` |
| `dlspeed`, `upspeed` | `BytesPerSecond` = `dlspeed` |
| `eta` (seconds) | `ETA`. **`8640000` (100 days, `MAX_ETA` in [types.h][qb-types] L33) means unknown**, so map it to 0, as Radarr does ([QBittorrent.cs][r-qbt] L650). |
| `content_path`, `root_path` (5.0+), `save_path`, `download_path` | `OutputPath` (§3.3) |
| `ratio`, `seeding_time` (s), `last_activity`, `completion_on`, `added_on` | seed goal and stall detection (§4, §6) |
| `ratio_limit`, `seeding_time_limit`, `inactive_seeding_time_limit` | per-torrent setting (`-2` = default, `-1` = none) |
| `max_ratio`, `max_seeding_time`, `max_inactive_seeding_time` | the **effective** limit after torrent → category → global ([torrentimpl.cpp][qb-ti] `effectiveShareLimits`, L1082) |
| `share_limit_action`, `share_limits_mode` | 5.2+, 5.3+ |
| `num_seeds`, `num_complete`, `availability`, `seen_complete`, `tracker` | swarm health for stall detection (§6) |
| `force_start`, `auto_tmm`, `isPrivate` | forced torrents ignore share limits (§4); private torrents matter for seeding |

`torrents/info` carries **no error text**. For `error` the only reason is in qBittorrent's log ("File error alert. Torrent: … Reason: …", [sessionimpl.cpp][qb-session] around L6401). Tracker messages ("unregistered torrent" and the like) come per torrent from `torrents/trackers?hash=` (`status` 4 = not working, `msg` free text, **WIKI**). In 5.2+, `sync/maindata` adds `has_tracker_error` (**CL** 2.11.7).

### 3.2 Every `state`, and the mapping to Kestrel

How the state is derived ([torrentimpl.cpp][qb-ti] `updateState`, L1289–1347), in order:

1. `checkingResumeData`
2. `moving`
3. `missingFiles`
4. `error`: libtorrent error code **or upload-only mode**, which is what libtorrent falls back to on disk-full and write errors (`hasError`, L1359)
5. no metadata yet: `stoppedDL`, `queuedDL`, or `metaDL`/`forcedMetaDL`
6. `checkingUP`/`checkingDL`
7. finished: `stoppedUP`, `queuedUP`, `forcedUP`, `uploading` (upload rate > 0), else `stalledUP`
8. not finished: `stoppedDL`, `queuedDL`, `forcedDL`, `downloading` (download rate > 0), else `stalledDL`

**`stalledDL` only means "zero download rate at this instant"**, not "dead". It flickers on any slow torrent.

The serialiser ([serialize_torrent.cpp][qb-ser] L44–85) emits these strings in 5.x. 4.x used `pausedUP`/`pausedDL` instead of `stoppedUP`/`stoppedDL` ([serialize_torrent.cpp@4.6.7][qb-ser-46]). 4.1 also had `allocating` and `queuedForChecking`, gone by 4.3 ([serialize_torrent.cpp@4.1.0][qb-ser-41]). Radarr and Sonarr map both old and new names ([QBittorrent.cs][r-qbt] L233–330, [Sonarr QBittorrent.cs][s-qbt] same switch).

The proposed mapping onto `downloadclient.Item`. Radarr's status is shown for comparison. "Goal met" means `ratio ≥ max_ratio` or `seeding_time ≥ max_seeding_time` (§4), or Kestrel's own seed goal if Kestrel enforces it (§4.3).

| `state` | Versions | Meaning | Radarr / Sonarr | **Phase** | **Seeding** | **CanRemove** | **Failure** |
|---|---|---|---|---|---|---|---|
| `queuedDL` | all | queued for download (queueing on) | Queued | queued | false | false | — |
| `checkingResumeData` | all | loading at qBittorrent startup | Queued | queued | false | false | — |
| `queuedForChecking`, `allocating` | 4.1 only | legacy | (default: Downloading) | queued | false | false | — |
| `metaDL`, `forcedMetaDL` | all, forced 4.4+ | magnet still fetching metadata, size unknown | Queued, or Warning if DHT is off | downloading, Message "fetching metadata" | false | false | — (stall candidate, §6) |
| `downloading`, `forcedDL` | all | downloading with data flowing | Downloading | downloading | false | false | — |
| `stalledDL` | all | downloading, zero rate right now | **Warning** "stalled" | downloading | false | false | — (stall candidate, §6) |
| `checkingDL` | all | rechecking an unfinished torrent | Queued | downloading | false | false | — |
| `stoppedDL` / `pausedDL` | 5.x / 4.x | stopped by the user before finishing | Paused | paused | false | false | — |
| `checkingUP` | all | finished, being rechecked (e.g. "recheck on completion") | Queued, "if the check fails we shouldn't treat it as completed" | post_processing | false | false | — |
| `moving` | all | moving from `download_path` to `save_path`, or after a category change | Downloading | post_processing | false | false | — |
| `uploading` | all | finished, seeding, uploading now | Completed | completed | **true** | false | — |
| `stalledUP` | all | finished, seeding, no peers right now | Completed | completed | **true** | false | — |
| `queuedUP` | all | finished, queued for seeding | Completed | completed | **true** | false | — |
| `forcedUP` | all | finished, force-seeding, **ignores share limits** | Completed | completed | **true** | false | — |
| `stoppedUP` / `pausedUP` | 5.x / 4.x | finished and stopped: share limit reached with action Stop, or the user stopped it | Completed, removable only if the seed limit was reached | completed | false | **goal met** | — |
| `error` | all | libtorrent error, or upload-only after a disk or write fault | **Warning** (deliberately "so failed download handling isn't triggered") | failed | false | true | **other** |
| `missingFiles` | all | data files gone from disk | **Warning** | failed | false | true | **other** |
| `unknown`, or any new string | all | — | Downloading + "unknown state" message | downloading, Message = the state | false | false | — |

Notes on the table:

- **`OutputPath`** is set only for `completed` (§3.3). Kestrel's Import must wait while the state is `moving` or `checkingUP`, because `content_path` is about to change or the data is unverified. That is why both map to post_processing, not completed.
- **`CanRemove` false while seeding** is the contract's signal to hardlink instead of move (`downloadclient.go` `Item.CanRemove`; `internal/imports/import.go`). Radarr does the same with `CanMoveFiles = CanBeRemoved` ([QBittorrent.cs][r-qbt] L257, `ImportApprovedMovie.cs` L111).
- **`error` and `missingFiles` as `FailureOther`** matches how the SABnzbd adapter treats "disk full": no Blocklist, because the Release is not at fault. The host then removes the job with its data and grabs the next best Release (`internal/acquire/heal.go`). Radarr instead leaves them as warnings for a human. Whether Kestrel should heal or only warn is for [#540](https://github.com/hyprsh/kestrel/issues/540) (§6).
- **`Message`**: the state's meaning in words, since qBittorrent gives no reason text (§3.1).

### 3.3 Output path

`content_path` is "root path for multifile torrents, absolute file path for singlefile torrents" (**WIKI**). For a single-file torrent it is therefore **a file, not a folder**.

From 5.0, `root_path` is the top folder, or empty when there is none. Radarr prefers `root_path` when it is set and differs from `save_path`, and otherwise uses `content_path`. When `content_path == save_path` it can't tell where the files are and raises a warning ([QBittorrent.cs][r-qbt] L330–352). Kestrel can do the same. Its Import walks `SourcePath` with `filepath.WalkDir`, which accepts a single file (`internal/imports/files.go`). That is worth a test for [#539](https://github.com/hyprsh/kestrel/issues/539).

Paths are as qBittorrent sees them (container paths). The same-mount assumption that SABnzbd already relies on applies here too.

---

## 4. Share limits and seeding

### 4.1 Setting limits per torrent

There are two ways to set limits on one torrent:

- **On add:** `ratioLimit` (float), `seedingTimeLimit` and `inactiveSeedingTimeLimit` (minutes). The defaults are `-2` "use the category, then the global limit"; `-1` means none ([torrentscontroller.cpp][qb-tc] L1157–1159; [sharelimits.h][qb-sl] L36–40). This works since API 2.8.1. Radarr sends it on add from 2.8.1, and only falls back to `setShareLimits` for older versions ([QBittorrent.cs][r-qbt] `addHasSetShareLimits`; [QBittorrentProxyV2.cs][r-proxy] L226). From 5.2 the add also takes `shareLimitAction` and `shareLimitsMode`.
- **Later:** `POST torrents/setShareLimits` with `hashes`, `ratioLimit`, `seedingTimeLimit` and `inactiveSeedingTimeLimit`. The required parameters grow with the version, and a missing one is a **400**:
  - `inactiveSeedingTimeLimit` is required since 4.6
  - `shareLimitAction` is required since 5.2 (2.12.0)
  - `shareLimitsMode` is required since 5.3 (2.15.3) ([torrentscontroller.cpp][qb-tc] L1627–1647; **CL**)

  So a client written for one version breaks on the next. **Set limits on add**, which only ever gained optional fields.
- **Per category** (5.3+, 2.16.2): `createCategory` and `editCategory` take the same limits and action (**CL**).

Sonarr adds a choice between total and inactive seeding time ([QBittorrentProxyV2.cs][s-proxy] L243). Both *arrs take the ratio and seed time from the Indexer's seed criteria ([SeedConfigProvider.cs][r-seedcfg]).

### 4.2 What qBittorrent does when a limit is reached

`processTorrentShareLimits` ([sessionimpl.cpp][qb-session] L2498–2580) runs on a timer:

- It **skips torrents that are not finished or are forced** (`forcedUP`), so force-seeding never hits a limit.
- Mode `MatchAny` (the default behaviour) triggers on the first limit reached. `MatchAll` (5.3+) waits for all of them.
- The action is one of:
  - **`Stop`**: the torrent becomes `stoppedUP`.
  - **`Remove`**: the torrent is removed and its files kept.
  - **`RemoveWithContent`**: the torrent and its files are removed.
  - **`EnableSuperSeeding`**.

  Before 5.2 the action is **global only** (`max_ratio_act` in `app/preferences`). From 5.2 it can be set per torrent, and in 5.3 per category; `Default` falls through torrent → category → global ([torrentimpl.cpp][qb-ti] L1082–1097).

### 4.3 How Radarr and Sonarr detect "done seeding"

- An item is removable (`CanBeRemoved`, which is also `CanMoveFiles`) only when the *arr's "Remove completed" setting is on, **the state is `pausedUP`/`stoppedUP`, and `HasReachedSeedLimit`** holds ([QBittorrent.cs][r-qbt] L257, L658 ff.). That check compares `ratio` against `ratio_limit`, or the global `max_ratio` when the torrent's limit is `-2`. It does the same for seeding time and inactive seeding time.
- Radarr reads `seeding_time` from `torrents/properties` behind a 5-minute cache, a leftover from older APIs. `torrents/info` has carried `seeding_time` since at least 4.3.9 ([serialize_torrent.cpp@4.3.9][qb-ser-439]).
- The paused/stopped requirement exists because a higher per-torrent limit "is not exposed by the api" in old versions (comment at L255). **The *arrs rely on qBittorrent's action being Stop.**
- Their setup test **warns when qBittorrent's global action is Remove or Delete** and a ratio limit, or a seed time under 14 days, is on, because the torrent would vanish before the Import (`RemovesCompletedDownloads`, L440).
- Once an Imported download can be removed, `DownloadProcessingService.RemoveCompletedDownloads` publishes `DownloadCanBeRemovedEvent` on every poll. `DownloadEventHub` then removes the torrent **with data** ([DownloadProcessingService.cs][r-dps] L35; [DownloadEventHub.cs][r-hub] L71–100). The library copy survives because it was hardlinked or copied, never moved.

**Two designs for Kestrel** (decided in [#539](https://github.com/hyprsh/kestrel/issues/539)):

- **qBittorrent enforces.** `AddRequest` grows seed fields (ratio, seed time). Add sends them, plus `shareLimitAction=Stop` on 5.2+. The adapter reports `CanRemove` when the state is `stoppedUP` and the effective limit is met. This is the Radarr model. It depends on qBittorrent's action being Stop: on < 5.2 that is a global setting Kestrel must check in `Test`.
- **Kestrel enforces** (fits the map's "Kestrel manages seeding"). Add sends `ratioLimit=-1&seedingTimeLimit=-1&inactiveSeedingTimeLimit=-1`, so qBittorrent never stops or removes Kestrel's torrents, whatever its global or category settings. `Item` grows `Ratio` and `SeedingTime`. The host compares them with the seed goal (per Indexer) and calls `Remove(deleteData=true)`. The adapter keeps `CanRemove=false` while the torrent seeds. This works on every version and for future clients, and keeps the goal in Kestrel.

Either way, a torrent that disappears on its own (removed by qBittorrent's action or by the user) looks **lost** to today's host. Lost Grabs are failed and Blocklisted, even one that was already Imported or seeding. [#539](https://github.com/hyprsh/kestrel/issues/539) has to decide what "gone after completion" means.

---

## 5. Remove, categories, Status, oldest version

### 5.1 Remove

`POST /api/v2/torrents/delete` with `hashes=<id>` (`|`-separated, or `all`) and **`deleteFiles=true|false`**, which is required ([torrentscontroller.cpp][qb-tc] L1694–1707). Behaviour:

- An unknown hash is silently skipped. The answer is 200 (204 from 5.2), so **removing a job that is already gone succeeds**, as the contract wants.
- With `deleteFiles=true` qBittorrent deletes the torrent's own files and its now-empty folders, nothing else.
- Remember the hybrid caveat: delete by the current `hash`, not the v1 alias (§2.2).
- Radarr deletes with data on both the completed and the failed path ([QBittorrentProxyV2.cs][r-proxy] L197; [DownloadEventHub.cs][r-hub]).

Unlike SABnzbd, the adapter does not delete folders itself. A `FolderLeft` safety check is still cheap:

1. Read `content_path` first.
2. If it lies in or above any `conn.Keep` root, delete with `deleteFiles=false` and return `*FolderLeft`.

After a hardlink Import, deleting the torrent's files removes only its own links; the Library's links stay.

### 5.2 Categories and save paths

- `GET torrents/categories` returns `{name: {name, savePath, download_path…}}` ([torrentscontroller.cpp][qb-tc] L2036; **WIKI**). That feeds `ListOptions` for the category fields, like SABnzbd's `get_config`. `POST torrents/createCategory` takes `category` and an optional `savePath` (L1948).
- **The category's save path applies only under Automatic Torrent Management** ([sessionimpl.cpp][qb-session] `suggestedSavePath`, L1254):
  - ATM is **off by default** (`DisableAutoTMMByDefault` = true, L614).
  - "Use category paths in manual mode" is off too (L613).
  - So by default a Kestrel torrent in category `movies` lands in the **global default save path**, not the category's folder.
  - A category without an explicit path resolves to `<default save path>/<category>` (`categorySavePath`, L1049).
- **Recommendation:** send `autoTMM=true` on add, and no `savepath`. The torrent then lands in its category's path, which the TRaSH `/data/torrents/<category>` layout expects. `Test` checks that the categories exist, creating them as Radarr does (`TestCategory`), and can warn when qBittorrent's global ratio action is Remove or Delete.

### 5.3 Status

Calls:

| `Status` field | Source |
|---|---|
| Version | `GET app/version` gives `v5.3.1`; strip the `v`, as Radarr does. `GET app/webapiVersion` gives `2.16.2`, which is what features gate on. |
| Downloading / Queued | a count over the `torrents/info` states using the §3.2 Phases. Seeding torrents count as neither. |
| FreeBytes | `GET sync/maindata?rid=0` → `server_state.free_space_on_disk`, which is the free space on the **default save path** ([synccontroller.cpp][qb-sync] L489). It works on every version, but `rid=0` returns a full snapshot of every torrent. From 5.3 there is `GET app/getFreeSpaceAtPath?path=<category save path>` ([appcontroller.cpp][qb-app] L1357; **CL** 2.15.2), which is cheaper and more precise. |
| BytesPerSecond | `GET transfer/info` → `dl_info_speed` ([transfercontroller.cpp][qb-transfer] L60) |

`Test`:

1. `app/webapiVersion`, which also proves auth because it is not public
2. `app/version`
3. `torrents/categories`
4. `app/preferences`, for the global share-limit action, DHT, and `auto_tmm_enabled`

### 5.4 Oldest version worth supporting

**Recommend 4.4.0 (WebAPI 2.8.4) as the floor**, tested against 4.6.7 and current 5.x:

- Below 4.4 there is no `infohash_v1`, so the stable-id rule of §2.2 has nothing to read.
- 4.4 also brought BitTorrent v2 handling and share limits on add (2.8.1).
- Supporting 4.4–5.1 next to 5.2+ costs very little:
  - the `paused*` state aliases
  - `paused` as well as `stopped` on add
  - reading `Ok.`/`Fails.` and the 200 login failure
  - the `SID` cookie name, which a cookie jar handles anyway
  - no API key, so cookie auth
- No 4.x release has come out since 4.6.7 (2024-09).
- Kestrel could reasonably require **5.0** to drop the `paused*` aliases, but they are two `case` labels.
- The API key needs **5.2**, so the settings help should say "API key (qBittorrent 5.2+), or username and password".

---

## 6. Failed and stalled torrents (input for #540)

- **qBittorrent has no "failed" state, and Radarr and Sonarr never fail a qBittorrent torrent on their own.**
  - `error`, `missingFiles` and `stalledDL` become warnings, with the explicit comment "warning so failed download handling isn't triggered" ([QBittorrent.cs][r-qbt] L264, L291).
  - `FailedDownloadService` only reacts to `Status == Failed` or encryption ([FailedDownloadService.cs][r-failed] L66).
  - A dead torrent sits in the *arr queue until a human removes it.
- **`stalledDL` is instantaneous** (§3.2), so it cannot be used as a failure signal on its own. Signals that are available every poll:
  - `last_activity`: the last time a chunk moved
  - `progress` and `amount_left` over time
  - `num_seeds` and `num_complete`: connected and swarm-wide seeds
  - `availability`: distributed copies, < 1 means no complete copy is reachable
  - `seen_complete`: the last time a full copy was seen
  - `added_on`
  - `metaDL` age: a magnet that never resolves

  A Stalled Grab rule would combine one of these with a time window, e.g. "no progress for N hours" or "still `metaDL` after N minutes".
- **Tracker errors** ("unregistered", "torrent not found") are only in `torrents/trackers` (`status` 4, `msg`), one call per torrent. 5.2+ `sync/maindata` flags `has_tracker_error` per torrent. These are the closest thing to "the Release is bad", and the case where Blocklisting is right.
- **`error` is usually the environment**: disk full or a write error put libtorrent into upload-only mode. It is not the Release's fault, so map it to `FailureOther` with no Blocklist. Healing it by grabbing another Release onto the same full disk would fail again, so "warn and wait" may suit it better than heal.

---

## 7. Mapping onto Kestrel's contract

### 7.1 What fits as is

- `Client.Add` takes `PayloadTorrent` (multipart `torrents`) and `PayloadMagnet` (form `urls`). It returns the computed infohash (§2.2). `AddRequest.Filename` names the upload part; `rename` is not needed. `AddRequest.Category` becomes `category`. `Priority` can be ignored: queue priority (`topPrio`) gets a 409 unless queueing is on, and Radarr swallows that ([QBittorrentProxyV2.cs][r-proxy] `MoveTorrentToTopInQueue`).
- `Client.List(category)` is one `torrents/info?category=` call, with the §3.2 table.
- `Client.Remove(id, deleteData)` is `torrents/delete` with `deleteFiles`, made idempotent by qBittorrent itself (§5.1).
- `StatusReporter.Status` follows §5.3. `ListOptions` follows §5.2.
- `Item.Seeding` and `Item.CanRemove` already exist for exactly this. `PhasePostProcessing` covers `checkingUP` and `moving`.

### 7.2 Gaps (additive, within v1)

- **Seed data.** Depending on [#539](https://github.com/hyprsh/kestrel/issues/539)'s design (§4.3), either `AddRequest` gets seed criteria (ratio, seed time), or `Item` gets `Ratio` and `SeedingTime`. The latter is cheaper to keep version-independent.
- **Stall signals for [#540](https://github.com/hyprsh/kestrel/issues/540).** Possibly `Item.LastActivity` (time) and a seed or availability hint, if the host is to judge a Stalled Grab. Otherwise the adapter needs a rule of its own, which would be its first piece of policy.
- **Protocols.** The manifest's `Capabilities["protocols"]` becomes `{"torrent"}`, which the several-clients routing reads.

### 7.3 Compared with the SABnzbd adapter

| | SABnzbd adapter | qBittorrent adapter |
|---|---|---|
| Auth | `apikey` query parameter, stateless | Bearer API key (5.2+) is stateless; otherwise a session cookie (§1.4) |
| Id | `nzo_ids[0]` returned by `addfile` | infohash computed from the payload; `infohash_v1` preferred (§2.2) |
| Queue vs history | two calls, `queue` + `history` | one `torrents/info`; nothing leaves on completion |
| Completed | history `Completed` + `storage` | finished states + `content_path` / `root_path` |
| Failed | history `Failed` + `fail_message` | no failed state; `error`/`missingFiles` without text; stalls judged over time |
| Remove with data | the adapter deletes `storage` itself (SAB's `del_files` does not) | qBittorrent deletes its own files; the adapter only guards `conn.Keep` |
| Host-header refusal | 403 "Hostname verification failed" | 401, indistinguishable from bad credentials |
| CanRemove | always true when done | false while seeding; true when stopped and the goal is met, or as the host decides (§4.3) |

[wiki]: https://github.com/qbittorrent/qBittorrent/wiki/WebUI-API-(qBittorrent-5.0)
[wiki-key]: https://github.com/qbittorrent/qBittorrent/wiki/API-Key-Authentication-(%E2%89%A5v5.2.0)
[changelog]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/WebAPI_Changelog.md
[qb-webapp]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/webui/webapplication.cpp
[qb-webapp-51]: https://github.com/qbittorrent/qBittorrent/blob/release-5.1.0/src/webui/webapplication.cpp
[qb-prefs]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/base/preferences.cpp
[qb-pw]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/base/utils/password.cpp
[qb-tc]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/webui/api/torrentscontroller.cpp
[qb-tc-51]: https://github.com/qbittorrent/qBittorrent/blob/release-5.1.0/src/webui/api/torrentscontroller.cpp
[qb-ser]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/webui/api/serialize/serialize_torrent.cpp
[qb-ser-46]: https://github.com/qbittorrent/qBittorrent/blob/release-4.6.7/src/webui/api/serialize/serialize_torrent.cpp
[qb-ser-439]: https://github.com/qbittorrent/qBittorrent/blob/release-4.3.9/src/webui/api/serialize/serialize_torrent.cpp
[qb-ser-41]: https://github.com/qbittorrent/qBittorrent/blob/release-4.1.0/src/webui/api/serialize/serialize_torrent.cpp
[qb-ti]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/base/bittorrent/torrentimpl.cpp
[qb-session]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/base/bittorrent/sessionimpl.cpp
[qb-sl]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/base/bittorrent/sharelimits.h
[qb-ih]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/base/bittorrent/infohash.cpp
[qb-atm]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/base/addtorrentmanager.cpp
[qb-types]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/base/types.h
[qb-sync]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/webui/api/synccontroller.cpp
[qb-app]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/webui/api/appcontroller.cpp
[qb-transfer]: https://github.com/qbittorrent/qBittorrent/blob/f3cfbccd42dc07e7aa174b525f6d6dfd2d0595a0/src/webui/api/transfercontroller.cpp
[lt-ih]: https://github.com/arvidn/libtorrent/blob/12048d6c7032dcf56e6604849c9d4961fb4f7624/include/libtorrent/info_hash.hpp
[r-qbt]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/Clients/QBittorrent/QBittorrent.cs
[r-proxy]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/Clients/QBittorrent/QBittorrentProxyV2.cs
[r-settings]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/Clients/QBittorrent/QBittorrentSettings.cs
[r-tcb]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/TorrentClientBase.cs
[r-tfi]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/MediaFiles/TorrentInfo/TorrentFileInfoReader.cs
[r-seedcfg]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/SeedConfigProvider.cs
[r-dps]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/DownloadProcessingService.cs
[r-hub]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/DownloadEventHub.cs
[r-failed]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/FailedDownloadService.cs
[s-qbt]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients/QBittorrent/QBittorrent.cs
[s-proxy]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients/QBittorrent/QBittorrentProxyV2.cs
