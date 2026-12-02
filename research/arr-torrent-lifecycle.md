# Torrent lifecycle in Radarr and Sonarr

Research for [#535](https://github.com/hyprsh/kestrel/issues/535), part of [#523](https://github.com/hyprsh/kestrel/issues/523). Question: how Radarr and Sonarr handle a torrent from Grab to removal, and which parts Kestrel should copy.

Researched 2026-12-02. Sources, pinned where they are code:

- **Radarr**, develop `33b361f`, and **Sonarr**, develop `03f822c`. File links follow below. Where the two agree, only one is cited.
- **Servarr wiki**: [Sonarr settings][w-sset], [Radarr settings][w-rset], [Sonarr FAQ][w-sfaq], [Sonarr troubleshooting][w-strb], [Docker guide][w-docker] (cited as **wiki**).
- **Issue trackers**, for the gaps the projects acknowledge: [Sonarr #958][s-958], [Sonarr #7382][s-7382], [Radarr #5407][r-5407].

Glossary terms are capitalised (Grab, Release, Blocklist, Import, Indexer Priority, Stuck download). "Client" means qBittorrent unless a section names another one; qBittorrent is the reference client in both codebases and the first one #523 plans.

---

## 1. Protocol choice: delay profiles and the preferred protocol

### 1.1 The delay profile

A delay profile ([DelayProfile.cs][s-delayprof]) has: `EnableUsenet`, `EnableTorrent`, `PreferredProtocol`, `UsenetDelay` and `TorrentDelay` (minutes), `BypassIfHighestQuality`, `BypassIfAboveCustomFormatScore` with `MinimumCustomFormatScore`, an `Order` and `Tags`. The untagged profile is the default; a tagged one applies to Titles carrying the tag (**wiki** [Sonarr settings][w-sset], "Delay Profiles").

The default profile, created by migration 70, enables both protocols, prefers **Usenet** (`PreferredProtocol = 1`, where `Usenet = 1, Torrent = 2`) and has both delays at **0** ([070_delay_profile.cs][s-mig70], [DownloadProtocol.cs][r-proto]).

A disabled protocol is a permanent rejection: "Usenet/Torrent is not enabled for this series" ([ProtocolSpecification.cs][s-protospec]).

### 1.2 The delay

[DelaySpecification.cs][s-delayspec] is a *temporary* rejection; rejected Releases go to the pending list and are reconsidered on later passes:

1. **User-invoked searches skip it** (`SearchCriteria.UserInvokedSearch`). Automatic searches do not, so the wiki's "any manual searches … (non-RSS feed searches) will ignore delay profile settings" is only true for searches a person starts.
2. A delay of 0 for the Release's protocol accepts at once.
3. A Proper/Repack of the held quality on the preferred protocol skips the delay (when "Prefer and upgrade" is set).
4. `BypassIfHighestQuality`: the profile's top quality **on the preferred protocol** skips the delay. Same for `BypassIfAboveCustomFormatScore`.
5. If the oldest pending Release for the same episodes (or Movie) is older than the delay, accept.
6. Otherwise the Release waits until its **age** (from the indexer's publish date, not from when Sonarr saw it) exceeds the delay: "Waiting for better quality release".

The delay is per protocol, so "prefer usenet, take a torrent only if no usenet Release shows up within an hour" is `UsenetDelay = 0`, `TorrentDelay = 60` (**wiki**, Example 3). When the timer ends, the best Release of everything seen in the window wins, whatever its protocol (Example 2).

### 1.3 How usenet and torrent compete when both are acceptable

The final ranking is a chain of comparers; the first non-zero one decides ([Sonarr DownloadDecisionComparer.cs][s-cmp], [Radarr DownloadDecisionComparer.cs][r-cmp]):

| # | Radarr | Sonarr |
|---|---|---|
| 1 | Quality (with revision unless "Do not prefer") | same |
| 2 | Custom format score | same |
| 3 | **Preferred protocol** | same |
| 4 | Indexer priority | Season pack first, then fewer episodes (more for anime) |
| 5 | Indexer flags, only if `PreferIndexerFlags` (default **off**, [ConfigService.cs][r-config]) | Lowest episode number |
| 6 | Seeders, then peers, **torrents only**, compared as `round(log10(n))` | Indexer priority |
| 7 | Age, usenet only (bucketed: <1 h, ≤24 h, ≤7 d, then log10 days) | Seeders, then peers (torrents only) |
| 8 | Size | Age (usenet only), then size |

So protocol only breaks ties between Releases of the same quality and custom format score. It outranks Indexer Priority. Seeders count only in coarse decades (1–3, 4–31, 32–316 …), and only between two torrents.

**Kestrel today:** no delay profiles and no protocol concept. Score decides, and among equal Scores the higher Indexer Priority wins (`GLOSSARY.md`, Indexer Priority). Kestrel also asks Indexers group by group, which already gives "prefer these Indexers, fall back to those" — an alternative to a protocol delay if the usenet Indexers sit in a higher-priority group than the trackers.

---

## 2. Torrent-specific rejections

### 2.1 Minimum seeders

[TorrentSeedingSpecification.cs][s-seedspec] rejects a torrent Release **permanently** when `Seeders < MinimumSeeders` of its Indexer: "Not enough seeders: {n}. Minimum seeders: {min}". `MinimumSeeders` is a per-Indexer advanced setting, default **1** ([IndexerDefaults.cs][r-idxdef], [TorznabSettings.cs][r-tznset]).

- A Release whose seeder count is **unknown** (`Seeders == null`) passes.
- Seeders come from the Torznab `seeders` attribute, peers from `peers` ([TorznabRssParser.cs][r-tznparse]).
- The count is a snapshot from search time; nothing re-checks it after the Grab (§5).

### 2.2 Freeleech and `downloadvolumefactor`

The Torznab parser maps the volume factors to indexer flags ([Radarr TorznabRssParser.cs][r-tznparse] `GetFlags`, Sonarr identical with unprefixed names):

| Attribute value | Flag |
|---|---|
| `downloadvolumefactor` 0 | Freeleech |
| 0.25 | Freeleech75 (only 25 % counts) |
| 0.5 | Halfleech |
| 0.75 | Freeleech25 |
| `uploadvolumefactor` 2 | DoubleUpload |
| `tag` = internal / scene | Internal / Scene |

What the flags affect:

- **Custom formats**, both apps: an "Indexer Flag" condition matches a flag ([IndexerFlagSpecification.cs][s-cfflag]), so a user can score freeleech up. This is the only route in Sonarr.
- **Radarr only**: a per-Indexer **Required Flags** setting rejects a Release that carries none of them ([RequiredIndexerFlagsSpecification.cs][r-reqflags]), and the optional `PreferIndexerFlags` tie-breaker scores Freeleech, DoubleUpload, Internal, PTP Golden/Approved as 2 and Halfleech as 1 ([Radarr DownloadDecisionComparer.cs][r-cmp] `ScoreFlags`).
- Nothing else: flags do not change seed goals, the minimum-seeders check or the delay.

**Kestrel today:** `scoring.Flags` already has Freeleech and Internal, "kept for the Torznab seam" ([internal/scoring/spec.go](../internal/scoring/spec.go)), and the Newznab adapter sets only Scene and Nuked. TRaSH's Freeleech/Internal custom formats will therefore start matching once a Torznab adapter fills them. The fractional factors (0.25/0.5/0.75) have no Kestrel flag.

---

## 3. Seed goals

### 3.1 The settings

Per Indexer, in `SeedCriteriaSettings` ([Radarr][r-seedcrit], [Sonarr][s-seedcrit]); all empty by default, which means "use the client's own default":

| Setting | Radarr | Sonarr | Unit |
|---|---|---|---|
| Seed Ratio | ✓ | ✓ | ratio |
| Seed Time | ✓ (advanced) | ✓ | minutes |
| Season Pack Seed Goal | — | ✓: "Use Standard Goals" (default) or "Use Season Pack Goals" | — |
| Season Pack Seed Ratio | — | ✓, added Aug 2025 ([bd20ebf][s-sp-commit]) | ratio |
| Season Pack Seed Time | — | ✓ | minutes |

Validation only *warns*: values must be > 0, and an Indexer definition can declare a minimum that shows "Under {n} leads to H&R" ([SeedCriteriaSettings.cs][s-seedcrit]).

Season-pack goals apply only when the goal is set to "Use Season Pack Goals" **and** the parsed Release is a full season. With that mode on, an empty season-pack field means the client default, not the standard value ([SeedConfigProvider.cs][s-seedcfg]). The wiki still describes the older behaviour ("If empty, use the Seed Time value above"), so the code wins here.

The wiki's guidance (**wiki** [Sonarr FAQ][w-sfaq], "Removing Completed Torrents"): goals are "first to meet one of the goals"; they are applied **on Grab** and do not change torrents already in the client; seed at least 1.0 or a couple of hours on public trackers, and the tracker's rules "plus a little buffer" on private ones to avoid a hit-and-run.

### 3.2 How they reach the client

- At Grab, the goals for the Release's Indexer (and full-season flag) are put on the `RemoteEpisode` ([SeedConfigProvider.cs][s-seedcfg]).
- **qBittorrent** ([QBittorrent.cs][s-qbit] `AddFromMagnetLink`/`AddFromTorrentFile`, [QBittorrentProxyV2.cs][s-qbitproxy]): with Web API ≥ 2.8.1 they go as `ratioLimit` and `seedingTimeLimit` form fields of `torrents/add`; older versions get a `torrents/setShareLimits` call once the torrent appears. An unset value is `-2` ("use global").
  - Sonarr has a client setting **Seed Time Type**: send the time as `seedingTimeLimit` (total) or `inactiveSeedingTimeLimit` (qBittorrent ≥ 4.6, API 2.9.2). Radarr has no such setting.
- **Transmission** maps Seed Time to `seedIdleLimit`, an *idle* time, not total seeding time ([TransmissionProxy.cs][s-trproxy]). **Deluge** gets the ratio only (`stop_ratio`, `stop_at_ratio`) ([DelugeProxy.cs][s-dlproxy]). The wiki's compatibility table lists which client supports what (**wiki** [Sonarr settings][w-sset], "Torrent Client Remove Download Compatibility").
- Later, when deciding whether a torrent may be removed, the goals are looked up again from the **Grab history by infohash** ([DownloadSeedConfigProvider.cs][s-dlseedcfg]), cached for an hour.

---

## 4. Completed Download Handling while seeding

### 4.1 When a torrent counts as complete

qBittorrent states map as follows ([QBittorrent.cs][s-qbit] `GetItems`):

| State | Item status |
|---|---|
| `uploading`, `stalledUP`, `queuedUP`, `forcedUP`, `pausedUP`/`stoppedUP` | **Completed** |
| `checkingUP`, `checkingDL`, `queuedDL`, `checkingResumeData` | Queued |
| `metaDL`, `forcedMetaDL` | Queued, "qBittorrent is downloading metadata"; **Warning** "cannot resolve magnet link with DHT disabled" if DHT is off |
| `stalledDL` | **Warning**, "The download is stalled with no connections" |
| `error`, `missingFiles` | Warning ("so failed download handling isn't triggered") |
| `pausedDL`/`stoppedDL` | Paused |
| `downloading`, `forcedDL`, `moving` | Downloading |

So a torrent is Imported as soon as it finishes downloading, while it seeds. The output path is `root_path` (qBittorrent 5) or `content_path`; if that equals the save path the item becomes a Warning asking for the "Original" or "Create subfolder" content layout.

### 4.2 Hardlink or copy

Each client item carries two booleans ([DownloadClientItem.cs][s-dlitem]):

- **`CanMoveFiles`**: the Import may move the files.
- **`CanBeRemoved`**: the app may remove the torrent and its data.

For qBittorrent both are the same expression ([QBittorrent.cs][s-qbit]):

```
RemoveCompletedDownloads (client setting)
  && state is pausedUP or stoppedUP
  && HasReachedSeedLimit(torrent, globalPrefs)
```

`HasReachedSeedLimit` checks the torrent's own `ratio_limit` (or the global max ratio when it is `-2`), its seeding-time limit (from `torrents/properties`, cached 5 min) and its inactive-seeding-time limit. "Paused" is required because a per-torrent ratio set elsewhere is not visible through the API. Transmission sets `CanMoveFiles` only when also `Stopped` ([TransmissionBase.cs][s-trbase]); Deluge requires auto-managed + stop-at-ratio + ratio reached ([Deluge.cs][s-deluge]).

The Import then chooses ([DownloadedEpisodesImportService.cs][s-dlimport], [ImportApprovedEpisodes.cs][s-importapproved]): `CanMoveFiles` → **move**; otherwise **copy**, and a copy is a hardlink when "Use Hardlinks instead of Copy" is on (default **true**, [ConfigService.cs][s-config]), falling back to a real copy with the warning "Hardlinking from … failed, fallback to copy" ([EpisodeFileMovingService.cs][s-moving], [DiskTransferService.cs][s-disk]). In practice a freshly finished torrent is still seeding, so it is always hardlinked or copied.

### 4.3 When the download counts as imported

`VerifyImport` sets the tracked download to **Imported** and publishes `DownloadCompletedEvent` once every Movie / episode in it was imported, now or earlier according to history ([CompletedDownloadService.cs][r-completed]). A season pack with episodes that failed to import stays `ImportPending` and is not removed. After a restart the state is rebuilt from download history: a `DownloadImported` event means Imported ([TrackedDownloadService.cs][s-tracked]).

The completed event marks the item imported in the client (qBittorrent: switch to the **Post-Import Category** if set) and removes it only if `CanBeRemoved` is already true ([DownloadEventHub.cs][s-hub]).

### 4.4 Removal after seeding

An Imported download **stays tracked**. Every download-processing pass (once a minute) re-reads the client and publishes `DownloadCanBeRemovedEvent` for each tracked download that is Imported and now `CanBeRemoved` ([DownloadProcessingService.cs][s-dlproc]). The hub then calls `RemoveItem(item, deleteData: true)` — qBittorrent `torrents/delete` with `deleteFiles=true` — if the client's **Remove Completed** is on (default **true**, [DownloadClientDefinition.cs][r-dldef]).

So removal needs all of: Remove Completed on, the client set to **pause/stop** (not remove) at its limits, the goals reached, the torrent still in the same category (a Post-Import Category breaks it), and a client that supports the goal type (**wiki** [Sonarr settings][w-sset], "Completed Download Handling"). The wiki tells users to set the client's action to Pause but not set goals in the client, and to put the goals on the Indexers (**wiki** [Sonarr FAQ][w-sfaq]).

**When the client removes torrents itself.** If qBittorrent's global share-limit action is Remove or Delete files, with a max ratio enabled or a max seeding time under 14 days, the client test warns "qBittorrent is configured to remove torrents when they reach their Share Ratio Limit" and a health check says the client "is set to remove completed downloads. This can result in downloads being removed from your client before {appName} can import them" ([QBittorrent.cs][s-qbit] `RemovesCompletedDownloads`, [DownloadClientRemovesCompletedDownloadsCheck.cs][r-rmcheck]). The wiki's position: "The download client should not be responsible for removing downloads" (**wiki** [Sonarr troubleshooting][w-strb]).

**Kestrel today:**

- The contract already has `Item.Seeding` and `Item.CanRemove` ([downloadclient.go](../internal/plugin/downloadclient/v1/downloadclient.go)). `CanRemove` is the *arrs' `CanMoveFiles` and `CanBeRemoved` in one field.
- The Import always hardlinks first ([internal/imports/files.go](../internal/imports/files.go) `place`), copies with a verified copy on `EXDEV` and raises a Health notice that Imports into that root are copied. When `CanRemove` is set it deletes the source and removes the job ([internal/imports/import.go](../internal/imports/import.go), [internal/acquire/importing.go](../internal/acquire/importing.go) `RecordImport`). So Kestrel's "move" is link + unlink, the same result as the *arrs' move on one filesystem.
- **Gap:** a Grab becomes `imported` and leaves `ListTrackedGrabs` (`sent`, `downloading`, `completed`) ([internal/acquire/queries.sql](../internal/acquire/queries.sql)). An Import with `CanRemove = false` therefore never removes the torrent later. The *arrs keep watching Imported downloads until the seed goal is reached; Kestrel has nothing equivalent yet.

---

## 5. Failure: no metadata, no seeders, Blocklist

### 5.1 Detection

**The *arrs do not detect stalled torrents.** qBittorrent, Transmission and Deluge never report `Failed`; only Aria2, Download Station and Tribler do ([grep of `DownloadItemStatus.Failed` in Clients/][s-clients]). Failed-download handling starts only for `Failed` or encrypted items ([FailedDownloadService.cs][r-failed] `Check`), so:

- A magnet stuck in `metaDL` stays **Queued** forever, with the message "qBittorrent is downloading metadata".
- A torrent with no seeders sits in `stalledDL` as a **Warning** forever.
- There is **no timeout**. The request has been open since 2015 ([Sonarr #958][s-958]); a maintainer's reply on a 2024 duplicate is "This is not a matter of a simple checkbox" ([Sonarr #7382][s-7382]), and the reasoning in #958 is that a fixed time can't fit both a 480p episode and a 2160p season pack. Radarr has the same open request ([Radarr #5407][r-5407]).

What *does* fail a torrent:

- **Mark as failed** by a person (Queue → remove with blocklist).
- **Import rejected for a dangerous or executable file** (Sonarr, Radarr has the same service): with the Indexer's "Fail Downloads" set to Executables and/or Potentially Dangerous — on by default for Torznab, Newznab, Nyaa and Torrent RSS — a download containing `.exe .bat .cmd .sh` or `.lnk .scr .ps1 .vbs .arj .lzh .zipx` is failed instead of left as a Warning ([RejectedImportService.cs][s-rejected], [FileExtensions.cs][s-ext], [Torznab.cs][s-tzn]). This is the defence against fake torrents.
- At Grab time, before the client sees anything: a 404/410 on the `.torrent` URL is "Release unavailable", a 429 is the grab limit, and a magnet without `&tr=` is refused when qBittorrent has DHT off ([TorrentClientBase.cs][r-tcb], [QBittorrent.cs][s-qbit]).

### 5.2 Grab: magnet or .torrent

[TorrentClientBase.cs][r-tcb]: a Release may have a `.torrent` URL (the item's link) and a magnet (`magneturl` attribute). Unless the client prefers files (only Torrent Blackhole does), the **magnet is sent first**, and the `.torrent` is the fallback when the client can't take magnets. A `.torrent` URL that redirects to `magnet:` is followed. The app downloads the `.torrent` itself, computes the infohash and stores it as the Grab's download id; a client that returns a different hash gets the log line "could potentially lose track of the download".

### 5.3 Blocklist for torrents

When a torrent fails, the Blocklist entry stores the infohash (the tracked download's id) next to title, indexer, publish date and size ([BlocklistService.cs][r-blocklist]). Matching a later Release:

- **Torrent with a known infohash** (Torznab `infohash` attribute; the generic Torrent RSS parser also reads it from a magnet, [TorrentRssParser.cs][r-trss]): blocked only if an entry for the **same Movie/Series** has the same infohash ([ReleaseComparer.cs][r-relcmp] `SameTorrent`).
- **Torrent without an infohash in the feed**: matched by title on the same Movie/Series, then by **same indexer**. Publish date and size are not compared, unlike usenet.
- **Optional check at Grab** ("Reject Blocklisted Torrent Hashes While Grabbing", per Indexer, off by default): after the `.torrent` is fetched and hashed, a blocklisted hash aborts the Grab, outside interactive search. The help text: "If a torrent is blocked by hash it may not properly be rejected during RSS/Search for some indexers" ([TorrentClientBase.cs][r-tcb] `EnsureReleaseIsNotBlocklisted`, [TorznabSettings.cs][r-tznset]).

After a failure the rest is as for usenet: redownload (default on, [ConfigService.cs][s-config] `AutoRedownloadFailed`) and removal with data if Remove Failed is on; `TrackedDownload.Fail()` forces `CanBeRemoved = true` so a failed torrent is removed even mid-seed ([TrackedDownload.cs][s-trackeddl]).

**Kestrel today:**

- The Blocklist is **global**, not per Title, and matches by indexer + guid, by same name + publish date on the same indexer, or by name/date/size across indexers ([internal/acquire/blocklist.go](../internal/acquire/blocklist.go)). There is no infohash column ([00007_acquire.sql](../internal/store/migrations/00007_acquire.sql)).
- Failure detection is what the client reports (`PhaseFailed` with `Failure`), plus **lost**: a job missing from two polls in a row fails, is blocklisted and retried ([internal/acquire/heal.go](../internal/acquire/heal.go)).
- A **Stuck download** (paused, or no growth for an hour, `StalledDownloadAfter`) is shown to the admin and to Requesters as "Taking longer than usual", and fails nothing ([internal/acquire/track.go](../internal/acquire/track.go), `GLOSSARY.md`). That already covers `metaDL` and `stalledDL` as display; going further than the *arrs means turning it into a failure.

---

## 6. Known complaints and pitfalls

- **Hardlinks across filesystems.** Hardlinks and atomic moves need downloads and library on one filesystem *as seen by the app*; separate Docker volumes for `/downloads` and `/movies` look like two filesystems even on one disk, so every Import becomes a copy (**wiki** [Docker guide][w-docker]). The *arrs fall back silently to a copy with a log warning. Kestrel already raises a Health notice for this.
- **Hit-and-run on private trackers.** Removal before the tracker's minimum seed time or ratio. Causes the wiki names: too low goals, goals set in the client but the client set to *remove*, and tracker vs client measuring time and ratio differently ("plus a little buffer") (**wiki** [Sonarr FAQ][w-sfaq]). Goals apply only at Grab, so changing an Indexer's goals doesn't fix torrents already seeding. Transmission's seed "time" is idle time (§3.2), which ends seeding earlier than users expect.
- **Seeding torrents never removed.** The most common question in the FAQ ("Seeding torrents aren't deleted automatically"): Remove Completed off, client not pausing at the goal, a Post-Import Category, or a client whose goal type the app can't read (**wiki** [Sonarr FAQ][w-sfaq]).
- **Client removes before Import.** If the client deletes torrents at its share limit, the app has nothing to import "even if there is a folder full of files" (**wiki** [Sonarr troubleshooting][w-strb]); hence the health check in §4.4.
- **Stuck magnets and dead torrents.** No automatic handling (§5.1); people use third-party cleaners. With DHT off a trackerless magnet never resolves; Sonarr refuses those at Grab.
- **Packed (rar) torrents.** "No files found are eligible for import"; the wiki recommends Unpackerr (**wiki** [Sonarr troubleshooting][w-strb]). Torrent clients don't unpack. In Kestrel a download with archive parts and no video is rejected as `incomplete_archive` (meant for a failed SABnzbd unpack), which blocklists the Release and grabs the next one.
- **Content layout.** "Don't create subfolder" makes the content path equal the save path; qBittorrent items then can't be imported (§4.1).
- **Fake torrents** with `.exe`/`.lnk` payloads: failed and blocklisted when "Fail Downloads" is on (§5.1). In Kestrel `.exe` is cleanup junk ([internal/imports/cleanup.go](../internal/imports/cleanup.go)), and a download with no video is a Stalled Import, not a failure ([internal/imports/import.go](../internal/imports/import.go) `StalledNoVideo`).
- **File locks while seeding** may block renames, "Rarely - but possibly" (**wiki** [Sonarr settings][w-sset]). Hardlinked library files avoid this on Linux.

---

## 7. What to copy, and what Kestrel already does differently

| Topic | *arrs | Kestrel now | Suggestion |
|---|---|---|---|
| Protocol preference | Delay profile: per-protocol delay, preferred protocol as tie-breaker after quality and CF score | None; Score, then Indexer Priority | Indexer Priority groups can express "usenet first"; a delay is only needed for "wait N minutes for usenet". Decide in #538. |
| Minimum seeders | Per Indexer, default 1, unknown passes, permanent rejection | — | Copy, as a Release rejection with its reason. |
| Seeders as tie-breaker | log10 buckets, torrents only, after Indexer Priority (Radarr) | — | Copy the bucketing if seeders break ties at all. |
| Freeleech | Flags → CF condition; Radarr also Required Flags | Freeleech/Internal flags exist, unused | Fill them from Torznab; TRaSH CFs then work. |
| Seed goals | Per Indexer ratio/time (+ season pack in Sonarr), sent on add | — | Per Indexer, sent with `Add`; needs new `AddRequest` fields (additive). |
| Import while seeding | Imports at download completion; hardlink or copy unless `CanMoveFiles` | Same, hardlink-first with `CanRemove` | Already equivalent. |
| Removal after seeding | Keeps Imported downloads tracked; removes with data once paused at goal | Stops tracking at `imported` | **Missing**: needs a post-Import watch until `CanRemove` (#539). |
| Client removing on its own | Health warning | A vanished job fails as `lost` and is **blocklisted** | Must not blocklist a torrent the client removed after completion; see #539/#540. |
| Stalled/no metadata | Warning forever, no timeout | Stuck download (1 h), display only | Kestrel can go further; the *arrs offer no precedent for the timeout (#540). |
| Blocklist key | Infohash per Movie/Series; title + indexer without hash | Global; indexer+guid, name+date(+size) | Add infohash for torrents (#540). |
| Dangerous files | Fail + blocklist by default for Torznab | `.exe` is cleanup junk; a download with no video is a Stalled Import (`no video file`) that retries forever | A fake torrent should fail and be blocklisted, not stall (#540). |
| Packed (rar) torrents | Warning "No files found are eligible for import"; wiki points to Unpackerr | No video + archive parts is rejected as `incomplete_archive`, so **blocklisted** and retried | Torrent clients never unpack: decide whether Kestrel unpacks, or treats rar torrents as unwanted rather than failed (#539/#540). |

---

[s-958]: https://github.com/Sonarr/Sonarr/issues/958
[s-7382]: https://github.com/Sonarr/Sonarr/issues/7382
[r-5407]: https://github.com/Radarr/Radarr/issues/5407
[w-sset]: https://wiki.servarr.com/sonarr/settings
[w-rset]: https://wiki.servarr.com/radarr/settings
[w-sfaq]: https://wiki.servarr.com/sonarr/faq
[w-strb]: https://wiki.servarr.com/sonarr/troubleshooting
[w-docker]: https://wiki.servarr.com/docker-guide
[s-sp-commit]: https://github.com/Sonarr/Sonarr/commit/bd20ebfa
[s-delayprof]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Profiles/Delay/DelayProfile.cs
[s-mig70]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Datastore/Migration/070_delay_profile.cs
[s-protospec]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/DecisionEngine/Specifications/ProtocolSpecification.cs
[s-delayspec]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/DecisionEngine/Specifications/RssSync/DelaySpecification.cs
[s-cmp]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/DecisionEngine/DownloadDecisionComparer.cs
[s-seedspec]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/DecisionEngine/Specifications/TorrentSeedingSpecification.cs
[s-cfflag]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/CustomFormats/Specifications/IndexerFlagSpecification.cs
[s-seedcrit]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Indexers/SeedCriteriaSettings.cs
[s-seedcfg]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Indexers/SeedConfigProvider.cs
[s-dlseedcfg]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/DownloadSeedConfigProvider.cs
[s-qbit]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients/QBittorrent/QBittorrent.cs
[s-qbitproxy]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients/QBittorrent/QBittorrentProxyV2.cs
[s-trproxy]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients/Transmission/TransmissionProxy.cs
[s-trbase]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients/Transmission/TransmissionBase.cs
[s-dlproxy]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients/Deluge/DelugeProxy.cs
[s-deluge]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients/Deluge/Deluge.cs
[s-clients]: https://github.com/Sonarr/Sonarr/tree/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/Clients
[s-dlitem]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/DownloadClientItem.cs
[s-dlimport]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/MediaFiles/DownloadedEpisodesImportService.cs
[s-importapproved]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/MediaFiles/EpisodeImport/ImportApprovedEpisodes.cs
[s-config]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Configuration/ConfigService.cs
[s-moving]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/MediaFiles/EpisodeFileMovingService.cs
[s-disk]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Common/Disk/DiskTransferService.cs
[s-tracked]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/TrackedDownloads/TrackedDownloadService.cs
[s-trackeddl]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/TrackedDownloads/TrackedDownload.cs
[s-hub]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/DownloadEventHub.cs
[s-dlproc]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/DownloadProcessingService.cs
[s-rejected]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Download/RejectedImportService.cs
[s-ext]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/MediaFiles/FileExtensions.cs
[s-tzn]: https://github.com/Sonarr/Sonarr/blob/03f822c78293981e6e1459fbce59d11476b2107f/src/NzbDrone.Core/Indexers/Torznab/Torznab.cs
[r-proto]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/DownloadProtocol.cs
[r-cmp]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/DecisionEngine/DownloadDecisionComparer.cs
[r-config]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Configuration/ConfigService.cs
[r-idxdef]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/IndexerDefaults.cs
[r-tznset]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/Torznab/TorznabSettings.cs
[r-tznparse]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/Torznab/TorznabRssParser.cs
[r-reqflags]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/DecisionEngine/Specifications/RequiredIndexerFlagsSpecification.cs
[r-seedcrit]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/SeedCriteriaSettings.cs
[r-completed]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/CompletedDownloadService.cs
[r-dldef]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/DownloadClientDefinition.cs
[r-rmcheck]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/HealthCheck/Checks/DownloadClientRemovesCompletedDownloadsCheck.cs
[r-failed]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/FailedDownloadService.cs
[r-tcb]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Download/TorrentClientBase.cs
[r-blocklist]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Blocklisting/BlocklistService.cs
[r-relcmp]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Parser/ReleaseComparer.cs
[r-trss]: https://github.com/Radarr/Radarr/blob/33b361f3b2dffe73535387a6798c43c20e48147e/src/NzbDrone.Core/Indexers/TorrentRssParser.cs
