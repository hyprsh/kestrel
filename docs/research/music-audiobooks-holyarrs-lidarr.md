# HolyArrs and Lidarr for Music (#71) and Audiobooks (#74)

Answers whether `HolyArrs/HolyArrs` and `lidarr/lidarr` can help Kestrel build Music (hyprsh/kestrel #71) and Audiobooks (#74). Short answer: Lidarr helps Music a lot as a reference and a source of ported logic (GPL-3.0, same as Kestrel); HolyArrs helps only as a design reference and must not be copied from (AGPL-3.0, three weeks old, closed metadata server); neither helps Audiobooks. For Music, port Lidarr's release-name parser, audio quality ladder, tag/track distance matcher and naming tokens to Go as ADR 0006 did for Radarr and Sonarr, and call MusicBrainz directly, not Lidarr's metadata server. Do not depend on `api.lidarr.audio` or `api.holyarrs.com`. Audiobooks need their own research: Lidarr's code does not cover them, HolyArrs does not support them, and the real prior art is Bindery (MIT, Go) and Audnexus.

## Sources

- **HolyArrs:** `github.com/HolyArrs/HolyArrs`, `main` at `b661a33c9e5fde2df6cddbc6d6ac1301c91d0d6c` (2026-12-01, release 1.3.17), shallow clone (50 commits), nothing run. Cited as `holyarrs:<path>`.
- **Lidarr:** `github.com/lidarr/lidarr`, `develop` at `fddd87f9a2eef3d5abfc6173d62cae15e41926ba` (committed 2026-11-30), shallow clone, nothing run. Cited as `lidarr:<path>`.
- **Lidarr metadata server code:** `github.com/lidarr/LidarrAPI.Metadata` (last push 2025-07-09), read via the GitHub API only.
- **Servarr wiki:** `wiki.servarr.com/lidarr/metadata-troubleshooting`. **MetaBrainz Discourse:** `community.metabrainz.org/t/for-those-using-lidarr-and-musicbrainz-metadata/768255` (quotes the Servarr Discord).
- **Readarr:** `readarr.com` retirement notice. **Alternatives:** `github.com/vavallee/bindery`, `github.com/blampe/rreading-glasses`, `github.com/Chaptarr/chaptarr`, read through the GitHub API (README and repo metadata).
- Repo facts (dates, stars, licences) come from `api.github.com` on the day of research. Kestrel terms follow `GLOSSARY.md`; ADRs 0002, 0006, 0011 and 0026 were read for context. Not checked: Lidarr's wiki pages beyond the one above (the host serves a JS shell to plain fetches), and any terms of use for `api.lidarr.audio` (none found).

## 1. HolyArrs

**What it is.** One Go + Svelte app that replaces Sonarr, Radarr, Lidarr, Bazarr, Prowlarr and Seerr, with a request UI ("Explore") on top (`holyarrs:README.md`). It is not a fork of an *arr: the Go code is original (`holyarrs:app/backend/internal/...`, no ported-from headers; a grep for upstream attribution found none), and it calls itself a replacement that also imports Sonarr/Radarr/Lidarr settings and libraries (`holyarrs:README.md`, "Bring your old setup with you").

**Maintainer and maturity.** Org `HolyArrs`, one dominant author (146 contributions against 15 for the next contributor, GitHub contributors API). The repo was created 2026-11-09, so it is about three weeks old with 1.3.18 released 2026-12-02 and a release almost daily (`holyarrs:CHANGELOG.md`; GitHub releases API). It has about 3,200 stars and 186 open issues (GitHub repo API). A project that young, built at that pace, has no track record of maintenance beyond a sprint. The README says music in Explore "is still being built" (`holyarrs:README.md`, "What it doesn't do yet").

**Licence.** AGPL-3.0, with a commercial licence offered and a CLA for contributors (`holyarrs:LICENSE`, `holyarrs:README.md` "Licence"). Kestrel is GPLv3. AGPL code copied into a GPLv3 project makes that part AGPL, and GPLv3 section 13 lets the two be combined but the combined work then carries AGPL's network-use clause. Because the author also sells a commercial licence, copying is also a legal exposure Kestrel does not need. Treat HolyArrs as read-for-ideas only.

**Media types.** Movies, shows and music. No audiobooks and no books: the only audiobook hits in the code are MusicBrainz's "audiobook" secondary album type in an allow-list (`holyarrs:app/backend/internal/library/music.go`, `ExtraAlbumKinds`) and the Lidarr import mapping of it (`holyarrs:app/backend/internal/migrate/plan_library.go`). A search of its issues for "audiobook" returns two open issues, one of them "Request books and audiobooks" (GitHub search API), so it is a wish on the roadmap, not code.

**Metadata.** By default every lookup, including MusicBrainz, Deezer and Wikipedia, goes through a hosted "HolyArrs metadata server" at `api.holyarrs.com`, paid for by the author and sponsors (`holyarrs:docs/run/outside-hosts.md`, `holyarrs:app/backend/internal/metadata/hosted.go` `DefaultServiceURL`, `holyarrs:README.md` "Keep it going"). An install registers once and sends a bearer token; the music route is `/v1/music/musicbrainz/{artist, release-group, release or recording}/{id}`. "The server code is not in this repo" (`holyarrs:docs/dev/api.md`, "Metadata server calls"), and no sibling repo in the org holds it. With your own keys, or `HOLYARRS_METADATA_URL`, the client talks to `musicbrainz.org` itself, through its own 1 req/s queue (`holyarrs:app/backend/internal/metadata/musicbrainz.go`, `music_limiter.go`). So the API is neither documented as a public service nor open source; it is a single person's paid server and could change or go away.

**Architecture (music), useful as a design reference:**
- Domain: Artist, then Album (a MusicBrainz release group), then **Pressing** (a MusicBrainz release, with a rule for choosing one: `common`, `most_tracks`, `earliest`), then Track, then **Version** (their quality slot). "Keep up to date" is a flag at each level (`holyarrs:app/backend/internal/library/music.go`; `holyarrs:docs/music/search.md`). Album choices when adding an artist: `all`, `future`, `missing`, `latest`, `first`, `none`.
- Release parsing: `holyarrs:app/backend/internal/core/releasename/music.go` (690 lines of regexes with RuTracker-style and discography handling), judged in `holyarrs:app/backend/internal/mediafiles/judge_music.go`.
- Quality steps: Lossy low (< 192 kbps), middle, best (MP3 320/V0, AAC 256+, Opus 160+), Lossless, Lossless hi-res; three music Pick-rule sets (Lossless first, Lossy 320 or V0, Any music) (`holyarrs:docs/music/search.md`). It always rejects whole-album-in-one-file with a cue sheet, lossy transcodes and samples.
- Import: files are matched to tracks of the chosen pressing by file name first, then by tags, never guessing; the whole album must fit the disk or none is placed (`holyarrs:docs/music/downloads.md`). **Tags are read, never written** (`holyarrs:docs/music/naming-reference.md`, "Reading a track's own tags").
- Default naming: `{artist}/{album} ({year})/{track} - {track_title}`, `{disc}-{track}` for multi-disc (`holyarrs:docs/music/naming-reference.md`).
- Adoption: scan a music root, match each artist folder to MusicBrainz by name with a confidence score, review, then "Adopt" with nothing moved (`holyarrs:docs/music/organise.md`).
- Media-server refresh: Navidrome and other Subsonic servers are "only told to look again" (`holyarrs:docs/library/media-servers.md`).

**Usable by Kestrel:** conventions only. It is a second independent answer to the same questions as #71 and agrees with Lidarr on release group as Album and release as the pressing. Do not port code, do not call its server.

## 2. Lidarr

**State.** Active: `develop` had commits on 2026-11-19, 22, 26, 28 and 30, mostly cherry-picks from Radarr/Sonarr, and pre-releases v3.2.1.5196 (2026-11-08) and stable v3.1.6.5079 (GitHub API). About 5,900 stars and 1,178 open issues. The maintenance is a Servarr-wide effort; there is no music-specific feature work, but fixes keep landing.

**Licence.** GPL-3.0 (`lidarr:LICENSE.md`), the same as Radarr and Sonarr, so ADR 0006's argument ("GPL-3.0 like Kestrel, so license-compatible with attribution") applies unchanged. Two bundled pieces have other licences and need a check before porting: `Distance.cs` is modelled on beets' defaults (`lidarr:src/NzbDrone.Core/MediaFiles/TrackImport/Identification/Distance.cs`, comment "from beets default config"; beets is MIT), and tag writing uses Lidarr's `taglib-sharp` fork (LGPL-2.1), which is a library Kestrel would replace with a Go tag library anyway. `LidarrAPI.Metadata` has no licence file (GitHub API `license: null`), so its code is all-rights-reserved by default.

### Metadata server

- Lidarr talks to `https://api.lidarr.audio/api/v0.4/{route}` ("SkyHook") by default (`lidarr:src/NzbDrone.Common/Cloud/LidarrCloudRequestBuilder.cs`). A user can point it elsewhere with the `MetadataSource` config key (`lidarr:src/NzbDrone.Core/MetadataSource/IMetadataRequestBuilder.cs`, `lidarr:src/NzbDrone.Core/Configuration/ConfigService.cs`).
- It is a Servarr-run proxy and cache over a MusicBrainz mirror. The wiki says so: three caches sit between MusicBrainz and the UI, the middle one being "the Servarr metadata server, an intermediate proxy that mirrors MusicBrainz" (`wiki.servarr.com/lidarr/metadata-troubleshooting`). It has rate limiting: the same page documents 429 responses.
- It is not offered to third parties. No public API docs, terms or key scheme exist; the code (`LidarrAPI.Metadata`, Python, last pushed 2025-07-09, no licence) is public but undocumented. The Servarr Discord treats workarounds as off-topic (quoted in the MetaBrainz thread).
- Reliability record: on 2025-05-21 a MusicBrainz schema change broke the server, "no ETA", and adding artists was impossible for weeks; the Servarr Discord said that on 2025-06-26 the devs were rebuilding it with little spare time (MetaBrainz thread above). Later reports of 5xx/503 and then a rate-limited relaunch exist only as Reddit threads (`r/Lidarr` "The metadata server is back online, but is still rate-limited!"), which I could not read; treat them as unverified.
- Self-hosting is possible but heavy: community stacks run a local MusicBrainz mirror plus `LidarrAPI.Metadata` (Postgres, Solr, Redis; the org keeps `musicbrainz-docker`, `mb-solr` and `sir` forks).

Conclusion: calling Lidarr's metadata server from Kestrel would put a household tool on an unsupported, rate-limited, historically fragile dependency run by volunteers. MusicBrainz itself is the right source (see #71 Metadata below).

### Release parser

- `lidarr:src/NzbDrone.Core/Parser/Parser.cs` (868 lines). Album-title regexes (`ParseAlbumTitle`, line 421) cover `Artist - Album (Year)`, dash-separated scene names with `CD|WEB`, discography packs (artist, start and end year), and bracket-prefixed names. Track and path parsing (`ParseMusicPath`, `ParseMusicTitle`), `ParseReleaseGroup`, and name cleaning are in the same file.
- `lidarr:src/NzbDrone.Core/Parser/QualityParser.cs` (693 lines) maps names and file info to audio qualities.
- Fixtures: `lidarr:src/NzbDrone.Core.Test/ParserTests/` has `ParserFixture.cs` (113 test cases), `QualityParserFixture.cs` (125), `ReleaseGroupParserFixture.cs` (65), plus `ArtistTitleInfoFixture`, `CrapParserFixture`, `YearParsingFixture` and `PathParserFixture`.
- Portable to Go the way ADR 0006 did: it is the same code family and style as Radarr's and Sonarr's, regexes with named groups that move to `dlclark/regexp2`, and fixtures that become Go tests with an upstream commit pinned per ported file. The ADR's "parity against a pinned instance through `/api/v3/parse`" step applies too (Lidarr's API is `/api/v1` and `lidarr:src/Lidarr.Api.V1/Parse` exists, so the golden-file route is likely available; not run).
- Caveat: the fixtures are thin compared with the video parsers (about 300 cases across the three main files), and usenet music names are messy (RuTracker-like tags, `[16/44]`, discographies). HolyArrs's changelog shows it kept finding gaps in its own parser (for example "RuTracker music names with a [16/44] tag", `holyarrs:CHANGELOG.md`). Expect to extend the port with Kestrel's own fixtures from real Newznab category 3000 results. Lidarr's ported behaviour is the baseline, not the finish.

### Quality and profile model

- Quality enum (`lidarr:src/NzbDrone.Core/Qualities/Quality.cs`): Unknown, MP3 at 8 to 320 kbps plus VBR V0 and V2, AAC 192/256/320/VBR, Vorbis Q5 to Q10, WMA, FLAC, FLAC 24bit, ALAC, ALAC 24bit, WAV, APE, WavPack. Several low MP3 bitrates are "For Current Files Only", meaning they exist so adopted files can be labelled but are not grab targets.
- Default profiles (`lidarr:src/NzbDrone.Core/Profiles/Qualities/QualityProfileService.cs`): "Any", "Lossless", "Standard". Qualities are ordered, grouped, with a cutoff, as in Radarr/Sonarr.
- Lidarr also has a separate **Metadata Profile** that decides which album types follow an artist: primary types, secondary types and release statuses (the default "Standard" profile is primary Album, secondary Studio, status Official; the wiki lists the statuses as official, promotion, bootleg, pseudo-release) (`lidarr:src/NzbDrone.Core/Profiles/Metadata/`). This answers #71's "which release types count" directly.
- Custom Formats exist in this branch (a 2026-11-30 commit fixes Custom Format upgrading), so the Radarr scoring engine is already ported into Lidarr, which is relevant because ADR 0026 backs Profiles with TRaSH recipes; there are no TRaSH music guides to back them.

### Import and tag matching

- Identification is a port of the beets approach (`lidarr:src/NzbDrone.Core/MediaFiles/TrackImport/Identification/`): `TrackGroupingService` clusters files into candidate albums by tags, `CandidateService` finds MusicBrainz releases (by release/recording MBID in tags, by AcoustID fingerprint via `FingerprintingService`, or by search), and `DistanceCalculator` + `Distance.cs` score each candidate. Track-to-file assignment uses the Hungarian algorithm (`Munkres.cs`, 504 lines). Weights from `Distance.cs`: `recording_id` 10.0, `album_id` 5.0, `track_title` 3.0, `track_artist` 2.0, `track_length` 2.0, `tracks` 2.0, `unmatched_tracks` 0.9, `missing_tracks` 0.6, `track_index` 1.0. A track is penalised on length difference beyond 10 seconds. Preferred countries are US, UK, Europe, Worldwide.
- Tag writing: `lidarr:src/NzbDrone.Core/MediaFiles/AudioTagService.cs` writes tags per a `WriteAudioTags` setting (No, NewFiles, AllFiles, Sync) and optionally scrubs existing tags. Lidarr writes MusicBrainz IDs into tags so later matching is exact; HolyArrs does not write tags.
- Naming: `lidarr:src/NzbDrone.Core/Organizer/FileNameBuilder.cs` has tokens `{Artist Name}`, `{Artist CleanName}`, `{Artist NameThe}`, `{Artist MbId}`, `{Album Title}`, `{Album Type}`, `{Album MbId}`, medium and track tokens, quality and media-info tokens.
- Existing library: Lidarr scans root folders (`DiskScanService`), the Lidarr UI offers adding artists from a root folder (not read in code here), and it also watches root folders (`RootFolderWatchingService`) and has a manual-import flow (`TrackImport/Manual`). The same distance matcher decides what an existing file is, so adoption and download import share one engine, which is the design Kestrel's #71 "Adoption" question wants.
- Media-server refresh: Lidarr has Subsonic and Plex notifications (`lidarr:src/NzbDrone.Core/Notifications/Subsonic/`, `.../Plex/`); the Subsonic one calls an `UpdateLibrary` scan, which is how it reaches Navidrome. No Audiobookshelf.
- Newznab: music is category 3000 in Lidarr's indexer settings as in Kestrel's issue text (not re-verified in code here).

### Audiobooks and Readarr

Lidarr is audio-only music; its domain has no Author, Book, Narrator or ASIN, and its metadata is MusicBrainz, which carries an "audiobook" secondary type but no narrators or ASINs. It does not cover audiobooks.

Readarr was retired: "the project's metadata has become unusable, we no longer have the time to remake or repair it, and the community effort to transition to using Open Library as the source has stalled" (`readarr.com`, Servarr Team). Its repo is archived (2025-06-27). The forks and neighbours found, none verified beyond README and repo metadata:
- `pennydreadful/bookshelf` (GPL-3.0, C#, Readarr fork on Hardcover metadata via `blampe/rreading-glasses`, last push 2026-09-11) and `blampe/rreading-glasses` (GPL-3.0, a Readarr-compatible metadata service, "works equally well with ebooks and audiobooks", hosted `api.bookinfo.pro`), which uses Goodreads and Hardcover data.
- `Chaptarr/chaptarr` (GPL-3.0, C#, audiobooks and ebooks, in-app audio conversion). The `rreading-glasses` README says its author does not endorse it and calls it "vibe-coded".
- `vavallee/bindery` (MIT, Go, created 2026-04-11, active 2026-12-02): follows authors, searches Usenet and torrent indexers, imports to Calibre and Audiobookshelf; metadata from OpenLibrary, Hardcover, Google Books, national libraries, plus Audnex and Audible for audiobooks; ebook and audiobook as separate slots of one book; adopts files on disk; asks Audiobookshelf to rescan (`bindery:README.md`). It is the closest match to #74, in the same language, and MIT (so portable into GPLv3). It is a young project; read its code before relying on it.

## 3. Open questions in #71 and #74

Legend: **Yes** = answered by a source here, **Partly**, **No**.

### #71 Music

| Question | Lidarr | HolyArrs | Notes |
|---|---|---|---|
| Domain: Artist/Album as new kinds; Slots and Versions | Partly. Artist, Album (release group), Release (pressing), Track, one quality per track file, no multi-version | Partly. Same tree plus a Version per track | Both use MusicBrainz release group as Album and release as pressing. HolyArrs's Version is per track and there is no evidence of lossless and lossy side by side being a feature. The Slot decision is still Kestrel's. |
| Metadata: MusicBrainz or a front | Yes (they front it) | Yes (they front it) | Both put a hosted proxy in front of MusicBrainz, because MusicBrainz is 1 req/s. Neither proxy is usable by Kestrel (see above). Kestrel's call: query `musicbrainz.org` directly under its documented rate limit (not researched here: check MusicBrainz's API docs before writing the PRD) and cache. |
| Monitoring: artist vs album; release types | Yes. Artist monitor options and a Metadata Profile with primary/secondary types and statuses | Yes. Album choices `all/future/missing/latest/first/none`, plus included kinds | Direct templates. |
| Scoring: Profiles and Custom Formats for music | Partly. Quality ladder and default profiles (Any, Lossless, Standard); Custom Formats engine exists | Partly. Five quality steps, three music Pick-rule sets, point bonuses (CD rip, log, cue) and hard rejects | No TRaSH backing for either; Kestrel writes its own recipes (ADR 0026 does not cover music). |
| Parsing: is there a parser to port | Yes. `Parser.cs`, `QualityParser.cs` and fixtures, same family as ADR 0006 | Reference only (AGPL) | Port Lidarr's. |
| Import and naming: tags read or written | Yes. Writes tags (setting), has a full token set | Partly. Reads tags only, one default scheme | Tag writing is a Kestrel decision; Lidarr's tokens and `{Artist}/{Album} ({Year})/{track} - {title}`-style defaults fit Navidrome. |
| Adoption: match folders and tags to MusicBrainz | Yes. Distance matcher, fingerprinting, root-folder scan | Yes. Folder-name matching, confidence, review, adopt | Port Lidarr's distance weights; HolyArrs's confidence-and-review UI is a UX reference. |
| Requests: Silo has no music | No | Partly (HolyArrs has its own request system, not Silo's) | Out of scope for both. |
| Media-server refresh: Navidrome adapter | Partly. Subsonic "update library" scan | Partly. "Told to look again" | Subsonic `startScan` is the shared mechanism; Kestrel's adapter is a small client call. |

### #74 Audiobooks

| Question | Lidarr | HolyArrs | Notes |
|---|---|---|---|
| Metadata source (Audnexus, Audible, Open Library; CC0 or cacheable) | No | No | Bindery's README names Audnex, Audible and OpenLibrary as options; licence and caching terms of each remain to be read from the providers. Readarr's retirement notice confirms Open Library stalled. |
| Domain: Book vs audio edition, narrator, ASIN, series | No | No | Bindery models ebook and audiobook as slots of one book, a useful comparison to Kestrel's Slots. |
| Releases and Import: names, m4b vs mp3, chapters, duration match | No | No | Lidarr's duration-based track distance is conceptually reusable; nothing else. |
| Profiles and Upgrades | No | No | |
| Naming for Audiobookshelf | No | No | |
| Primary Language | No | No | |

## 4. Recommendation

**Music (#71): port parts of Lidarr, call MusicBrainz directly, ignore HolyArrs's code.**

Port to Go, each file recording the upstream commit as ADR 0006 does (the pinned commit above is a start):
1. `src/NzbDrone.Core/Parser/Parser.cs` (album, discography, track and release-group parts) and `QualityParser.cs`, with their fixtures from `src/NzbDrone.Core.Test/ParserTests/`.
2. `src/NzbDrone.Core/Qualities/Quality.cs` as the audio ladder, trimming the "current files only" bitrates into an adoption-only label.
3. `MediaFiles/TrackImport/Identification/` (`Distance.cs`, `DistanceCalculator.cs`, `TrackGroupingService.cs`, `Munkres.cs`, `CandidateService.cs`) for both download import and adoption. Check the beets (MIT) notice in `Distance.cs` and carry it over.
4. The token set in `Organizer/FileNameBuilder.cs` and the Metadata Profile types in `Profiles/Metadata/`.

Read, do not port: HolyArrs's `docs/music/*.md` (AGPL docs, but the ideas are reusable): Pressing selection rules, the "never guess" matching rule, the all-or-nothing disk-space check, hard rejects (cue-sheet single file, transcodes), and the adoption confidence review.

Do not depend on `api.lidarr.audio` or `api.holyarrs.com`. Put MusicBrainz behind a Kestrel-owned cache and limiter. HolyArrs's `musicbrainz.go` and `music_limiter.go` show the shape of the need but cannot be copied.

**Audiobooks (#74): neither repo helps. Research separately.** Start from Bindery (MIT, Go), `rreading-glasses` and Audnexus, and read their code and the providers' terms. Lidarr's parser and distance matcher are the only conceptual reuse (duration matching).

**Risks.**
- **Licence:** Lidarr is fine under GPLv3 with attribution. HolyArrs is AGPL-3.0 with a commercial licence on offer and a CLA, so do not copy from it. Do not copy `LidarrAPI.Metadata` either (no licence).
- **Maintenance:** Lidarr is maintained by a small volunteer team and follows Radarr/Sonarr changes by cherry-pick; its parser fixtures are thinner than the video ones, so Kestrel owns the long tail. HolyArrs is three weeks old, with one main author.
- **Metadata dependency:** the failure in 2025 (weeks without a working Lidarr metadata server) and Readarr's retirement are the same risk; MusicBrainz direct is the mitigation, with the rate limit as the cost. HolyArrs's server is closed-source and personally funded.
- **Model mismatch:** MusicBrainz release groups drive "Lidarr grabs a duplicate album" cases when the data has split groups (`wiki.servarr.com/lidarr/metadata-troubleshooting`); the PRD should say how Kestrel treats that.

## Open questions

- MusicBrainz's current API rate and user-agent rules, and whether a household install can fetch a full artist discography within them, were not researched here.
- Whether Lidarr's `Parse` controller returns enough for ADR-0006-style golden files was not tested.
- Whether Lidarr's wiki documents Newznab category handling, and the exact Lidarr library-import UI flow, were not read: the wiki host returned only a script shell for most pages.
- Reddit threads on Lidarr's 2025 relaunch of its metadata server could not be fetched; the server's current uptime and limits are unconfirmed from primary sources.
- Audiobook provider terms (Audnexus, Audible, Open Library, Hardcover) were not read.
