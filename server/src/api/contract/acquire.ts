import { route } from "./route.ts";
import * as s from "./schema.ts";

/** `music` is the Grab of an Album, also once the Album is gone. */
const grabKind = s.oneOf("movie", "series", "music");
const resolution = s.oneOf("hd", "uhd");
const id = s.object({ id: s.int() });
/** A Title's Version: `id` is the Title's. */
const version = s.object({ id: s.int(), resolution });
const release = s.object({ id: s.int(), resolution, release_id: s.string() });
const episodeRef = s.object({ season: s.int(), episode: s.int() });
const scopeFields = {
  season: s.optional(s.int({ min: 0 })),
  episode_ids: s.optional(s.array(s.int(), { max: 2000 })),
};

const found = s.object({
  /** Names the Release for a Grab or a block, for as long as the search results are held (6 h). */
  id: s.string(),
  name: s.string(),
  indexer: s.string(),
  indexer_id: s.int(),
  size: s.int(),
  published_at: s.nullable(s.instant()),
  quality: s.string(),
  languages: s.array(s.string()),
  formats: s.array(
    s.object({ id: s.string(), name: s.string(), score: s.int() }),
  ),
  score: s.int(),
  fits: s.oneOf("this_version", "other_version", "none"),
  rejections: s.array(s.object({ code: s.string(), overridable: s.boolean() })),
  /** What a Series Release holds; null for a Movie. */
  series: s.nullable(
    s.object({
      season: s.int(),
      episodes: s.array(s.int()),
      pack: s.boolean(),
    }),
  ),
  video_codec: s.string(),
  hdr: s.string(),
  audio_codec: s.string(),
  audio_channels: s.string(),
  group: s.string(),
  info_url: s.string(),
  grabs: s.int(),
  /** The Grab that is fetching it for this Version now; null when none is. */
  grab_id: s.nullable(s.int()),
  /** For each episode it holds that the library knows (or the Movie itself), where this Version stands with it. */
  covers: s.array(
    s.object({
      episode: s.nullable(episodeRef),
      state: s.oneOf("wanted", "filled", "other"),
      file_score: s.nullable(s.int()),
    }),
  ),
  /** The Profile's size limit for this kind of Release, per Movie or per episode; 0 for none on that side. */
  size_limit: s.object({ min: s.int(), max: s.int() }),
});

export const listReleases = route({
  method: "GET",
  path: "/titles/:id/versions/:resolution/releases",
  operationId: "listReleases",
  summary:
    "Search every indexer and list what they offer for a Version, best first; the same search within 5 minutes is answered from what was found, unless `fresh`",
  params: version,
  query: s.object({
    season: scopeFields.season,
    /** Repeated for several episodes; packs that hold one of them are listed too. */
    episode_id: s.optional(s.array(s.int(), { max: 2000 })),
    /** Ask the indexers even if the same search was just answered. */
    fresh: s.optional(s.boolean()),
  }),
  response: s.object({
    items: s.array(found),
    /** The indexers that failed, are paused or did not finish before the search's deadline. */
    failures: s.array(
      s.object({
        indexer_id: s.int(),
        indexer: s.string(),
        code: s.string(),
        message: s.string(),
      }),
    ),
    /** When the indexers answered. */
    searched_at: s.instant(),
    /** How many indexers a search request went to; one that is paused is not asked. */
    indexers_asked: s.int(),
  }),
});

export const grabRelease = route({
  method: "POST",
  path: "/titles/:id/versions/:resolution/releases/:release_id/grab",
  operationId: "grabRelease",
  summary:
    "Grab a Release a search listed; `override` takes it despite rejections that allow it",
  params: release,
  body: s.object({ override: s.optional(s.boolean()) }),
  response: s.object({ grab_id: s.int() }),
  status: 201,
});

export const blockRelease = route({
  method: "POST",
  path: "/titles/:id/versions/:resolution/releases/:release_id/block",
  operationId: "blockRelease",
  summary: "Put a Release a search listed on the Blocklist",
  params: release,
  body: s.object({ reason: s.optional(s.string()) }),
});

export const searchVersion = route({
  method: "POST",
  path: "/titles/:id/versions/:resolution/search",
  operationId: "searchVersion",
  summary:
    "Search now: grab the best Release for what the Version is missing, or with `upgrade` for a better one; runs in the background and says in the Log what came of it",
  params: version,
  body: s.object({ ...scopeFields, upgrade: s.optional(s.boolean()) }),
  /** Names the `search_finished` frame of the stream that says what the search came to. */
  response: s.object({ search_id: s.string() }),
  status: 202,
});

export const searchAllWanted = route({
  method: "POST",
  path: "/wanted/search",
  operationId: "searchAllWanted",
  summary: "Make every Wanted Version due a search now",
  response: s.object({ versions: s.int() }),
  status: 202,
});

const state = s.oneOf(
  "sent",
  "downloading",
  "completed",
  "importing",
  "imported",
  "failed",
);

const albumName = s.object({
  id: s.int(),
  artist: s.string(),
  title: s.string(),
});

const grab = s.object({
  id: s.int(),
  title_id: s.nullable(s.int()),
  version_id: s.nullable(s.int()),
  /** What a Grab for Music is for. It has no Title. */
  album: s.nullable(albumName),
  /** "" when the Title is gone. */
  title: s.string(),
  kind: s.nullable(grabKind),
  year: s.nullable(s.int()),
  has_poster: s.boolean(),
  resolution: s.nullable(resolution),
  episodes: s.array(
    s.object({ id: s.int(), season: s.int(), episode: s.int() }),
  ),
  release_name: s.string(),
  indexer: s.string(),
  /** An Album that Kestrel gets from YouTube itself: there is no Release to blocklist and no download client. */
  from_youtube: s.boolean(),
  size: s.int(),
  score: s.int(),
  state,
  failure: s.nullable(s.string()),
  /** The download client's own words. */
  failure_message: s.nullable(s.string()),
  overridden: s.boolean(),
  is_upgrade: s.boolean(),
  /** The average gain in Score over the files it replaces; null when it replaces none. */
  score_delta: s.nullable(s.int()),
  grabbed_at: s.instant(),
  updated_at: s.instant(),
  /** Why its Release is on the Blocklist, while it is. */
  blocklist_reason: s.nullable(s.string()),
});

const queued = s.object({
  grab,
  phase: s.oneOf(
    "queued",
    "downloading",
    "paused",
    "post_processing",
    "importing",
  ),
  phase_since: s.instant(),
  bytes_total: s.int(),
  bytes_left: s.int(),
  bytes_per_second: s.int(),
  eta: s.nullable(s.instant()),
  /** The download is paused in the client, or has not grown for an hour. */
  stuck: s.nullable(
    s.object({ reason: s.oneOf("paused", "no_progress"), since: s.instant() }),
  ),
  /** How many downloaded files its running Import is checking; null while that is not known. */
  checking: s.nullable(s.int()),
});

export const listQueue = route({
  method: "GET",
  path: "/queue",
  operationId: "listQueue",
  summary:
    "What is downloading or waiting for its Import, and the Imports that are stalled",
  response: s.object({
    items: s.array(queued),
    stalled: s.array(
      s.object({
        grab,
        reason: s.string(),
        since: s.instant(),
        next_at: s.nullable(s.instant()),
      }),
    ),
  }),
});

/** What narrows the Grab history: each given field must match, any of its values. */
const grabFilter = {
  /** Words, each found in the Title or Album, the Release name or the indexer. */
  q: s.optional(s.string()),
  state: s.optional(s.array(state, { max: 6 })),
  kind: s.optional(s.array(grabKind, { max: 3 })),
  resolution: s.optional(s.array(resolution, { max: 2 })),
  grab: s.optional(s.array(s.int(), { max: 500 })),
  indexer: s.optional(s.array(s.int(), { max: 100 })),
  /** UTC days of the last state change (`2026-03-04`); `from` and `to` are inclusive. */
  day: s.optional(s.array(s.date(), { max: 400 })),
  from: s.optional(s.date()),
  to: s.optional(s.date()),
};

export const listGrabs = route({
  method: "GET",
  path: "/grabs",
  operationId: "listGrabs",
  summary: "Grabs, newest first, with how they ended",
  query: s.object({
    ...grabFilter,
    title_id: s.optional(s.int()),
    limit: s.optional(s.int({ min: 1, max: 500 })),
    cursor: s.optional(s.string()),
  }),
  response: s.object({
    items: s.array(grab),
    next_cursor: s.nullable(s.string()),
  }),
});

export const getGrabsSummary = route({
  method: "GET",
  path: "/grabs/summary",
  operationId: "getGrabsSummary",
  summary:
    "How many imported and failed Grabs pass the filter over all the history, and when the oldest ended",
  query: s.object(grabFilter),
  response: s.object({
    imported: s.int(),
    failed: s.int(),
    oldest: s.nullable(s.instant()),
  }),
});

export const getGrab = route({
  method: "GET",
  path: "/grabs/:id",
  operationId: "getGrab",
  summary: "One Grab",
  params: id,
  response: grab,
});

export const grabSteps = s.object({
  grab_id: s.int(),
  grabbed_at: s.instant(),
  grabbed_by: s.nullable(s.oneOf("by_hand", "by_search", "by_rss")),
  download_started_at: s.nullable(s.instant()),
  download_finished_at: s.nullable(s.instant()),
  /** When it was imported or failed. */
  ended_at: s.nullable(s.instant()),
  /** What its Import wrote, by episode for a Series. */
  files: s.array(
    s.object({ episode: s.nullable(s.string()), path: s.string() }),
  ),
  /** The Custom Formats it matched and what each counted. */
  formats: s.array(
    s.object({ id: s.string(), name: s.string(), score: s.int() }),
  ),
  /** Read from the Release's name. */
  quality: s.nullable(s.string()),
  video_codec: s.nullable(s.string()),
  hdr: s.nullable(s.string()),
  audio_codec: s.nullable(s.string()),
  audio_channels: s.nullable(s.string()),
  release_group: s.nullable(s.string()),
  blocklist_id: s.nullable(s.int()),
  blocklisted_at: s.nullable(s.instant()),
  /** What it was for is Wanted now. */
  still_wanted: s.boolean(),
  why: s.nullable(
    s.object({
      covers_wanted: s.int(),
      replaces_files: s.int(),
      score_delta: s.int(),
    }),
  ),
  /** How many files the Import replaced. */
  replaced: s.nullable(s.int()),
});

export const getGrabSteps = route({
  method: "GET",
  path: "/grabs/:id/steps",
  operationId: "getGrabSteps",
  summary: "What happened to a Grab",
  params: id,
  response: grabSteps,
});

export const cancelGrab = route({
  method: "POST",
  path: "/grabs/:id/cancel",
  operationId: "cancelGrab",
  summary:
    "Stop a Grab; with `blocklist` its Release is never taken again and the next best one is grabbed",
  params: id,
  body: s.optional(s.object({ blocklist: s.optional(s.boolean()) })),
});

export const retryImport = route({
  method: "POST",
  path: "/grabs/:id/retry-import",
  operationId: "retryImport",
  summary: "Try a stalled Import now",
  params: id,
});

export const discardGrab = route({
  method: "POST",
  path: "/grabs/:id/discard",
  operationId: "discardGrab",
  summary: "Give up on a stalled Import, without blocklisting its Release",
  params: id,
});

const blocked = s.object({
  id: s.int(),
  release_name: s.string(),
  indexer_id: s.nullable(s.int()),
  size: s.int(),
  published_at: s.nullable(s.instant()),
  reason: s.string(),
  title_id: s.nullable(s.int()),
  title: s.nullable(s.string()),
  /** The Album it was blocklisted for, in place of a Title. */
  album: s.nullable(albumName),
  /** The Grab it was blocklisted from, while there is one. */
  grab_id: s.nullable(s.int()),
  created_at: s.instant(),
});

export const listBlocklist = route({
  method: "GET",
  path: "/blocklist",
  operationId: "listBlocklist",
  summary: "The Releases never to grab again, newest first",
  query: s.object({ title_id: s.optional(s.int()) }),
  response: s.object({ items: s.array(blocked) }),
});

export const unblock = route({
  method: "DELETE",
  path: "/blocklist/:id",
  operationId: "unblock",
  summary: "Take a Release off the Blocklist",
  params: id,
});

export const offer = s.object({
  version_id: s.int(),
  title_id: s.int(),
  title: s.string(),
  has_poster: s.boolean(),
  resolution,
  profile_key: s.string(),
  /** Every unit was dismissed: waiting for a Release in the Profile's language. */
  dismissed: s.boolean(),
  found_at: s.instant(),
  releases: s.array(
    s.object({
      name: s.string(),
      indexer: s.string(),
      score: s.int(),
      size: s.int(),
      published_at: s.nullable(s.instant()),
      /** A Series Release's season; null for a Movie. */
      season: s.nullable(s.int()),
      pack: s.boolean(),
      episodes: s.array(s.object({ id: s.int(), number: s.int() })),
    }),
  ),
});

export const listOffers = route({
  method: "GET",
  path: "/original-offers",
  operationId: "listOriginalOffers",
  summary:
    "Releases with only the Original Language, waiting to be accepted or dismissed, newest first",
  query: s.object({ title_id: s.optional(s.int()) }),
  response: s.object({ items: s.array(offer) }),
});

export const acceptOffer = route({
  method: "POST",
  path: "/titles/:id/versions/:resolution/original-offer/accept",
  operationId: "acceptOriginalOffer",
  summary: "Grab the Releases of a Version's Original Offer",
  params: version,
  response: s.object({ grab_ids: s.array(s.int()), failed: s.int() }),
});

export const dismissOffer = route({
  method: "POST",
  path: "/titles/:id/versions/:resolution/original-offer/dismiss",
  operationId: "dismissOriginalOffer",
  summary: "Dismiss a Version's Original Offer until a better Release is found",
  params: version,
});

const stalledSelect = s.object({
  /** The stalled Imports with this reason; all of them when left out. */
  reason: s.optional(s.string()),
});

export const retryStalled = route({
  method: "POST",
  path: "/stalled-imports/retry",
  operationId: "retryStalledImports",
  summary: "Try stalled Imports again now",
  body: stalledSelect,
});

export const discardStalled = route({
  method: "POST",
  path: "/stalled-imports/discard",
  operationId: "discardStalledImports",
  summary: "Give up on stalled Imports and delete their downloads",
  body: stalledSelect,
});

export const searchStatus = s.object({
  /** What the last pass found due and has not searched yet. */
  due: s.object({ versions: s.int(), episodes: s.int(), upgrades: s.int() }),
  /** The pass running now; null between passes. */
  pass: s.nullable(
    s.object({
      started_at: s.instant(),
      /** The Wanted Versions it has got through, of `total`; its Upgrade searches follow and are counted apart. */
      done: s.int(),
      total: s.int(),
      /** The Title being searched; `resolution` is null when both its Versions are, `season` unless all it looks for is in one. */
      current: s.nullable(
        s.object({
          title_id: s.int(),
          title: s.string(),
          has_poster: s.boolean(),
          resolution: s.nullable(resolution),
          season: s.nullable(s.int()),
          /** The number of the one episode it looks for; null for a Movie or several. */
          episode: s.nullable(s.int()),
          /** How many episodes it looks for; 0 for a Movie. */
          episodes: s.int(),
          /** The Releases this search has seen so far; `releases_seen` includes them. */
          releases: s.int(),
        }),
      ),
      /** The Releases of every search of the pass, those of the running one included as they come in. */
      releases_seen: s.int(),
      grabbed: s.int(),
      upgrades_done: s.int(),
      upgrades_total: s.int(),
    }),
  ),
  next_pass_at: s.nullable(s.instant()),
  last_pass: s.nullable(
    s.object({
      finished_at: s.instant(),
      searched: s.int(),
      grabbed: s.int(),
      releases_seen: s.int(),
      upgrades: s.int(),
      duration_ms: s.int(),
    }),
  ),
  upgrades_per_pass: s.int(),
  /** Each enabled indexer's budget, and what holds the sweeps back from it. */
  indexers: s.array(
    s.object({
      instance_id: s.int(),
      name: s.string(),
      search_used: s.int(),
      search_max: s.nullable(s.int()),
      gap_ms: s.int(),
      /** Slow answers have made the gap longer than the configured one. */
      gap_widened: s.boolean(),
      /** When the last search request queued on the gap is let go. */
      waiting_until: s.nullable(s.instant()),
      held: s.nullable(s.oneOf("request_limit", "backing_off", "budget")),
      held_until: s.nullable(s.instant()),
    }),
  ),
});

export const getSearchStatus = route({
  method: "GET",
  path: "/search/status",
  operationId: "getSearchStatus",
  summary:
    "The search sweep: what is due, the pass running now, the last one and the indexers",
  response: searchStatus,
});
