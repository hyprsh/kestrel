# Plex play history: what per-person, per-Title data Kestrel can read

Ticket: hyprsh/kestrel#549. Question: what per-person, per-Title watch data can Kestrel read from Plex with the owner token, how far back, how cheaply, and can it tell which Variant was played?

Sources, by trust: **[PMS]** = Plex's own PMS API reference (<https://developer.plex.tv/pms/>, one page; a rendered copy was read in full for this note). **[plexapi]** = python-plexapi, the long-standing client library (source quoted, not prose). **[support]** = Plex Support articles. **[community]** = issue trackers of third-party tools that observed the behaviour on live servers; these are evidence, not specification, and are marked so.

## Verdict

- Per-**person** history rows: **yes**, owner token, every account, server-wide.
- **Movies** alongside episodes: **yes**.
- Per-row **completion** or progress: **no** (no `viewOffset`, no count on a row).
- **Which Variant was played**: **no**. A history row names the Title, never the Media/Part.
- **Incremental** pull: **yes** (`viewedAt>=` filter plus paging).
- Per-person **current** state (`viewCount`, `lastViewedAt`, `viewOffset`) on library items: **only for the account whose token makes the request**. The owner token gives the owner's state, not the household's. Per-person state needs each person's own token.
- Depth of backfill: whatever the server's database still holds. Plex documents no retention period.

## 1. `GET /status/sessions/history/all`

Documented as "List Playback History… (Admin can see all users, others can only see their own). Pagination should be used on this endpoint." [PMS: List Playback History](https://developer.plex.tv/pms/#tag/Status) (section "Status").

**Query parameters (all documented):**

| Parameter | Meaning |
|---|---|
| `accountID` | restrict to one account |
| `viewedAt` | time window, "typically of the form `viewedAt>=12456789`" |
| `librarySectionID` | restrict to one library section |
| `metadataItemID` | restrict to one item; for a show it covers all its episodes ("translated to metadata_items.id, parents.id, or grandparents.id depending on the metadata type") |
| `sort` | e.g. `viewedAt:desc,accountID`; `metadataItemID` may not be a sort key |
| `includeFields`/`excludeFields`/`includeElements`/`excludeElements` | response shaping |

plus `X-Plex-Container-Start`/`X-Plex-Container-Size` paging ([PMS: Pagination](https://developer.plex.tv/pms/#section/API-Info/Pagination)). python-plexapi passes the same set (`metadataItemID`, `accountID`, `librarySectionID`, `viewedAt>`, `sort=viewedAt:desc`) ([plexapi `PlexServer.history`](https://github.com/pkkid/python-plexapi/blob/master/plexapi/server.py)). Kestrel's existing `viewedAt>` + `sort=viewedAt:asc` use is therefore the documented mechanism.

**Fields of a row.** The only documented sample is a **movie** row:

```json
{ "historyKey": "/status/sessions/history/12", "key": "/library/metadata/1234",
  "ratingKey": "1234", "librarySectionID": "1", "title": "My Wonderful Movie",
  "type": "movie", "thumb": "...", "originallyAvailableAt": "2023-01-01",
  "viewedAt": 1345678901, "accountID": 123456, "deviceID": 12 }
```

([PMS: List Playback History sample](https://developer.plex.tv/pms/#tag/Status)). Episode rows additionally carry the show/season linkage Kestrel already uses (`grandparentKey`, `parentIndex`, `index`): python-plexapi parses history rows as ordinary `Movie`/`Episode` objects plus four history attributes `accountID`, `deviceID`, `historyKey`, `viewedAt` ([plexapi `PlexHistory`, `MovieHistory`, `EpisodeHistory`](https://github.com/pkkid/python-plexapi/blob/master/plexapi/base.py)).

Consequences:

- **Movies appear** (`type: "movie"`; the doc's own sample). Kestrel's `e.Type != "episode"` filter discards them today.
- **No view count, no `viewOffset`, no duration watched, no completed flag** on a row. A row exists; how much of the Title was watched is not on it. (The scrobble event fires at 90%: [support: Webhooks](https://support.plex.tv/articles/115002267687-webhooks/), "`media.scrobble` – Media is viewed (played past the 90% mark)". Whether a history row is written only at that point, or also for partial plays, is not stated in any primary source found. See open questions.)
- A "count" is obtained by counting rows per `(accountID, ratingKey)`.
- Row granularity is one play event; `historyKey` is a unique id for it, usable as a dedupe key. `GET /status/sessions/history/{historyId}` fetches one; `DELETE` removes one ([PMS](https://developer.plex.tv/pms/#tag/Status)). Anyone with the token can delete rows.
- Filters by section (`librarySectionID`), item (`metadataItemID`) and person (`accountID`) all exist, so a per-Title or per-section pull needs no full scan.

**Incremental pull.** `viewedAt>=<epoch>` with `sort=viewedAt:asc` and container paging works. Responses carry `totalSize`/`offset`, and a size of 0 returns just the total ([PMS: Pagination](https://developer.plex.tv/pms/#section/API-Info/Pagination)). Because the filter is `>=`, the boundary second repeats; dedupe on `historyKey`. Rows are append-only apart from deletion, so an incremental `viewedAt>=` pull is sound; deletions are not signalled (a deleted play simply never reappears; a full rescan is the only way to notice).

## 2. Per-item watch state

The metadata schema has `viewCount`, `lastViewedAt`, `viewOffset`, `leafCount`, `viewedLeafCount`, `userRating` ([PMS: metadata item schema](https://developer.plex.tv/pms/#tag/Library)). The reference does not say whose state these are.

**Observed behaviour ([community], two independent tools, both on live servers):**

- "Plex reports `viewCount` and `lastViewedAt` for the account whose token makes the request. Library listings have no way to pick another account: they ignore `accountID`, and no other parameter, header or media-query field changes the account either." ([plex-mcp-server PR 249](https://github.com/niavasha/plex-mcp-server/pull/249))
- On a test server, one show marked watched by a shared user read `viewedLeafCount` 0/71 with the owner token and 71/71 with that user's own token ([Maintainerr issue 3479](https://github.com/Maintainerr/Maintainerr/issues/3479)).
- Marking an item watched by hand writes **no** history row (same issue), so history rows undercount "this person has seen it". Conversely, owner-token `viewCount` ignores everyone else.

**Reaching another person's state.** Both tools use the owner's `GET https://plex.tv/api/servers/{machineIdentifier}/shared_servers`, which lists each shared user with a per-user `accessToken` for that server, then read library endpoints with that token. plex.tv answers only for the owner's token. The owner has no entry; the owner's own token is used for the owner (both sources above). This endpoint is **not in Plex's published reference**; it is what python-plexapi's `MyPlexUser.get_token` also uses (cited by PR 249). Treat as an undocumented but long-used interface. It also means Kestrel would hold live per-person credentials.

**Whole-section unwatched queries.** Each section advertises an `unwatched` boolean filter and an `unwatched` directory, plus sort keys `lastViewedAt` and `mediaHeight`, and an `onDeck`/`inProgress` view ([PMS: section filters and sorts](https://developer.plex.tv/pms/#tag/Library)). `GET /library/sections/{id}/all` takes media-query filters with date operators and relative values (e.g. `lastViewedAt>>=-3y`, [PMS: Media Queries](https://developer.plex.tv/pms/#section/API-Info/Media-Queries)), is pageable, and for shows returns `viewedLeafCount` per show in one response (Maintainerr issue 3479). So "unwatched, as the requesting account" over a whole section is one paged query, cheap. For the household it is one such sweep **per person token**.

## 3. Plex Home and who a person is

- History rows carry `accountID` and `deviceID` only. The owner is always account **1** ("Note that the owner ID will always be 1." [support: Webhooks](https://support.plex.tv/articles/115002267687-webhooks/)).
- The documented history endpoint says the admin sees all users ([PMS](https://developer.plex.tv/pms/#tag/Status)). Whether Home/managed profiles are included is not separately stated in primary sources; they are server accounts with their own `accountID`, and the community's server-wide history use (Maintainerr issue 3479: "`/status/sessions/history/all` is server-wide") is consistent with it. **Not verified against a Home with a child profile** (no server available in this research).
- The PMS reference has no `profileID`; no search hit. `accountID` is the only per-person key on a history row.
- Mapping `accountID` to a name needs a second source: the live-session `User` object (`id`, `title`) in `/status/sessions` ([PMS: List Sessions](https://developer.plex.tv/pms/#tag/Status)), or plex.tv. Maintainerr names `GET https://plex.tv/api/v2/home/users` for Home members, plus a profile-switch flow to get a Home user's token (issue 3479, [community]).
- Per-person *state* for Home members is therefore the same problem as in §2: it needs a token for that member.

## 4. Which Variant was played

**Not obtainable from history.** A history row has `ratingKey`/`key` of the *Title* (movie or episode), never a `Media` or `Part` id, resolution, codec or file. The documented sample and python-plexapi's history objects have no such field ([PMS sample](https://developer.plex.tv/pms/#tag/Status); [plexapi `PlexHistory`](https://github.com/pkkid/python-plexapi/blob/master/plexapi/base.py)). Tautulli's maintainers say the same of Plex's stored history: "nowhere near detailed enough to build the level of history that Tautulli keeps" ([Tautulli FAQ](https://docs.tautulli.com/support/frequently-asked-questions)).

What *is* available:

- The Title's metadata lists every Variant: `Media[]` with `id`, `height`, `width`, `bitrate`, `videoResolution`, `container`, and `Part[]` with `id`, `key`, `file`, `size` ([PMS: metadata sample](https://developer.plex.tv/pms/#tag/Library)). Sorting and filtering sections by `mediaHeight` / `resolution` exists ([PMS: section sorts/filters](https://developer.plex.tv/pms/#tag/Library)). So Kestrel can say "this Title has a 4K and a 1080p Variant" but not which one anyone played.
- **Live sessions** do carry it: `GET /status/sessions` returns, per active playback, `Media` → `Part` (with `decision`: `directplay`/transcode) and `Stream`, plus `User` (`id`, `title`) and `Player` ([PMS: List Sessions](https://developer.plex.tv/pms/#tag/Status)). Sessions are ephemeral and only exist while playing. The only way to learn "which Variant did person X play" is to poll sessions and record it — what Tautulli does, and it "can only start logging history after it is installed" ([Tautulli FAQ](https://docs.tautulli.com/support/frequently-asked-questions)). Webhooks (`media.play`, `media.scrobble`) are a Plex Pass push alternative whose payload has `Account` and `Metadata` ([support: Webhooks](https://support.plex.tv/articles/115002267687-webhooks/)); whether `Metadata` names the Media/Part is not shown in what was read.
- Heuristic: if a Title has only one Variant at a time, the Variant is implied. Once two coexist (the very case "drop the 4K copy" covers) it is unknown for past plays.

**So a "nobody plays the 4K copy" proposal cannot be built on Plex history.** It can only be built on plays observed after Kestrel starts recording sessions, or on a Title-level claim ("nobody has played this Title") which cannot distinguish Variants.

## 5. Retention, cost, disconnect/re-add

- **Retention:** the PMS reference states none. History lives in the server's database; depth is whatever it still holds. Plex does not document pruning. One reader reports history surviving database maintenance only with cloud sync on (Reddit thread, weak evidence; not relied on).
- **Keys:** history rows are tied to the item's `ratingKey`. When an item is removed and re-added, or a library is recreated, Plex issues a new `ratingKey` and old history stays pointed at the old one ([Tautulli FAQ](https://docs.tautulli.com/support/frequently-asked-questions)); Maintainerr says the same of "items replaced [that] lost their history rows" (issue 3479). Kestrel should key on the item GUIDs (already read via `includeGuids=1`), not the `ratingKey` alone.
- **Disconnect and re-add the server / account:** no primary source. Rows are in the server database, not in plex.tv, so removing and re-adding the server connection *in Kestrel* loses nothing; wiping or rebuilding the Plex library/database loses it. Whether history survives a user's share being revoked and re-granted is unsettled.
- **Rate limits/cost:** the reference documents no rate limit on PMS (the only rate limit it mentions is on plex.tv JWT nonce requests). Paged history at 200 rows/page is what Kestrel does today, 25 pages per read; `totalSize` with size 0 gives the count for free. The section sweep is one paged call per section per token. Costs scale with rows and with the number of person tokens, not per item.

## What we cannot get

1. **The Variant played**, ever, from history; only live capture going forward.
2. **Completion or progress per play** from a history row.
3. **Other people's `viewCount` / `lastViewedAt` / `viewOffset` / "marked watched"** with the owner token alone; needs per-person tokens from an undocumented plex.tv endpoint.
4. A **retention guarantee** or a way to detect deleted rows.
5. Confirmation that child/Home profiles are in the owner's history (untested here).
6. Reliable history across item re-creation by `ratingKey`.

## Open questions

- Does a row appear for every play start, or only after the scrobble threshold (90%)? No primary source states it. Test on a live server: start a play, stop at 30%, read history.
- Are Home child profiles' plays in `/status/sessions/history/all` under the owner token with their own `accountID`? Test with a real Home.
- Does the `media.play`/`media.scrobble` webhook payload identify the Media/Part? The payload spec was only read in part.
- Is a plex.tv per-user token lookup stable enough to design on, given it is not in Plex's published reference?
