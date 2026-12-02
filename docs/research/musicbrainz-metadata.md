# MusicBrainz as Music's metadata source

Answers hyprsh/kestrel issue #525 (map #71). Short answer: yes. MusicBrainz can be Music's primary metadata source, called directly from Kestrel behind its own cache. The core data (Artists, release groups, releases, mediums, tracks, recordings) is CC0, so caching and storing it carries no obligation. The public API allows one request per second per IP address with a descriptive User-Agent, which is enough for a household. A self-hosted mirror isn't worth it at that scale. The two things Kestrel must treat with care are the supplementary data (tags, genres, ratings, annotations are CC BY-NC-SA, not CC0) and cover art (not a MusicBrainz dataset, served by the Cover Art Archive "at your own risk"). The model maps well: Artist, then release group (Album), then release (Pressing), then medium, then track, which points at a recording. Deezer would add artwork and a second release-date signal, but its terms forbid exactly what a Kestrel cache does (a local copy and a content database), and access is by approval. Don't build on it in v1.

## Sources

- **MusicBrainz documentation**, read as wikitext through the MediaWiki API of `wiki.musicbrainz.org` (the `musicbrainz.org/doc` mirror serves a browser check to plain fetches). Each is cited as `mb:<page>` with the revision read:
  - `mb:API` = MusicBrainz API, rev 79405 (2026-08-04). https://musicbrainz.org/doc/MusicBrainz_API
  - `mb:API/FAQ` = rev 78910. https://musicbrainz.org/doc/MusicBrainz_API/FAQ
  - `mb:API/Rate_Limiting` = rev 78895 (2025-12-07). https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting
  - `mb:API/Search` = rev 78397. https://musicbrainz.org/doc/MusicBrainz_API/Search
  - `mb:Database` = MusicBrainz Database, rev 78416. https://musicbrainz.org/doc/MusicBrainz_Database
  - `mb:Data_License` = About/Data License, rev 68951 (2015). https://musicbrainz.org/doc/About/Data_License
  - `mb:Download` = MusicBrainz Database/Download, rev 77812. https://musicbrainz.org/doc/MusicBrainz_Database/Download
  - `mb:Schema` = MusicBrainz Database/Schema, rev 79273 (schema v31). https://musicbrainz.org/doc/MusicBrainz_Database/Schema
  - `mb:Live_Data_Feed` = rev 76326. https://musicbrainz.org/doc/Live_Data_Feed
  - Entity pages: Release Group (rev 76250), Release Group/Type (rev 78782), Release (rev 78324), Medium (rev 74226), Track (rev 74104), Recording (rev 76395), Artist (rev 76977), Release/Date (rev 75296), under `https://musicbrainz.org/doc/<Page>`.
- **Cover Art Archive:** `mb:CAA` = https://musicbrainz.org/doc/Cover_Art_Archive (rev 77786) and `mb:CAA/API` = https://musicbrainz.org/doc/Cover_Art_Archive/API (rev 77795).
- **Mirror:** `mb-docker` = the README of https://github.com/metabrainz/musicbrainz-docker (`master`, read 2026-12-02).
- **Deezer:** `dz:terms` = https://developers.deezer.com/termsofuse ("Last updated: 27 October 2026"), `dz:guidelines` = https://developers.deezer.com/guidelines, and the public API at `api.deezer.com`, probed with plain GETs (nothing logged in).
- **Live probes** (2026-12-02): one browse request to `musicbrainz.org/ws/2/` with a descriptive User-Agent, and one request to the Cover Art Archive. Only the response headers and shape were looked at.
- Not checked: the MetaBrainz commercial-plan terms (`metabrainz.org/supporters/account-type`), which define "commercial" and which Kestrel, as a free GPLv3 tool, doesn't expect to hit; Deezer's API reference pages (they need a login on the developer site, so object fields below come from live responses); the MusicBrainz style guidelines for releases. Domain words follow `GLOSSARY.md`; ADRs 0002 and 0011 were read for context, and the Lidarr/HolyArrs research (#524) is not repeated.

## 1. Rate limits, User-Agent and a mirror

**Limits (`mb:API`, `mb:API/Rate_Limiting`).**
- The API root is `https://musicbrainz.org/ws/2/`, with JSON by `fmt=json` or `Accept: application/json` (`mb:API`). No API key is needed (`mb:API/FAQ`).
- "All users of the API must ensure that each of their client applications never make more than ONE call per second"; exceeding it can get the IP address blocked (`mb:API`).
- The throttle works on three checks in order: User-Agent, source IP, then global. The IP rule is "on average 1 request per second", and when the rate is too high *all* requests from that IP are declined with 503 until it drops, not a share of them. The global cap is 300 requests per second. MusicBrainz "may change the blocking/throttling rules at any time" (`mb:API/Rate_Limiting`).
- A household sits behind one IP, so the limit is per install, and a single in-process limiter at 1 request/s is enough. The wiki gives no Retry-After or limit headers. A live response did carry `x-ratelimit-limit`, `-remaining` and `-reset` headers, but no page documents them, so don't rely on them.

**User-Agent (`mb:API/Rate_Limiting`).**
- Every request needs a User-Agent with "enough information ... for us to contact the application maintainers", in the form `Application name/<version> ( contact-url )` or with a contact email. A blank User-Agent, or a bare `Java` or `Python-urllib`, counts as anonymous and is throttled.
- Kestrel is open source with many installs, so the contact should be the project's public URL, not a user's address. That is a design point for the ADR: one fixed `Kestrel/<version> ( <project-url> )` for every install.

**Good-citizen rules that touch the design (`mb:API/Rate_Limiting`).**
- Don't wake up at a fixed time of day (they name 03:00). Spread background calls at random intervals through the day. Kestrel's refresh schedule must jitter.
- "If you want your application to poll MusicBrainz to see if some metadata has changed, *please don't do this*." There is no change feed over the API. The practical reading is that Kestrel refreshes a followed Artist on a slow timer, not on a tight poll.

**Paging and request shapes (`mb:API`).**
- Three request kinds per entity: lookup by MBID, browse by a linked MBID, and search (Lucene, `limit` 1-100, default 25) (`mb:API`, `mb:API/Search`). Search is the only way in without an MBID.
- A lookup's `inc=` returns at most 25 linked entities, ordered by gid, so a long discography needs a browse. Browse takes `limit` up to 100 and `offset`, and can filter release groups by `type` (for example `type=album|ep`) and releases by `type` and `status` (`mb:API`, "Browse"). A browse of releases stops at about 500 tracks per page, so the page can hold fewer than `limit` releases, and the next `offset` must advance by the number returned.
- Live check: `release-group?artist=<mbid>&type=album&fmt=json&limit=2` returned `release-groups[]` with `primary-type`, `secondary-types[]` and `first-release-date`, plus `release-group-count`.

**Cost at household scale (my arithmetic from the rules above).**
- Adding an Artist: one search, one lookup, then about `ceil(release groups / 100)` browse requests for the Albums, so a few seconds.
- Importing or monitoring an Album: one release lookup with `inc=recordings+media+artist-credits` for the chosen Pressing (the parameters are in `mb:API` "Subqueries"). Choosing the Pressing needs a browse of the group's releases first, because release lists by group are capped at 25 per lookup.
- Refreshing 100 followed Artists once a day is about 100 to 300 requests, or 2 to 5 minutes of one-per-second budget. That is far below what the limit allows, so a Kestrel-side cache plus jitter is all that's needed.
- Adopting an existing library is the heavy case: one search per Artist folder plus one browse per match, and then per-Album lookups. A library of a few thousand Albums would take an hour or two at 1 request/s. Run it as a throttled background job and cache everything.

**Self-hosted mirror: not worth it at this scale.**
- The mirror (`mb-docker`) needs 16 GB RAM and 350 GB disk with indexed search, or 4 GB and 100 GB without. Building the Solr search indexes "is known to take 4½ hours with 16 CPU threads and 16 GB RAM", or downloading pre-built ones is 60 GB. The search indexes are not part of replication and must be rebuilt regularly; live index update for a mirror "is **not stable** yet".
- Replication needs a MetaBrainz access token and runs from hourly packets (`mb:Live_Data_Feed`). Non-commercial users get a free token. MetaBrainz "do not offer hosting services".
- A household's load is minutes of API time per day. A mirror would be hundreds of gigabytes of Postgres and Solr kept running to avoid a limit Kestrel doesn't reach. It is a sensible advanced option (the API root can be a setting, as ADR 0002's sources are), but it should not be a v1 requirement or a default.
- Lidarr's own project ran a rate-limited proxy over a mirror and had it fail for weeks in 2025 (#524's research); that's a reason to keep the direct path, not to copy it.

## 2. Licences

| Data | Licence | Source |
|---|---|---|
| Core data: areas, artists, events, genres, instruments, labels, mediums, places, recordings, release groups, releases, series, works, relationships, URLs, CD stubs | CC0 (public domain) | `mb:Database` ("Data overview", "License"), `mb:Data_License` |
| Supplementary data: annotations, tags (including genre associations), ratings, derived statistics, search indexes, edit history, non-personal editor data | CC BY-NC-SA 3.0 | `mb:Database`, `mb:Data_License` |
| Live Data Feed replication packets | CC BY-NC-SA 3.0 | `mb:Data_License`, `mb:Live_Data_Feed` |
| Data dump files `mbdump.tar.bz2` and `mbdump-cdstubs.tar.bz2` | CC0 | `mb:Download` ("Licenses") |
| Dump files `mbdump-derived` (annotations, ratings, tags, search indexes), `-cover-art-archive`, `-edit`, `-editor`, `-event-art-archive`, `-stats` | CC BY-NC-SA 3.0 | `mb:Download` |
| MusicBrainz Server code | GPLv2 | `mb:Data_License` |
| The documentation itself | CC BY-NC-SA 3.0 | `mb:Data_License` |

- **What this lets Kestrel cache.** Everything in the core list, indefinitely, with no attribution duty. That covers the entities Kestrel needs. The MBID is the join key to everything else.
- **Genres and tags are supplementary.** The Database page says genres on entities come from user tags, so `inc=genres` and `inc=tags` return CC BY-NC-SA data (`mb:Database`, `mb:Download` on `mbdump-derived`: "you will certainly need this if you want genre data, since the association of genres with entities is done via user tags"). The *genre* entity (name, MBID) is core. For a free, non-commercial household tool the NC term isn't a barrier, but the ShareAlike and credit duties apply to any stored or published copy, and the term stops anyone building a commercial product on top. Genre tags in files are a tagging-scheme question for the tags and naming ticket, so the safest default is to leave tags and genres out of the cached model unless the tagging design needs them. If included, they get attributed to MusicBrainz and kept in separate fields so they can be dropped.
- **The NC term and a GPLv3 project.** CC BY-NC-SA is not compatible with GPL code, but no CC-licensed *data* gets compiled into Kestrel's source, so the data and the code licences don't meet. Kestrel stores supplementary data at run time on a user's disk. That is a reading, not legal advice, and it is a reason to avoid shipping any supplementary data in the repository or the image.
- **Commercial use.** The Database and API FAQ pages say non-commercial use is free and point commercial use at MetaBrainz's plans (`mb:Database`, `mb:API/FAQ`). MetaBrainz "does not charge for access to the data" for the CC0 core, but asks commercial users for support (`mb:Live_Data_Feed`). Kestrel as a free self-hosted tool sits on the free side; a hosted paid service built on it would not.
- **Cover Art Archive (`mb:CAA`).** It "is a cooperation between the Internet Archive and MusicBrainz", stored on the Internet Archive's servers. The MusicBrainz data licence page says "The MusicBrainz dataset does not contain cover art" (`mb:Data_License`). The CAA page's policy is that the covers "are being collected for archival purposes ... Use the images at your own risk", with the Internet Archive's terms applying and a request to "be respectful of the rights of the artists and labels". The images carry no free licence, so they are the rightsholders' works. Kestrel can fetch and show cover art in a household library like any music player, but it shouldn't be redistributed or published, and nothing in the docs grants a cache licence. In practice: keep covers in the user's own data folder, never in the repo, never re-served to other people. The `mbdump-cover-art-archive` dump (CC BY-NC-SA) carries only the links between MusicBrainz and the images, not the images (`mb:Download`).
- **Nothing in the docs names data Kestrel may not cache.** The restrictions found are the CC BY-NC-SA terms on supplementary data, the CAA's "own risk" policy, and the request to space out and not poll.

## 3. Cover Art Archive access

- All art goes through `coverartarchive.org` (`mb:CAA/API`). Useful endpoints: `/release/{mbid}` (JSON listing), `/release/{mbid}/front` and `/back` (307 redirect to the image), `/release/{mbid}/{id}-(250|500|1200)` for thumbnails, and `/release-group/{mbid}` (JSON listing from the release the community chose for the group; 404 if none is chosen).
- Every endpoint documents `503` "if the user has exceeded their rate limit", but the page states no figure. Keep CAA calls inside the same 1 request/s queue to be safe. A live request returned a redirect to the Internet Archive's storage, so the image bytes come from `archive.org`, not MusicBrainz.
- Release-group art is the cheapest route to one image per Album (one request, no Pressing needed). `front` can 404 when nobody has chosen a front image, so Kestrel needs a no-art state.

## 4. How the model maps to what Kestrel tracks

| MusicBrainz | What it is | Kestrel's term |
|---|---|---|
| Artist (`artist`) | "a musician, group of musicians, or other music professional"; has name, sort name, type (person, group, orchestra, choir, character, other), area, MBID (`mb:Artist`) | **Artist**: followed, monitored, one root-folder directory |
| Release group (`release-group`) | "an abstract 'album' (or 'single', or 'EP') entity"; "a group of releases, with a specified type"; every release is in exactly one (`mb:Release Group`, `mb:Schema`) | **Album**: what a household wants. Added, monitored, wanted, searched for |
| Release (`release`) | "the unique release (i.e. issuing) of a product containing at least one audio medium": date, country, label, catalogue number, barcode, status, packaging, language; the standard and the deluxe edition are two releases of one group (`mb:Release`) | **Pressing**: the specific edition whose tracklist an Import matches and whose tags a file carries. Chosen per Album (`common`, `most_tracks`, `earliest` in HolyArrs's research, #524) |
| Medium | "the individual CDs, vinyls, etc." in a release, with a position, a format and an optional title; vinyl sides aren't separate mediums; digital releases follow the artist's own "disc 1/disc 2" split (`mb:Medium`, `mb:Release`) | **Disc** (multi-disc Albums, and the disc number in the file naming scheme) |
| Track | "the way a recording is represented on a particular release (or, more exactly, on a particular medium)"; has its own MBID and title and an artist credit (`mb:Track`) | **Track**: a row of a Pressing's tracklist, the unit Import matches a file to |
| Recording | "distinct audio"; a track points at one recording, a recording can sit on many tracks; has title, artist credit, length, ISRCs (`mb:Recording`) | Not tracked as an entity in v1. Its MBID is worth keeping as the tag value that makes a file survive a re-pressing |

Facts that shape the design:

- **Album types are two-level.** A primary type (Album, Single, EP, Broadcast, Other) and any number of secondary types (Compilation, Soundtrack, Spokenword, Interview, Audiobook, Audio drama, Live, Remix, DJ-mix, Mixtape/Street, and others) (`mb:Release Group/Type`). "Add an Artist" needs a type filter, such as the browse `type=` filter, because an Artist's group list also holds singles, live albums and compilations. The doc says to "select every secondary type that applies", so a filter is "primary type is one of X and none of these secondary types". Audiobook and Spokenword are secondary types, so Music can exclude them and #74's Audiobooks map can reuse the same feed.
- **Release status** is official, promotion, bootleg, pseudo-release, withdrawn, expunged or cancelled (`mb:Release`). Pressing choice should default to `official` and ignore `pseudo-release` (transliterated copies, not real products) and `bootleg`. Browse can filter by `status` (`mb:API`).
- **Dates.** A release group's `first-release-date` is returned directly in the browse result (live check), which is the "new Album" signal; a release's own date is the issue date for that country (`mb:Release/Date`: "the date in which a release was made available", not a copyright date). The pages read don't say whether a date can be partial (year only); the ADR should handle that case without assuming a day. Future-dated releases exist in the data, but how early community editors add them isn't documented, so MusicBrainz is a weak source for "announced but unreleased" (see section 5).
- **Artist credits.** Release groups, releases, recordings and tracks carry artist credits, which can name several Artists (`mb:Release Group`: "Multiple artists can be linked using artist credits"). `release?track_artist=` lists releases where an Artist appears only on tracks (`mb:API`, "Browse"). Following an Artist should decide whether to include Albums where they appear only on tracks.
- **Identity.** All entities have MBIDs. `mb:Schema` lists redirect tables among the tables entities share, which suggests merged entities keep a redirect, so a stored MBID may later need re-resolving. The pages read don't describe the API behaviour on a merged MBID.
- **Schema changes.** The schema is at v31 (2026-05-11 change) and schema releases are announced on the MetaBrainz blog (`mb:Schema`). Lidarr's metadata server broke for weeks after the 2025 schema change (#524's research). Kestrel's client should decode JSON tolerantly (ignore unknown fields) and pin the parts it uses in tests.

## 5. What a second source (Deezer) would add, and on what terms

**What it has (live responses from the public API, 2026-12-02; no login).**
- `search/album?q=` returns albums with `cover`, `cover_small` (56 px), `cover_medium` (250), `cover_big` (500), `cover_xl` (1000), `nb_tracks`, `record_type` (album, ep, single) and the artist object with pictures.
- `album/{id}` adds `upc`, `release_date` (a full date, for example `2013-05-17`), `label`, `genres`, `duration`, `fans`, `available` and `contributors`.
- `artist/{id}/albums` lists an Artist's albums with `release_date` and `record_type`.
- So Deezer would add: square cover art up to 1000 px from its CDN, artist pictures (the MusicBrainz entity pages read list none), and a UPC that could match a MusicBrainz release by barcode. Whether it would add an *earlier* release date for upcoming albums wasn't established. Its `editorial/0/releases` endpoint returned empty, and no probe showed a future-dated album; nothing in the pages read says it lists unreleased music.

**Terms (`dz:terms`, "Last updated: 27 October 2026").**
- Access is by application and approval: "reserved to Developers who have been expressly selected and approved by DEEZER", at Deezer's sole discretion, with a "limited, personal, non-exclusive, non-transferable and revocable right". Credentials may not be shared or sublicensed (section II). The public endpoints answered without a key in a probe, but the terms still cover their use. A GPLv3 tool with many installs can't ship one shared key, and asking every household to apply for its own is a poor fit.
- Use must be "private, non-commercial", with no revenue "directly or indirectly" (section III.1). A free household tool could satisfy that.
- **"No creation of Content database, no local copy."** "The Developer is not authorised to extract Content in order to make a separate database ... or ... to make any local copy of any Content" (III.4). Kestrel's design is a cache of what it fetched, and artwork copied into a library folder is also a local copy. That is a direct conflict.
- **"No combination with visual or audiovisual content"** (III.2). The Terms don't define it. An app that shows Deezer covers beside other images could plausibly breach it; it's unclear.
- No AI training, and no text and data mining of the Content; the Developer must "implement an effective text and data mining opt-out such as TDMRep" (III.8).
- Packaging visuals, artist images and "any other metadata" are "exclusively owned by DEEZER or its right holders" (section VI), so covers can't be assumed re-usable for tagging or folder art.
- Deezer may change the terms, restrict access or discontinue the API "at any time", with no liability (sections I, II.i, VIII). `dz:guidelines` also says offline storage of *audio* is forbidden. Kestrel stores none, so that one doesn't apply.

**Conclusion.** Deezer's terms are incompatible with a persistent cache, which is the heart of the "direct, behind our own cache" decision. The only conforming use would be live pass-through display with nothing stored, and approval per install, for cover and artist images only. That is too narrow to justify a v1 source. If the ADR wants better artwork or artist pictures, the alternatives are CAA at release-group level (section 3, art allowed "at your own risk"), Fanart.tv or the like (not researched here, and terms unread), or art already embedded in the user's files, which adoption sees anyway. Keep a metadata-source seam like ADR 0002's so a second source can be added, but don't pick one in the ADR.

## 6. What this settles for the Music metadata ADR

1. MusicBrainz (core, CC0) is the single source of record for Artist, Album (release group), Pressing (release), Disc (medium), Track and the recording MBID. Ids stored are MBIDs.
2. Kestrel calls `musicbrainz.org/ws/2/` itself, through one process-wide 1 request/s queue with a fixed descriptive User-Agent that names the project, jittered background refresh, and no change-polling. Same queue for CAA.
3. No mirror in v1. Keep the base URL configurable so a user who already runs a mirror can point at it.
4. Cache the core data freely. Keep supplementary data (tags, genres, ratings, annotations) out of the model by default, or in separate, attributed fields.
5. Cover art: CAA only, release-group level first, stored in the user's data directory, never redistributed. Treat "no art" as normal.
6. Deezer: not a v1 source. Terms forbid the local copy and database that the cache is.

## Open questions

- **Pressing choice rule and the "no Pressing" Album.** Which release a followed Album resolves to (status `official` only? most common track count? the one matching the files on adoption?) is a modelling question for the domain ticket, not a metadata one. This note only shows that MusicBrainz supplies the fields (status, date, country, track counts, format).
- **Future releases.** MusicBrainz documents no policy for how early unreleased releases appear. If "new-release dates" for upcoming albums matter, test it on real Artists before deciding; no source read settles it.
- **Merged MBIDs and the API's behaviour.** The schema page names redirect tables, but the pages read don't describe what a lookup on a merged MBID returns. Check against the live API when building the cache.
- **Undocumented rate headers.** The live API sent `x-ratelimit-*` headers, absent from the docs. Whether they are stable enough to drive the queue is unknown; a fixed 1 request/s doesn't need them.
- **CAA rate limit figure.** Documented only as "503 if the user has exceeded their rate limit".
- **Commercial definition.** Not read (MetaBrainz commercial-plan page). It matters only if Kestrel is ever offered as a paid or hosted service.
- **Deezer and Fanart.tv alternatives.** The Deezer API reference pages need a login, so field lists come from live responses. Other artwork sources weren't researched.
