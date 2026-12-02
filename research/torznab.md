# Torznab, as Prowlarr and Jackett serve it

Research for [#533](https://github.com/hyprsh/kestrel/issues/533), part of the torrent map [#523](https://github.com/hyprsh/kestrel/issues/523). Question: what Kestrel needs from Torznab as Prowlarr and Jackett serve it, how Radarr and Sonarr read it, and how much of the `newznab` adapter it can share.

Researched 2026-12-02. Sources, pinned where they are code:

- **Torznab spec 1.3 draft:** [torznab.github.io/spec-1.3-draft](https://torznab.github.io/spec-1.3-draft/torznab/Specification-v1.3.html) (cited as **TZ**). The Jackett wiki no longer has a Torznab page. Jackett's README now points to this spec as the one it implements ([README.md][j-readme] l.55, l.1115).
- **Jackett**, master `8edfa0d`: [ResultPage.cs][j-page] (feed output), [ResultsController.cs][j-results] (Torznab endpoint and errors), [DownloadController.cs][j-dl] (download proxy), [BaseIndexer.cs][j-base] (paging, filtering, cache), [TorznabCapabilities.cs][j-caps], [README.md][j-readme].
- **Prowlarr**, develop `7f0f5c6`: [NewznabController.cs][p-ctl] (the `/{id}/api` and `/{id}/download` endpoints), [NewznabResults.cs][p-res] (feed output), [IndexerCapabilities.cs][p-caps], [ReleaseSearchService.cs][p-search], [HttpIndexerBase.cs][p-http], [IndexerBaseSettings.cs][p-basesettings], [IndexerTorrentBaseSettings.cs][p-torrentsettings], [IndexerLimitService.cs][p-limits], [CardigannParser.cs][p-cardigann], [IndexerFlag.cs][p-flags], [Applications/Radarr/Radarr.cs][p-radarrapp].
- **Radarr**, develop `33b361f`, and **Sonarr**, develop `03f822c`. File links follow below.
- **BitTorrent specs:** [BEP 3](https://www.bittorrent.org/beps/bep_0003.html) (info hash), [BEP 9](https://www.bittorrent.org/beps/bep_0009.html) (magnet URIs), [BEP 27](https://www.bittorrent.org/beps/bep_0027.html) (private torrents).
- **Kestrel**, main `77139de`: [newznab.go][k-nz], [indexer.go][k-idx], [indexers.go][k-host], [blocklist.go][k-block], [scoring/spec.go][k-flags].

Glossary terms are capitalised (Release, Indexer, Grab, Blocklist, Version). "Tracker" means the torrent site behind a Prowlarr or Jackett indexer. "The *arrs" means Radarr and Sonarr.

---

## 1. Endpoints, `t=caps` and search modes

### 1.1 Endpoints

Torznab is Newznab with torrent attributes. **TZ** says it "strives to be completely compliant with Newznab". The request side is identical: `GET {base}/api?t=<function>&apikey=…`, with the same `caps`, `search`, `tvsearch` and `movie` functions and the same `cat`, `extended`, `offset`, `limit`, `q`, id, `season` and `ep` parameters.

| Server | Per-tracker endpoint | Notes |
|---|---|---|
| Prowlarr | `{prowlarr}/{id}/api` (also `/api/v1/indexer/{id}/newznab`) | One endpoint per configured indexer ([NewznabController.cs][p-ctl] l.57). `id=0` returns a canned test response. Usenet indexers in Prowlarr are served from the same path, with the `newznab` namespace and `application/x-nzb` enclosures ([NewznabResults.cs][p-res] l.66, l.94). Prowlarr pushes `{prowlarr}/{id}/` with `apiPath=/api` into Radarr ([Radarr.cs][p-radarrapp] l.261). |
| Jackett | `{jackett}/api/v2.0/indexers/{tracker}/results/torznab/api` | Also an aggregate `…/indexers/all/…` and filter indexers such as `tag:x` or `status:healthy` ([README.md][j-readme] l.1192–1260). Jackett's README itself lists the limits of `all`: no tracker-specific categories (≥100000), mixed search modes, results capped at 1000. Radarr warns against `all` when the indexer is saved ([Torznab.cs][r-torznab] `JackettAll`). |

The *arrs implement Torznab as Newznab plus a different parser. Radarr's `Torznab` indexer uses `NewznabRequestGenerator` and `NewznabCapabilitiesProvider` unchanged, and only swaps the parser for `TorznabRssParser` ([Torznab.cs][r-torznab]). Its settings class extends `NewznabSettings` ([TorznabSettings.cs][r-tzsettings]). So id search, the text fallback tiers, RSS as an id-less `movie`/`tvsearch` call, and caps caching for 7 days all carry over from [research/newznab-sabnzbd.md](https://github.com/hyprsh/kestrel/blob/research/newznab-sabnzbd/research/newznab-sabnzbd.md) §1.

### 1.2 `t=caps`: what differs in practice

The format is the same as Newznab caps (**TZ** "Caps Format"). Differences in content:

- **`limits` may be missing.** Jackett writes `<limits>` only when the tracker definition sets it ([TorznabCapabilities.cs][j-caps] l.297). Most YAML definitions don't. Prowlarr defaults to `default=100 max=100` ([IndexerCapabilities.cs][p-caps] l.126). Without `limits`, Radarr keeps its own defaults of 100/100 ([NewznabCapabilities.cs][r-capsmodel] l.18).
- **`supportedParams` reflects the tracker, and is often only `q` (plus `season,ep` for TV).** Many trackers have no id search. Jackett rejects an id the indexer doesn't advertise with error `203 Function Not Available` ([ResultsController.cs][j-results] l.398–432). So the caps check before sending an id is not optional. Jackett also normalises `imdbid` to the `tt` form and rejects a malformed one with `201`.
- **`searchEngine="raw"`** is set by Prowlarr on every search mode when the definition supports raw search ([IndexerCapabilities.cs][p-caps] l.467). Radarr then sends scene titles uncleaned ([NewznabRequestGenerator.cs][r-req] l.158).
- **`retention` should be omitted, and a `tags` list may be present.** **TZ** defines `tags` together with a `tag` search parameter (1.3). Neither Prowlarr nor Jackett implements `tag` filtering on the request side.
- **Categories:** the standard Newznab ids (2000 Movies, 5000 TV and their subcats), plus tracker-specific ids at 100000 and above. Both servers expand a parent category in `cat` to its children and drop results outside the requested categories ([BaseIndexer.cs][j-base] l.170–185, [ReleaseSearchService.cs][p-search] l.213–223). Kestrel's defaults of `2000` and `5000` therefore work as they do on usenet.

### 1.3 Paging is mostly absent

This is the biggest practical difference from Newznab.

- **`offset` > 0 returns an empty page** unless the tracker implementation sets `SupportsPagination`. The default is false in both Jackett ([BaseIndexer.cs][j-base] l.40, l.362) and Prowlarr ([HttpIndexerBase.cs][p-http] l.73, l.101). Only a handful of API-based trackers set it to true (`grep SupportsPagination`: IPTorrents, BeyondHD, MyAnonamouse and a few others).
- **`limit` only truncates.** Jackett applies it with `Take(limit)` after the tracker's own page is fetched ([BaseIndexer.cs][j-base] l.186–188).
- **There is no `<newznab:response offset total>`** in either feed ([ResultPage.cs][j-page], [NewznabResults.cs][p-res]). Total is always unknown.
- **Jackett caches results** for 35 minutes by default. `&cache=false` bypasses the cache ([README.md][j-readme] l.1060–1077, [BaseIndexer.cs][j-base] l.365–370).

So a Torznab search is in practice one page: whatever the tracker's first results page holds, often 25 to 100 items. Radarr's paging loop stops on the first short or empty page, so it degrades gracefully. Kestrel's `pages` loop does the same ([indexers.go][k-host] l.571–586). RSS sync is "the latest page". The last-seen check only works if the sync runs often enough to overlap, which a 15–30 min interval does on all but the busiest trackers.

---

## 2. Items and `torznab:attr`

### 2.1 Item shape

The item is the Newznab item ([ResultPage.cs][j-page], [NewznabResults.cs][p-res]):

- `title`, `guid` (usually the tracker's details or download URL), `comments` (details page), `pubDate`, `link`, `category`, `enclosure@url/@length/@type`.
- Attributes are `<torznab:attr name value/>` in the namespace **`http://torznab.com/schemas/2015/feed`**, not the Newznab one (**TZ** "Extended attributes"). Repeated names (`category`, `language`, `tag`) form a list, and clients must ignore duplicate values.
- **`size` comes as a plain `<size>` element plus `enclosure@length`, with no `torznab:attr name="size"`** in either Jackett or Prowlarr. Radarr reads the attr first, then the enclosure length ([TorznabRssParser.cs][r-tzp] `GetSize`).
- **`pubDate` is "now" when the tracker gives no date.** Both servers write `DateTime.Now` for a missing date ([ResultPage.cs][j-page], [NewznabResults.cs][p-res] l.86). Age is therefore less trustworthy than usenet's `usenetdate`.
- **`enclosure@type` is always `application/x-bittorrent`**, even when the URL is a magnet. Radarr knows a magnet MIME type (`application/x-bittorrent;x-scheme-handler/magnet`, [RssParser.cs][r-rss] l.25), but neither server sends it. A feed whose enclosures are only `application/x-nzb` makes Radarr's Torznab parser refuse it with "did you intend to add a Newznab indexer?" ([TorznabRssParser.cs][r-tzp] `PostProcess`).
- Both servers add a non-standard element naming the source tracker: `<jackettindexer id>` or `<prowlarrindexer id type="private|public|semi-private">`. That matters only for aggregate endpoints.

### 2.2 Attributes

**TZ** defines the torrent-specific attributes. The table shows what each one means, which server emits it, and whether the *arrs read it ([Radarr TorznabRssParser.cs][r-tzp], [Sonarr TorznabRssParser.cs][s-tzp], [ResultPage.cs][j-page], [NewznabResults.cs][p-res]).

| Attribute | Meaning (**TZ**) | Jackett | Prowlarr | *arrs |
|---|---|---|---|---|
| `seeders` | active seeders per the tracker | yes | yes | read. Rejected below the indexer's **Minimum Seeders** (default 1, [IndexerDefaults.cs][r-idxdefaults], [TorrentSeedingSpecification.cs][r-seedspec]); used as a tie-breaker (§5.3) |
| `peers` | seeders + leechers | yes | yes | read. If absent, `seeders + leechers` |
| `leechers` | non-seeders | no | no | read only as a fallback for `peers` |
| `infohash` | v1 info hash, **lower-case hex** | when known | when known | read; the identity key for blocklist and "already imported" (§4) |
| `magneturl` | magnet URI | yes | **no** (§3.2) | read; preferred over the `.torrent` URL by most clients (§3.3) |
| `downloadvolumefactor` | share of the download counted against ratio; 0 = freeleech | yes | yes | read as indexer flags: 0 Freeleech, 0.25 Freeleech75, 0.5 Halfleech, 0.75 Freeleech25 |
| `uploadvolumefactor` | upload multiplier | yes | yes | read: 2.0 means DoubleUpload |
| `minimumratio` | ratio required before the client may stop seeding | yes | yes | **not read** |
| `minimumseedtime` | seconds the client must seed | yes | yes | **not read** |
| `seedtype` | which of ratio/seedtime must be met | no | no | not read |
| `tag` | free tags (`internal`, `scene`, `freeleech`, `exclusive`, …) | no | yes, one per Prowlarr indexer flag ([IndexerFlag.cs][p-flags]) | read: `internal` and `scene` become flags |
| `imdb`, `tmdbid` | Movie ids | yes (`imdb` 7 digits, also `imdbid` with `tt`) | yes | Radarr |
| `tvdbid`, `rageid`, `imdb` | Series ids | yes (plus `tvmazeid`, `traktid`, `doubanid`) | yes | Sonarr (`tvdbid`, `rageid`, `imdb`) |
| `language`, `subs`, `genre`, `year`, `files`, `grabs`, `coverurl` | as in Newznab | partly as plain elements (`files`, `grabs`) | as attrs | `language` read |

So the *arrs read `seeders`, `peers`/`leechers`, `infohash`, `magneturl`, the two volume factors, `tag`, and the ids. They ignore the seed requirements in the feed. Seed goals come instead from per-indexer settings: **Seed Ratio** and **Seed Time**, and in Sonarr also season-pack seed time ([Radarr SeedCriteriaSettings.cs][r-seedcrit], [Sonarr SeedCriteriaSettings.cs][s-seedcrit]). [SeedConfigProvider.cs][r-seedcfg] hands them to the client at Grab time. Prowlarr fills those settings in the *arrs through its app sync (`minimumSeeders`, `seedCriteria.seedRatio`, `seedCriteria.seedTime`, [Radarr.cs][p-radarrapp] l.232–270), from its own per-indexer settings ([IndexerTorrentBaseSettings.cs][p-torrentsettings]). Without Prowlarr sync, the user types them in.

The volume factors only become scoring input through custom formats (`IndexerFlagSpecification`) or the optional `PreferIndexerFlags` tie-breaker (off by default, [ConfigService.cs][r-config] l.165). An optional per-indexer **Required Flags** list rejects Releases without one of the flags ([RequiredIndexerFlagsSpecification.cs][r-reqflags]).

---

## 3. The enclosure, `.torrent` versus `magnet:`

### 3.1 Jackett

- The enclosure URL is the release's `.torrent` link wrapped in a Jackett proxy URL, `{jackett}/dl/{tracker}/?jackett_apikey=…&path=<encrypted>&file=<title>`. If the tracker gives only a magnet, the enclosure is the magnet itself, not proxied ([ResultPage.cs][j-page]: `r.Link ?? r.MagnetUri`, [ServerService.cs][j-server] `ConvertToProxyLink` l.54).
- `magneturl` is emitted separately when the tracker gives one.
- The proxy downloads from the tracker. If the bytes start with `magnet:`, it answers **HTTP 302 with `Location: magnet:…`**. Otherwise it re-encodes the bencoded torrent with sorted keys and serves it as `application/x-bittorrent`. **Any download error becomes a bare HTTP 404** ([DownloadController.cs][j-dl] l.58–97).

### 3.2 Prowlarr

- Prowlarr wraps **both** the `.torrent` URL and the magnet in its own proxy URL, `{prowlarr}/{id}/download?apikey=…&link=<encrypted>&file=<title>` ([NewznabController.cs][p-ctl] l.191–198).
- **There is no `magneturl` attribute in Prowlarr's feed.** The magnet reaches the client only as the enclosure. The enclosure is the `.torrent` link, or the magnet when the tracker has no `.torrent` link, or when the per-indexer **Prefer Magnet URL** setting is on ([NewznabResults.cs][p-res] l.76, [IndexerTorrentBaseSettings.cs][p-torrentsettings]).
- On download, Prowlarr checks its limits (§4.2). Then:
  - **Redirect** setting on, if the tracker supports it: **HTTP 301 to the tracker's own URL**, which carries the user's passkey. Usenet indexers are always redirected.
  - Otherwise Prowlarr fetches the file. If the bytes are a magnet, it answers **HTTP 301 to `magnet:…`**. If not, it serves the bytes as `application/x-bittorrent` ([NewznabController.cs][p-ctl] l.266–313).
- Public Cardigann trackers with only an infohash get a generated magnet with a fixed list of public trackers. That is never done for private trackers. An infohash is derived from any magnet ([CardigannParser.cs][p-cardigann] l.418–429).

So with Prowlarr, an `http(s)` enclosure URL can lead to a `.torrent` body, a 301 to a tracker, or a 301 to `magnet:`. The URL alone does not tell which.

### 3.3 How the *arrs take a torrent Release to the client

[TorrentClientBase.cs][r-tcb] `Download` (Radarr; Sonarr's is the same apart from the Series types, [Sonarr TorrentClientBase.cs][s-tcb]):

1. A `downloadUrl` that starts with `magnet:` is the magnet. Otherwise it is the torrent URL. `magneturl`, when parsed, overrides the magnet.
2. **The magnet is tried first.** Clients that can't take magnets fall back to the torrent URL. Blackhole sets `PreferTorrentFile`, which reverses the order.
3. **Fetching the `.torrent`** happens in the *arr, not in the client (`DownloadFromWebUrl`):
   - It sends `Accept: application/x-bittorrent` and disables auto-redirect.
   - It follows **301/302/303 by hand**. A `Location` starting with `magnet:` switches to the magnet path. Any other location is fetched recursively.
   - HTTP 404/410 means `ReleaseUnavailableException`. HTTP 429 is logged as "API Grab Limit reached" and fails the Grab.
   - The *arr computes the **info hash** itself (`Torrent.Load(bytes).InfoHashes.V1OrV2`, [TorrentFileInfoReader.cs][r-tfir]) and uploads the bytes to the client with the file name `<clean title>.torrent`.
4. **For a magnet**, it parses the info hash from `xt=urn:btih:` (hex, or base32 per [BEP 9](https://www.bittorrent.org/beps/bep_0009.html)) and hands the URI to the client.
5. **The info hash is the download id.** The *arr knows it before the client answers, and only logs a debug line if the client reports a different one. If the feed had no infohash, it is filled in at this point. With the indexer's **Reject Blocklisted Torrent Hashes While Grabbing** setting on, the Grab is refused if that hash is blocklisted (`EnsureReleaseIsNotBlocklisted`). This catches a re-upload under a new name.
6. The torrent fetch shares the indexer's rate-limit key, so it is paced with the indexer's searches.

---

## 4. Errors and rate limits

### 4.1 Jackett

[ResultsController.cs][j-results]:

- **Auth and routing errors are sent with HTTP 200** and a Newznab error body, like Newznab: `100 Invalid API Key`, `201 Indexer is not configured`, and so on (`GetErrorActionResult`, l.523–534).
- **Parameter errors** (`201` bad imdbid, `203` id not supported) are sent with **HTTP 400**, the default of `GetErrorXML` (l.498).
- **Tracker failures** become **`900 <exception text>` with HTTP 400** (l.493).
- **Tracker rate limiting** (`TooManyRequestsException`) becomes **`900` with HTTP 429** and a `Retry-After` header, 60 s if the tracker gave none (l.475–488).
- After a failure, Jackett marks the tracker unhealthy with exponential backoff ([BaseIndexer.cs][j-base] l.391–405). That status only feeds `status:` filters and doesn't block requests.
- No `apilimits`, and no 500/501 codes.

### 4.2 Prowlarr

Prowlarr adds its own layer in front of every tracker ([NewznabController.cs][p-ctl]):

| Condition | Body | HTTP |
|---|---|---|
| missing `t` / bad `imdbid` / unknown function | `200` / `201` / `202` | 400 |
| indexer disabled in Prowlarr | `410 Indexer is disabled` | 410 |
| indexer in failure backoff, before or **after** the search | `429 Indexer is disabled till … due to recent failures.` | 429 + `Retry-After` |
| user's **Query Limit** reached (per hour or per day) | `429 User configurable Indexer Query Limit of N in last H hour(s) reached.` | 429 + `Retry-After` |
| user's **Grab Limit** reached, on `/download` | `429 User configurable Indexer Grab Limit …` | 429 + `Retry-After` |
| tracker returned 429 on download | `429 <message>` | 429 + `Retry-After` |
| release gone on download | `410 <message>` | 410 |
| any other download failure | `500 <message>` | 500 |

Notes:

- **Prowlarr uses code `429`, not nZEDb's `500`/`501`**, to report spent limits. The limits are the user's own settings ([IndexerBaseSettings.cs][p-basesettings] `QueryLimit`, `GrabLimit`, `LimitsUnit`, counted from Prowlarr's history, [IndexerLimitService.cs][p-limits]). They are not the tracker's.
- **A tracker error during a search is swallowed.** The search returns an empty result with HTTP 200 ([ReleaseSearchService.cs][p-search] l.264–271), unless the failure put the indexer into backoff. In that case the post-search check turns it into the `429 … disabled till` answer above. An empty Torznab page from Prowlarr therefore does not prove the tracker has nothing.
- Prowlarr paces each tracker at a minimum of 2 s between requests itself ([HttpIndexerBase.cs][p-http] l.82). Definitions can raise that. Slow answers are normal.
- No `apilimits` element.

### 4.3 What the *arrs do

The *arrs handle Torznab errors the same way as Newznab ones:

- [TorznabRssParser.cs][r-tzp] `PreProcess`: codes 100–199 mean `ApiKeyException`. "Missing parameter" on a request without `apikey` means the key is required. The exact string "Request limit reached" means `RequestLimitReachedException`. Everything else is `TorznabException`.
- HTTP 429 is turned into `TooManyRequestsException` by the HTTP client, before any parsing ([HttpClient.cs][r-httpclient] l.105–114). The indexer is then disabled for `Retry-After`, or 1 h if there is none ([HttpIndexerBase.cs][r-http] l.215–220). Other HTTP errors (Jackett's 400/900) get the escalating backoff.
- **The *arrs never look at the body code for limits.** Prowlarr's `429` code and Jackett's `900` code are caught purely through HTTP 429.

---

## 5. The same torrent from several trackers

### 5.1 What identifies a torrent

The info hash is the SHA-1 of the bencoded `info` dictionary ([BEP 3](https://www.bittorrent.org/beps/bep_0003.html)). A private torrent carries `private=1` *inside* `info` ([BEP 27](https://www.bittorrent.org/beps/bep_0027.html)). Many private trackers also add a tracker-specific `source` key to `info`. That is a convention, not part of any BEP. Any change to `info` changes the hash, so **the same files uploaded to two private trackers usually have different info hashes**. The info hash identifies one torrent on one swarm, not the content. Public trackers that index the same DHT torrent do share the hash.

### 5.2 How the servers and the *arrs de-duplicate

- **Jackett and Prowlarr de-duplicate by `guid` only:** within one tracker ([BaseIndexer.cs][j-base] l.386), and, in Prowlarr's multi-indexer search, across trackers by `guid`, keeping the one with the best indexer priority ([ReleaseSearchService.cs][p-search] l.274). A `guid` is a tracker URL, so this never merges two trackers.
- **The *arrs de-duplicate by `guid` per indexer** ([IndexerBase.cs][r-idxbase] l.77) and **never merge the same torrent across indexers in search results.** Both copies are scored. The comparer picks one (§5.3), and once one is grabbed the other is treated like any other Release of that Title.
- **Blocklist** ([BlocklistService.cs][r-blocklist], [ReleaseComparer.cs][r-cmp] `SameTorrent`):
  - With an infohash on the candidate, it is blocklisted if a blocklist row for the Title has the same hash, compared case-insensitively.
  - Without one, a row with the same title from the **same indexer** counts (or any indexer, if the row has none).
  - The usenet rule (publish date ±2 min and size ±2 MB on another indexer) is **not** used for torrents.
- **Already imported** ([AlreadyImportedSpecification.cs][r-already] l.79–91): if the last grabbed-and-imported download id equals the candidate's upper-cased infohash, it is rejected ("same torrent hash"). Otherwise the same release name is rejected regardless of indexer or protocol.
- **At Grab time** the hash computed from the `.torrent` is checked against the blocklist (§3.3 step 5). That covers trackers whose feed lacks `infohash`, which on private trackers is common. Prowlarr's Cardigann parser sets `infohash` only when the site exposes it or a magnet is present ([CardigannParser.cs][p-cardigann] l.418–474).

### 5.3 Ranking

Radarr's comparer order is: quality, custom format score, **protocol** (the delay profile's preferred protocol, Usenet by default, [DownloadDecisionComparer.cs][r-ddc] `CompareProtocol`, [001_initial_setup.cs][r-mig1] l.248), indexer priority, indexer flags (only with `PreferIndexerFlags`), **seeders then peers on a log10 scale** (torrent against torrent only), age (usenet only), size. Sonarr uses the same order ([Sonarr DownloadDecisionComparer.cs][s-ddc]). Delay profiles can also hold one protocol back by a delay ([DelayProfile.cs][r-delay]).

---

## 6. Kestrel: what can be shared, what is missing

### 6.1 What the `newznab` adapter already does right for Torznab

[newznab.go][k-nz]:

- **Requests**: `searchParams` is the Torznab request as the *arrs send it: `t=movie|tvsearch|search`, `cat`, `extended=1`, `offset`, `limit`, `imdbid` without `tt`, `tmdbid`, `tvdbid`, `season` (with `00`), `ep`. Jackett accepts `imdbid` with or without `tt` (it normalises), and Prowlarr strips `t` itself ([NewznabController.cs][p-ctl] l.71).
- **Caps**: `capsDoc` and `searchEl.caps()` parse Torznab caps unchanged. Missing `limits` gives `PageSize 0`, and the host falls back to 100 ([indexers.go][k-host] l.37).
- **Feed parsing**: `itemEl` matches `<torznab:attr>`, because Go's `encoding/xml` matches a tag without a namespace in any namespace. Checked: unmarshalling `<torznab:attr name="seeders" value="5"/>` into `xml:"attr"` fills the slice. `guid`, `title`, the enclosure URL, `comments`, `pubDate`, size (attr, then `enclosure@length`), categories, languages and the ids all come out right. The `usenetdate` lookup simply misses, and `newznab:response` and `apilimits` are absent, which the code already tolerates.
- **Transport**: `api`, `get`, `retryAfter`, `baseURL`, `root`, `redact`, `parseCategories`, `imdb`, `number` and `parseDate` all apply as they are.
- **Paging**: the host's `pages` loop stops at the first short page, which is what Jackett and Prowlarr need (§1.3).

### 6.2 What `indexer.v1` lacks

[indexer.go][k-idx]:

1. **`Release` has no torrent fields.** Needed:
   - a protocol (usenet or torrent)
   - `InfoHash` (lower-case hex, empty when unknown)
   - `MagnetURL`
   - `Seeders` and `Peers`, which must tell "unknown" apart from 0, since the *arrs skip the minimum-seeders check when seeders is absent
   - `DownloadVolumeFactor` and `UploadVolumeFactor`, defaulting to 1
   - `MinimumRatio` and `MinimumSeedTime` (seconds), which the *arrs ignore but Kestrel, managing seeding, can use as the floor of the seed goal
   - tags (`freeleech`, `internal`, `scene`, `exclusive` …)

   Kestrel's scoring already reserves `FlagFreeleech` and `FlagInternal` "for the Torznab seam" ([scoring/spec.go][k-flags] l.18–28), but `flagsOf` only sets Scene and Nuked. The `PublishDate` doc comment ("posted to Usenet") also needs widening.
2. **`Fetch` returns only NZB bytes.** Its doc and the adapter assume an NZB. Torrent Fetch has three outcomes: `.torrent` bytes, a magnet URI, or a redirect to one of these. `Fetch` needs to return a payload kind matching `download_client.v1`'s `PayloadTorrent` / `PayloadMagnet`, and ideally the info hash it computed. A Release whose `DownloadURL` is already `magnet:` must not go through HTTP at all. Today Fetch rejects anything but `http(s)`.
3. **The manifest declares `protocols: usenet` per plugin**, not per Release. That is fine if Torznab is its own plugin. A single "nab" plugin pointed at Prowlarr would see both kinds behind the same URL shape (§1.1).

### 6.3 Concrete gaps in today's code if pointed at Torznab

- **HTTP 429 with an error body loses the rate limit.** `api()` treats HTTP 429 as `rate_limited` only when the body is *not* `<error>`. With an `<error>` body it calls `bodyError`, which maps only codes 500/501 to `rate_limited`. Prowlarr's `429` code and Jackett's `900` code become `unavailable`, and `Retry-After` is dropped. The fix is to check the HTTP status first, as the *arrs do (§4.3). Prowlarr's `410 Indexer is disabled` also lands in `unavailable`, which is acceptable.
- **`Fetch` rejects every `.torrent`**: `root(raw)` of bencoded bytes is `""`, so the answer is "not an NZB".
- **Redirects to `magnet:` fail.** Go's `http.Client` follows a 301/302 by default, and a `magnet:` `Location` fails with an unsupported-scheme error, reported as "cannot reach the indexer". A torrent Fetch needs `CheckRedirect` to stop on a `magnet:` location and return it as a magnet payload, as Radarr does by hand.
- **Jackett's download errors are all 404**, which `Fetch` maps to `not_found` ("no longer has this release"). For Jackett that may just be a tracker hiccup, so treat it as a soft failure rather than a reason to blocklist.
- **Blocklist matching** ([blocklist.go][k-block]) uses the usenet rule (same title, publish date ±2 min, size ±2 MB across indexers) and `guid` per indexer. For torrents the *arrs use the infohash, else same title and same indexer (§5.2), because torrent `pubDate` is the upload time on each tracker, or "now". The `blocklist` table has no infohash column.
- **The settings fields** of the newznab manifest fit, with one twist: `api_requests_per_day` and `grabs_per_day` duplicate Prowlarr's own Query and Grab Limits. A Torznab plugin needs per-indexer **minimum seeders**, and seed ratio and seed time if seed goals live on the Indexer, as in the *arrs.

---

## 7. Recommendations for the Kestrel spec

1. **Torznab as its own adapter that shares the Newznab code.** Move `searchParams`, `capsDoc`, `itemEl`/`release()`, the transport and the error mapping into a shared internal package, or export them from `newznab`. A `torznab` adapter adds the torrent attributes and its own `Fetch`. It declares `protocols: torrent`. On Test it rejects a feed whose enclosures are `application/x-nzb` ("this is a Newznab indexer"), as Radarr does.
2. **Extend `indexer.v1` additively:**
   - `Release` gains `Protocol`, `InfoHash`, `MagnetURL`, `Seeders *int`, `Peers *int`, `DownloadFactor`, `UploadFactor`, `MinRatio`, `MinSeedTime` and `Tags`.
   - `Fetch` returns `{Kind, Data, InfoHash}`, where Kind is the `download_client.v1` payload kind.
   - The Torznab adapter computes the v1 info hash from the `.torrent` bytes, as SHA-1 of the bencoded `info` value. That needs a small bencode reader, the only genuinely new parsing.
   - The *arrs try the magnet first. For Kestrel, prefer the `.torrent` file when both exist: the hash is known at once, qBittorrent doesn't have to fetch metadata, and passkeys stay out of client-visible magnets. Use the magnet when it is all there is.
3. **Errors:** check HTTP 429 before the body code, and map it to `rate_limited` with `Retry-After`. Map Prowlarr's body code `429` to `rate_limited` too, with `Limit` `grab` on `/download` and `search` otherwise. This fixes the Newznab adapter as well. Treat an empty page from Prowlarr as "no results, unconfirmed".
4. **Paging:** assume one page. Keep the short-page stop, and don't rely on `total`.
5. **Identity:** add `infohash` to the Blocklist and to the "already grabbed" check.
   - A candidate with an infohash is blocked by a row with the same hash.
   - A candidate without one is blocked by the same title on the same Indexer.
   - At Grab time, after computing the hash, check again.
   - Don't apply the usenet date/size rule to torrents.
   - Don't try to merge the same content across private trackers: hashes differ by design.
6. **Seeding inputs:** keep `minimumratio` and `minimumseedtime` from the feed. Use them as the minimum seed goal for that Grab, so Kestrel removes the torrent only once the larger of the tracker's requirement and the user's goal is met. The *arrs skip this and rely on users typing it in.

[j-readme]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/README.md
[j-page]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/src/Jackett.Common/Models/ResultPage.cs
[j-results]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/src/Jackett.Server/Controllers/ResultsController.cs
[j-dl]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/src/Jackett.Server/Controllers/DownloadController.cs
[j-base]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/src/Jackett.Common/Indexers/BaseIndexer.cs
[j-caps]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/src/Jackett.Common/Models/TorznabCapabilities.cs
[j-server]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/src/Jackett.Server/Services/ServerService.cs
[p-ctl]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/Prowlarr.Api.V1/Indexers/NewznabController.cs
[p-res]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/IndexerSearch/NewznabResults.cs
[p-caps]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/IndexerCapabilities.cs
[p-search]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/IndexerSearch/ReleaseSearchService.cs
[p-http]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/HttpIndexerBase.cs
[p-basesettings]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/IndexerBaseSettings.cs
[p-torrentsettings]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/IndexerTorrentBaseSettings.cs
[p-limits]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/IndexerLimitService.cs
[p-cardigann]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/Definitions/Cardigann/CardigannParser.cs
[p-flags]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/IndexerFlag.cs
[p-radarrapp]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Applications/Radarr/Radarr.cs
[r-torznab]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/Torznab/Torznab.cs
[r-tzsettings]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/Torznab/TorznabSettings.cs
[r-tzp]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/Torznab/TorznabRssParser.cs
[r-rss]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/RssParser.cs
[r-capsmodel]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/Newznab/NewznabCapabilities.cs
[r-req]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/Newznab/NewznabRequestGenerator.cs
[r-http]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/HttpIndexerBase.cs
[r-httpclient]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Common/Http/HttpClient.cs
[r-idxbase]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/IndexerBase.cs
[r-idxdefaults]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/IndexerDefaults.cs
[r-seedspec]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/DecisionEngine/Specifications/TorrentSeedingSpecification.cs
[r-reqflags]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/DecisionEngine/Specifications/RequiredIndexerFlagsSpecification.cs
[r-seedcrit]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/SeedCriteriaSettings.cs
[r-seedcfg]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/SeedConfigProvider.cs
[r-config]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Configuration/ConfigService.cs
[r-tcb]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/TorrentClientBase.cs
[r-tfir]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/MediaFiles/TorrentInfo/TorrentFileInfoReader.cs
[r-blocklist]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Blocklisting/BlocklistService.cs
[r-cmp]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Parser/ReleaseComparer.cs
[r-already]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/DecisionEngine/Specifications/AlreadyImportedSpecification.cs
[r-ddc]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/DecisionEngine/DownloadDecisionComparer.cs
[r-mig1]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Datastore/Migration/001_initial_setup.cs
[r-delay]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Profiles/Delay/DelayProfile.cs
[s-tzp]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Indexers/Torznab/TorznabRssParser.cs
[s-seedcrit]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Indexers/SeedCriteriaSettings.cs
[s-tcb]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/TorrentClientBase.cs
[s-ddc]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/DecisionEngine/DownloadDecisionComparer.cs
[k-nz]: https://github.com/hyprsh/kestrel/blob/77139de70ea256caa333d7d279a136fe7c949c54/internal/plugin/adapters/newznab/newznab.go
[k-idx]: https://github.com/hyprsh/kestrel/blob/77139de70ea256caa333d7d279a136fe7c949c54/internal/plugin/indexer/v1/indexer.go
[k-host]: https://github.com/hyprsh/kestrel/blob/77139de70ea256caa333d7d279a136fe7c949c54/internal/indexers/indexers.go
[k-block]: https://github.com/hyprsh/kestrel/blob/77139de70ea256caa333d7d279a136fe7c949c54/internal/acquire/blocklist.go
[k-flags]: https://github.com/hyprsh/kestrel/blob/77139de70ea256caa333d7d279a136fe7c949c54/internal/scoring/spec.go
