# Built-in tracker definitions instead of Prowlarr

Research for [#536](https://github.com/hyprsh/kestrel/issues/536), part of the torrent map [#523](https://github.com/hyprsh/kestrel/issues/523). Question: could Kestrel search torrent trackers itself, as Prowlarr does, instead of asking a Torznab endpoint that Prowlarr or Jackett serves? What would it cost?

Researched 2026-12-02. Sources, pinned where they are code:

- **Prowlarr/Indexers**, master `6cc94f6` ([repo][idx], [README][idx-readme], [VERSIONS][idx-versions], [definitions/v11][idx-v11]). Churn figures come from a clone of its full history.
- **Prowlarr**, develop `7f0f5c6`: the Cardigann engine in [`Indexers/Definitions/Cardigann/`][pr-card], the [definition updater][pr-upd], the [FlareSolverr proxy][pr-fs] and [Cloudflare detection][pr-cf], [LICENSE][pr-lic].
- **Jackett**, master `8edfa0d`: [LICENSE][jk-lic], [README][jk-readme], [Definitions/][jk-defs].
- **FlareSolverr** [README][fs].
- **Go implementations:** [cardigann/cardigann][cg] (last commit `4ad57c5`, 2020-04-26) and [Kcchouette/cardigann-go][cgo] (`0a3cd68`, 2026-11-05).
- **UNIT3D** [Torrent API docs][u3d].
- **FSF** [GPL FAQ][faq] and the [GPLv2 text][jk-lic] (§9).
- **Kestrel**: `internal/scoring/snapshot.go`, `internal/scoring/trashsync/`, `internal/jobs/loops.go`, ADR 0006.

Glossary terms are capitalised (Indexer, Release, TRaSH update). "Definition" means one Cardigann YAML file describing one tracker. "Tracker" means the site; once it is configured in Kestrel it would be an Indexer.

This is not legal advice. §3 reads the licence texts and the FSF's own FAQ, and it marks the points that stay uncertain.

---

## 1. How Cardigann definitions work

### 1.1 The format

Cardigann started as a Go proxy ([cardigann/cardigann][cg], MIT) that turned YAML site descriptions into Torznab feeds. Jackett adopted the format, and Prowlarr syncs Jackett's definitions ([README][idx-readme], "Definitions from Jackett"). One file describes one tracker:

- **Metadata:** `id`, `name`, `type` (`public`, `semi-private`, `private`), `language`, `encoding`, `links` (current domains) and `legacylinks` (retired ones), and an optional `requestDelay`. Example: [1337x.yml][jk-1337x].
- **`caps`:** `categorymappings` from site category ids to Newznab categories, and `modes` listing which search parameters the site accepts (`q`, `season`, `ep`, `imdbid`, `tmdbid`, `tvdbid`, …).
- **`settings`:** the fields the user fills in (`username`, `password`, `cookie`, `apikey`, checkboxes, selects), plus `info_*` hints such as `info_flaresolverr` and `info_cookie` ([v10 notes][idx-readme]).
- **`login`:** how to get a session (§1.2).
- **`search`:** one or more `paths`, each with `inputs` (query parameters) and a `response.type` of `html` (the default), `json` or `xml`. A `rows` selector finds the result rows, and `fields` maps each field (`title`, `download`, `size`, `seeders`, `date`, `imdbid`, `downloadvolumefactor` for freeleech, `minimumratio`, …) to a selector plus a chain of `filters`.
- **Templating:** every string can contain Go `text/template` expressions (`{{ .Keywords }}`, `{{ .Config.apikey }}`, `{{ if .Result.x }}…{{ end }}`). Prowlarr re-implements this subset in C# ([CardigannBase.cs][pr-base] `ApplyGoTemplateText`). Date filters take Go time layouts: Prowlarr calls `DateTimeUtil.ParseDateTimeGoLang` ([CardigannBase.cs][pr-base], `dateparse`). These are leftovers of Cardigann's Go origin, and a Go engine gets them almost for free.
- **Filters:** about 30 of them (`re_replace`, `regexp`, `replace`, `split`, `dateparse`, `timeago`, `fuzzytime`, `querystring`, `urldecode`, `htmldecode`, `diacritics`, `validate`, …), listed in [CardigannBase.cs][pr-base] `ApplyFilters`.

Prowlarr's schema is versioned. v11 is the active version and holds all 582 live definitions, and v12 holds two ([README][idx-readme], [VERSIONS][idx-versions]). Prowlarr asks for v12 and falls back to a lower version when a file has no v12 copy ([IndexerDefinitionUpdateService.cs][pr-upd] l.33).

### 1.2 Login flows and cookies

Prowlarr's request generator implements five login methods ([CardigannRequestGenerator.cs][pr-req] l.202–590):

| `login.method` | What happens | Definitions in v11 |
|---|---|---|
| `get` | GET a URL with the inputs as query parameters. This is mostly the API trackers, which "log in" by testing the API key. | 154 |
| `cookie` | The user pastes a browser cookie, usually because the site has a reCAPTCHA or 2FA. | 140 |
| `form` | Load the login page, find the `<form>`, fill in the inputs and any `selectorinputs` scraped from the page, then submit. Simple image captchas are shown to the user during setup. | 124 |
| `post` | POST the inputs straight to a path. | 83 |
| `oneurl` | One URL carries the credentials. | 0 in v11 |
| none | Public sites. | 80 |

(Counts from parsing every file in [definitions/v11][idx-v11]; one file has a templated method.) After a login, Prowlarr keeps the session cookies for 30 days (`CookiesUpdater(…, DateTime.Now.AddDays(30))`, same file). `login.error` selectors turn a site's error message into a readable failure, and `login.test` names a page plus a selector that only appears when logged in, such as `a[href="logout.php"]`. A typical form login with an image captcha is [3dtorrents.yml][idx-3dt].

### 1.3 Scraping

Of the 582 v11 definitions, 406 scrape HTML, 148 read a JSON API and 28 read XML/RSS (from `search.paths[].response.type`). By type, 284 private trackers scrape HTML and 141 private trackers use JSON. The HTML selectors rely on jQuery extensions: `:contains(` appears in 341 files, `:has(` in 338 and `:root` in 137. The Go selector library `andybalholm/cascadia` supports these, including `[attr!=v]` ([parser.go][cascadia]). Regexes are .NET regexes, and 7 files use lookaround. That rules out Go's RE2 `regexp`, but Kestrel already uses `dlclark/regexp2` for this reason (ADR 0006).

### 1.4 Cloudflare and FlareSolverr

Neither Jackett nor Prowlarr solves Cloudflare challenges. Both hand them to **FlareSolverr**, a separate Python service that drives a real Chrome through Selenium and undetected-chromedriver. It solves the challenge and returns the cookies and user agent ([FlareSolverr README][fs]; [Jackett README][jk-readme] "Configuring FlareSolverr"). Prowlarr's proxy first sends the request normally. If the response looks like Cloudflare or DDoS-Guard (`Server: cloudflare`, a "Just a moment..." title, `error code: 1020`, [CloudFlareDetectionService.cs][pr-cf]), it asks FlareSolverr with `request.get` or `request.post`, injects the returned cookies, caches the user agent per host, and sends the request again ([FlareSolverr.cs][pr-fs]). FlareSolverr notes that each request launches a browser and uses a lot of memory ([README][fs]).

56 v11 definitions carry the `info_flaresolverr` hint: 23 public, 14 semi-private and 19 private. For Kestrel, Cloudflare support would mean the same thing: an optional FlareSolverr URL, detecting the challenge and retrying with the returned cookies. Kestrel cannot solve the challenges itself without bundling a browser.

### 1.5 How often definitions change

Over the twelve months from 2025-12-01 to 2026-12-02:

- **Prowlarr/Indexers** had 20–35 commits a month (308 in total). 271 of them are the automated daily "jackett indexers as of …" sync ([commit log][idx-commits]). In each of the last six months, **85–118 distinct v11 files changed**, out of 582, so about one in six. Over the year, 607 file paths changed, 186 definitions were added and 123 deleted.
- **Jackett's `Definitions/`** had 127–196 commits a month, about 165 on average ([commit log][jk-commits]), touching 613 file paths. One maintainer wrote about 1,500 of those roughly 2,000 commits.
- Typical commit subjects: "new domains", "bump domain", "new cat", "new selectors", "update login test", "switch to cookie method because of recaptcha", "removed" ([commit log][jk-commits]).

Definitions break and get fixed continuously, mostly when sites change domains, categories or HTML. A copy bundled with a Kestrel release would be stale for about one in six trackers within a month, so definitions have to update outside Kestrel's release cycle.

Prowlarr itself does not bundle them. A daily task (`Interval = 24 * 60`, [TaskManager.cs][pr-task] l.105) downloads `https://indexers.prowlarr.com/master/12/package.zip` into the app-data folder ([IndexerDefinitionUpdateService.cs][pr-upd] l.314). Prowlarr also keeps a hard-coded blocklist of definition ids (l.36–56) and supports a `Definitions/Custom` folder for user files.

## 2. What each project carries besides YAML

Prowlarr does not handle every tracker through Cardigann. Its [`Indexers/Definitions/`][pr-defs] folder holds about 60 native C# indexers, among them PassThePopcorn, BroadcasTheNet, HDBits, AnimeBytes, IPTorrents, TorrentDay, FileList, Gazelle, AvistaZ, BeyondHD, RuTracker and a native `UNIT3D/` base. Several of the best-known private trackers need code, not YAML.

The Cardigann engine itself is about 3,550 lines of C# ([Cardigann/][pr-card]: request generator 1,235, base and filters 936, parser 732, the rest small), plus the FlareSolverr proxy (308 lines) and the definition updater.

## 3. Licensing

### 3.1 Prowlarr/Indexers: no licence

The repository has **no LICENSE or COPYING file**, and the [README][idx-readme] and CONTRIBUTING say nothing about licensing (checked by listing every tracked file and searching both documents). The GitHub API reports `license: null`. No definition file carries a licence header. On 2026-10-11 someone asked for an explicit licence for the definitions ([Prowlarr/Indexers#1087][idx-1087]). A bot closed the issue as "not planned" ten seconds later for not using the template. The reporter then filled in the template, but the issue was never reopened and no maintainer replied.

What this means:

- With no licence, the default is all rights reserved. Prowlarr's main repository is GPL-3.0 ([LICENSE][pr-lic]), but that licence covers the Prowlarr repository, not this one.
- Comparing file names, 581 of the 582 v11 definitions also exist in Jackett. Only `brasiltracker.yml` is Prowlarr-only, and Jackett has 6 that Prowlarr lacks. Prowlarr's copies are Jackett's definitions run through its own sync script with modifications ([README][idx-readme]). As derivatives of GPL-licensed files they would have to stay under the GPL, so in practice they are Jackett's terms plus unstated Prowlarr edits. The repository itself states none of this.
- **Bundling Prowlarr/Indexers into Kestrel: not advisable.** There is no stated grant to rely on.

### 3.2 Jackett: the GPL-2.0 text, version not stated

Jackett's [LICENSE][jk-lic] is the verbatim GPL **version 2** text. The [README][jk-readme] "License and Credits" section names no licence or version, there is no "version 2 only" or "or any later version" notice anywhere, and the definition files have no headers. GitHub reports `GPL-2.0`, which is the deprecated SPDX id for "version 2, intent unspecified", not `GPL-2.0-only`.

- GPL-2.0-only code cannot be combined with GPL-3.0 code: "the two licenses are not compatible" ([FSF FAQ #v2v3Compatibility][faq-v2v3]). GPLv2-or-later can, because GPLv3 is one of the versions it permits (same entry).
- GPLv2 §9 says: "If the Program does not specify a version number of this License, you may choose any version ever published by the Free Software Foundation" ([LICENSE][jk-lic] l.246–248). On that reading, a recipient may take Jackett's definitions under GPLv3.
- Against that, the FSF warns that "just putting a copy of the GNU GPL in a file in your repository does not explicitly state that the code in the same repository may be used under the GNU GPL" ([FSF FAQ #LicenseCopyOnly][faq-copy]). Nor does it fix which version the authors intended.

**Bundling Jackett's definitions into a GPL-3.0-only Kestrel** is probably allowed under §9, but it rests on an inference that Jackett has never stated. Doing it cleanly would take a written statement from Jackett's maintainers that the definitions are "GPL-2.0-or-later" or GPL-3.0-compatible. Embedding them with `go:embed` makes them part of the distributed binary, so the compatibility question cannot be avoided. Whether YAML data files embedded in a binary count as "mere aggregation" is the kind of line the FSF says courts decide ([FSF FAQ #MereAggregation][faq-agg]).

### 3.3 Fetching at runtime instead of bundling

If Kestrel ships **no definitions** and downloads them at runtime onto the user's machine, as Prowlarr does from its own CDN, Kestrel never distributes them. The GPL governs distribution, so the compatibility question does not arise for Kestrel's releases. cardigann-go takes exactly this position: it "does **not** vendor or redistribute Cardigann indexer definitions" and fetches Prowlarr/Indexers tarballs from `codeload.github.com` "only cached locally for the end user" ([README][cgo], [defs/fetcher.go][cgo-fetch]). A first run would then need network access before any tracker works. That is unlike TRaSH, where Kestrel can bundle a snapshot (§5).

Which source to fetch from:

- **Jackett [`src/Jackett.Common/Definitions/`][jk-defs]** (raw files on GitHub): it at least ships a licence file, it is the upstream, and it is updated first.
- **Prowlarr/Indexers `definitions/v11`**: one day behind Jackett, with Prowlarr's schema changes, unlicensed.
- **`indexers.prowlarr.com`**: Prowlarr's own CDN. Using it from a third-party app has no stated permission and could be blocked.

### 3.4 Porting the engine

Prowlarr's Cardigann engine is GPL-3.0 ([LICENSE][pr-lic]). Kestrel could port it to Go with attribution and a recorded upstream commit, just as ADR 0006 did for Radarr's and Sonarr's parsers. Writing the engine from scratch against the format is also possible: the format is a de facto interface, and cardigann-go did that. Either way, the engine code raises no licence problem. Only the definitions do.

## 4. Existing Go implementations

| Project | Licence | State | Notes |
|---|---|---|---|
| [cardigann/cardigann][cg] | MIT | Dead. Last commit 2020-04-26, and the README asks for maintainers. | The original Go engine, about 5,400 lines outside `vendor/`, with 58 bundled definitions in an old schema. It predates Jackett's and Prowlarr's v2–v11 extensions (JSON responses, multiple paths, `selectorinputs`, new filters), so its schema is far behind. |
| [Kcchouette/cardigann-go][cgo] | LGPL-3.0 (LICENSE text; GitHub shows NOASSERTION) | New: created 2026-07-28, last commit 2026-11-05, 69 commits, 1 star, one author. | A library with `definition`, `engine`, `login` (form, cookie and get), `selector` (goquery/cascadia for HTML, gjson for JSON, etree for XML), `template` (21 filters), `defs` (fetches Prowlarr/Indexers tarballs) and `torznab`. It has about 5,500 lines of Go plus 11,350 lines of tests. It uses Go's RE2 `regexp`, so the 7 definitions with lookaround fail. It has no FlareSolverr support and no captcha handling. |

LGPL-3.0 can be linked from GPL-3.0 code. cardigann-go is still too young, with one maintainer and no users to speak of, to be a dependency Kestrel's indexing rests on. It is a useful map of the work, and its size, around 5k lines plus tests for partial coverage, is a fair estimate of what Kestrel would build.

A search of GitHub for other Go projects found none. The repositories that matched "jackett language:go" or "torznab indexer language:go" are Jackett API clients, single-site scrapers and DHT crawlers (search on 2026-12-02). [Rackett][rackett] (Rust, GPL-2.0) and [jackettless][jackettless] (Python, GPL-2.0) run Jackett's definitions outside Jackett, and both chose GPL-2.0 to match.

## 5. Trackers with their own APIs

**UNIT3D** is an open-source private tracker codebase with a token-authenticated JSON API ([UNIT3D Torrent API][u3d]). Searches go to `GET /api/torrents/filter` with the token as `api_token` or `Authorization: Bearer`. The endpoint filters by `tmdbId`, `imdbId`, `tvdbId`, `seasonNumber`, `episodeNumber`, `categories[]`, `resolutions[]`, `free`, `name`, `perPage` and more, and each result carries `download_link`, `seeders`, `leechers`, size, the ids and the freeleech percentage ([aither-api.yml][idx-aither] shows the mapping). That is an id-based search API, close in spirit to Newznab's `t=movie&tmdbid=`.

How common it is among definitions:

- **84 of 444 private v11 definitions** (19%) call `api/torrents/filter`, so they are UNIT3D sites. They are mostly movie and TV trackers, and their header comments name UNIT3D versions 9.1–9.2.
- **37 more** call `api/v1/torrents` with a Bearer key. These are mostly Chinese-language trackers ([13city-api.yml][idx-13city] as an example).
- The other private API trackers are one-offs (`api.php`, `ajax.php` for Gazelle, and others), or native C# code in Prowlarr: PassThePopcorn, BroadcasTheNet, HDBits, AnimeBytes, BeyondHD, AvistaZ and FileList ([Definitions/][pr-defs]).
- 141 private definitions use JSON in all (§1.3), while 284 private trackers can only be scraped.

A **native UNIT3D adapter** is cheap. It needs one request shape, one response shape and a per-site base URL plus category mapping, and nothing to log in, scrape, refresh or solve. It reaches about a fifth of the private trackers, many of them in Kestrel's movie and TV niche. It shares no code with a Cardigann engine, and it has no licence question, since the API is documented and no definition data is copied. The catch is reach: popular public trackers and most older private trackers are HTML-only. Per-site category ids and domains would still be something the user enters, or a small table Kestrel maintains.

## 6. What Kestrel's TRaSH update suggests

Kestrel ships TRaSH's Custom Formats as a snapshot embedded with `go:embed` (`internal/scoring/snapshot.go`), together with TRaSH's MIT `LICENSE` and the source commit (`internal/scoring/trash/COMMIT`). A daily check (`internal/jobs/loops.go`) asks GitHub's API for the newest commit, downloads a tarball and loads it all-or-nothing (`internal/scoring/trashsync/github.go`, `trash.go`). A set that fails is rejected whole, the previous one stays, and the Log records it (GLOSSARY "TRaSH update").

The pattern carries over, with three differences:

1. **Licence.** TRaSH is MIT, so bundling is clean. Jackett's definitions are only probably GPLv3-compatible (§3.2), and Prowlarr's carry no licence (§3.1). A tracker update would most safely be fetch-only, with no bundled fallback. A first run would then need network access before any tracker works. It also turns "the update source is down or gone" from a degraded mode into an outage.
2. **Granularity.** A TRaSH update is one coherent set: re-score everything, then accept or reject the whole set. Definitions are about 580 independent files, and roughly 100 change each month. A broken update to one tracker must not hold back the others. Per-file updates fit better, and so does keeping the last version that worked per tracker, which Prowlarr does not do.
3. **Breakage arrives between releases, and Kestrel cannot see it.** Upstream fixes trackers daily, and Kestrel has no CI that tests 580 sites. A broken tracker would surface as a Kestrel bug report even when the fix is a one-line selector change upstream.

## 7. Cost and benefit

**What built-in Cardigann would cost Kestrel:**

- **Engine:** about 3.5k lines of C# to port (Prowlarr), or about 5k lines of Go plus tests to write (cardigann-go's size, for partial coverage). That covers templates, about 30 filters, HTML, JSON and XML selectors, five login methods, cookie persistence, captcha prompts during setup, per-site rate limits (`requestDelay`), category mapping and the settings each definition declares.
- **Cloudflare:** an optional FlareSolverr integration (detect the challenge, retry with cookies). Users with affected trackers still have to run FlareSolverr.
- **Definition updates:** a fetch-only per-file updater, schema-version tracking (Prowlarr moves the schema; v12 has already started) and a blocklist.
- **UI:** a dynamic settings form per definition. Kestrel's settings are declared today (ADR 0014 and 0022), and each tracker would bring its own fields, captchas and info hints.
- **Ongoing:** chasing schema changes in a format Kestrel does not control, and triaging "tracker X broken" reports that belong upstream. The format is maintained mostly by one Jackett maintainer, and Prowlarr re-syncs it.
- **Licence:** fetch-only because of §3, with an unanswered question if Kestrel ever wants to bundle.

**What it buys:** users without Prowlarr or Jackett get torrents from about 580 trackers out of the box. Yet Kestrel's target users are moving from Radarr and Sonarr, and they almost all run Prowlarr already. Prowlarr also adds what Kestrel would not rebuild: about 60 native indexers, FlareSolverr wiring, per-indexer stats and app sync. Built-in definitions would duplicate Prowlarr, not replace it.

**Recommendation:**

1. **Now: Torznab only.** Prowlarr and Jackett serve every tracker, the native ones included, through one protocol Kestrel already half-speaks, since Torznab is Newznab plus torrent attributes. This matches the starting proposal in #541. It costs nothing beyond the Torznab adapter the map already plans.
2. **Later, on request: a native UNIT3D adapter.** It is the cheapest direct path and reaches about a fifth of private trackers with no scraping, no licence question and no definition feed. Other API families (the `api/v1/torrents` group, PassThePopcorn, BroadcasTheNet, HDBits) can follow one at a time, each as its own adapter.
3. **Don't build a Cardigann engine.** The cost is a second product (an engine, a feed, FlareSolverr and a dynamic UI) that would chase a moving format. The definitions can't be bundled cleanly, and the result would only duplicate a tool the users already run. Revisit only if a real "no Prowlarr" audience appears. If one does, take cardigann-go's approach: fetch at runtime from Jackett's repository, bundle nothing, port the engine from Prowlarr with attribution (ADR 0006 precedent), and run regexes on `regexp2`.

[idx]: https://github.com/Prowlarr/Indexers/tree/6cc94f6e45c634dfd211719241c6d3fc7ae8ace9
[idx-readme]: https://github.com/Prowlarr/Indexers/blob/6cc94f6e45c634dfd211719241c6d3fc7ae8ace9/README.md
[idx-versions]: https://github.com/Prowlarr/Indexers/blob/6cc94f6e45c634dfd211719241c6d3fc7ae8ace9/VERSIONS
[idx-v11]: https://github.com/Prowlarr/Indexers/tree/6cc94f6e45c634dfd211719241c6d3fc7ae8ace9/definitions/v11
[idx-3dt]: https://github.com/Prowlarr/Indexers/blob/6cc94f6e45c634dfd211719241c6d3fc7ae8ace9/definitions/v11/3dtorrents.yml
[idx-aither]: https://github.com/Prowlarr/Indexers/blob/6cc94f6e45c634dfd211719241c6d3fc7ae8ace9/definitions/v11/aither-api.yml
[idx-13city]: https://github.com/Prowlarr/Indexers/blob/6cc94f6e45c634dfd211719241c6d3fc7ae8ace9/definitions/v11/13city-api.yml
[idx-commits]: https://github.com/Prowlarr/Indexers/commits/master
[idx-1087]: https://github.com/Prowlarr/Indexers/issues/1087
[pr-lic]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/LICENSE
[pr-card]: https://github.com/Prowlarr/Prowlarr/tree/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/Definitions/Cardigann
[pr-base]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/Definitions/Cardigann/CardigannBase.cs
[pr-req]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/Definitions/Cardigann/CardigannRequestGenerator.cs#L202-L590
[pr-upd]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/IndexerVersions/IndexerDefinitionUpdateService.cs
[pr-task]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Jobs/TaskManager.cs#L105
[pr-fs]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/IndexerProxies/FlareSolverr/FlareSolverr.cs
[pr-cf]: https://github.com/Prowlarr/Prowlarr/blob/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Http/CloudFlare/CloudFlareDetectionService.cs
[pr-defs]: https://github.com/Prowlarr/Prowlarr/tree/7f0f5c68177f075ed83d9347965f0187ea9f5a26/src/NzbDrone.Core/Indexers/Definitions
[jk-lic]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/LICENSE
[jk-readme]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/README.md
[jk-defs]: https://github.com/Jackett/Jackett/tree/8edfa0de3d05b4105790c61474572af41d7d8577/src/Jackett.Common/Definitions
[jk-1337x]: https://github.com/Jackett/Jackett/blob/8edfa0de3d05b4105790c61474572af41d7d8577/src/Jackett.Common/Definitions/1337x.yml
[jk-commits]: https://github.com/Jackett/Jackett/commits/master/src/Jackett.Common/Definitions
[fs]: https://github.com/FlareSolverr/FlareSolverr/blob/master/README.md
[cg]: https://github.com/cardigann/cardigann/tree/4ad57c5e08e96f86bf08e5f97db40f458a29e119
[cgo]: https://github.com/Kcchouette/cardigann-go/tree/0a3cd6896827e6cb49f00e59e11f984486caccac
[cgo-fetch]: https://github.com/Kcchouette/cardigann-go/blob/0a3cd6896827e6cb49f00e59e11f984486caccac/defs/fetcher.go
[cascadia]: https://github.com/andybalholm/cascadia/blob/master/parser.go
[rackett]: https://github.com/Vladimir-0001/rackett
[jackettless]: https://github.com/gusperroni/jackettless
[u3d]: https://hdinnovations.github.io/UNIT3D/torrent_api.html
[faq]: https://www.gnu.org/licenses/gpl-faq.html
[faq-v2v3]: https://www.gnu.org/licenses/gpl-faq.html#v2v3Compatibility
[faq-copy]: https://www.gnu.org/licenses/gpl-faq.html#LicenseCopyOnly
[faq-agg]: https://www.gnu.org/licenses/gpl-faq.html#MereAggregation
