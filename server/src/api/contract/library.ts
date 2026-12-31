import { route } from "./route.ts";
import { report } from "./reports.ts";
import * as s from "./schema.ts";

const kind = s.oneOf("movie", "series");
const resolution = s.oneOf("hd", "uhd");
const state = s.oneOf(
  "wanted",
  "filled",
  "downloading",
  "unmonitored",
  "unreleased",
);
const seriesMonitor = s.oneOf("all", "future", "none");
/**
 * Whether Upgrades still look for a better file than the one held. Null where that does not apply: no fitting file, not
 * monitored, a Special (never searched on its own), or a Profile with no Cutoff, whose Upgrades never stop.
 */
const cutoff = s.nullable(s.oneOf("below", "at"));
const versionSearch = {
  /** When a Version with something Wanted is next searched, due now if that has passed. Null when no search will come. */
  next_search_at: s.nullable(s.instant()),
  /** A Filled Version's: "below" while any of its files is. Null for any other, as what is Wanted is searched first. */
  cutoff,
};
const id = s.object({ id: s.int() });
const day = s.string();

/** A Title's Version in HD and in UHD, each null where it has none. */
const perResolution = <T>(of: s.Schema<T>) =>
  s.object({ hd: s.nullable(of), uhd: s.nullable(of) });

/** What a stored file is, read off its release name and its probe. */
const fileFacts = {
  quality: s.nullable(s.string()),
  /** The audio languages the probe found, in English, in track order. */
  languages: s.array(s.string()),
  video_codec: s.nullable(s.string()),
  hdr: s.nullable(s.string()),
  audio_codec: s.nullable(s.string()),
  audio_channels: s.nullable(s.string()),
  release_group: s.nullable(s.string()),
  /** The Custom Formats it matches under its Version's Profile. */
  custom_formats: s.array(s.object({ name: s.string(), score: s.int() })),
};

const rowVersion = s.object({
  id: s.int(),
  profile_key: s.string(),
  state,
  long_missing: s.boolean(),
  wanted_since: s.nullable(s.instant()),
  ...versionSearch,
  /** A Series' regular episodes that hold a file and that have aired; null for a Movie. */
  episodes_have: s.nullable(s.int()),
  episodes_aired: s.nullable(s.int()),
});

export const titleRow = s.object({
  id: s.int(),
  kind,
  title: s.string(),
  primary_title: s.string(),
  year: s.nullable(s.int()),
  has_poster: s.boolean(),
  monitored: s.boolean(),
  added_at: s.instant(),
  /** Bytes its files take. */
  size: s.int(),
  searched_at: s.nullable(s.instant()),
  wanted_since: s.nullable(s.instant()),
  /** A Series' episodes Wanted in any Version, each counted once; null for a Movie. */
  wanted_episodes: s.nullable(
    s.object({
      wanted: s.int(),
      long_missing: s.int(),
      seasons: s.array(s.int()),
    }),
  ),
  versions: perResolution(rowVersion),
});

/** What the last search that asked the indexers found. */
const lastSearch = s.object({
  at: s.instant(),
  /** The Releases it saw; for an episode those that named it. */
  releases: s.int(),
  outcome: s.oneOf("grabbed", "nothing_fit", "no_indexer", "error"),
  /** How many Releases each rejection applied to, the most common first. `detail` names the one language. */
  reasons: s.array(
    s.object({
      code: s.string(),
      detail: s.nullable(s.string()),
      count: s.int(),
    }),
  ),
  /** It was looking for an Upgrade. */
  upgrade: s.boolean(),
});

const coverage = s.object({
  episodes: s.int(),
  filled: s.int(),
  wanted: s.int(),
  long_missing: s.int(),
  unmonitored: s.int(),
  downloading: s.int(),
  downloading_long_missing: s.int(),
  size: s.int(),
});

export const versionDetail = s.object({
  id: s.int(),
  /** The open Reports on its files, oldest first. */
  reports: s.array(report),
  profile_key: s.string(),
  state,
  long_missing: s.boolean(),
  wanted_since: s.nullable(s.instant()),
  ...versionSearch,
  added_at: s.instant(),
  /** A Movie's file; a Series Version holds one per episode, which the episode list shows. */
  file: s.nullable(
    s.object({
      path: s.string(),
      size: s.int(),
      release_name: s.string(),
      score: s.nullable(s.int()),
      imported_at: s.instant(),
      misfit: s.boolean(),
      ...fileFacts,
    }),
  ),
  /** A Series Version's; null for a Movie. */
  coverage: s.nullable(coverage),
  last_search: s.nullable(lastSearch),
});

const rating = s.object({
  source: s.oneOf("tmdb"),
  value: s.number(),
  scale: s.int(),
  votes: s.int(),
  url: s.string(),
});
const releaseDate = s.object({
  country: s.string(),
  type: s.oneOf(
    "premiere",
    "theatrical_limited",
    "theatrical",
    "digital",
    "physical",
    "tv",
  ),
  date: day,
  certification: s.nullable(s.string()),
});

export const titleDetail = s.object({
  id: s.int(),
  /** The accepted Requests that brought or touched the Title, oldest first. */
  requests: s.array(
    s.object({
      id: s.int(),
      source: s.string(),
      requester_name: s.string(),
      created_at: s.instant(),
    }),
  ),
  kind,
  tmdb_id: s.nullable(s.int()),
  tvdb_id: s.nullable(s.int()),
  imdb_id: s.nullable(s.string()),
  title: s.string(),
  original_title: s.string(),
  primary_title: s.string(),
  year: s.nullable(s.int()),
  original_language: s.nullable(s.string()),
  overview: s.string(),
  runtime_minutes: s.nullable(s.int()),
  has_poster: s.boolean(),
  monitored: s.boolean(),
  metadata_frozen: s.boolean(),
  root_folder: s.string(),
  folder: s.nullable(s.string()),
  added_at: s.instant(),
  refreshed_at: s.instant(),
  /** TheTVDB's "continuing", "ended" or "upcoming". */
  series_status: s.nullable(s.string()),
  certification: s.nullable(s.string()),
  series_monitor: s.nullable(seriesMonitor),
  monitor_new_seasons: s.nullable(s.boolean()),
  monitor_specials: s.nullable(s.boolean()),
  /** Whether a new episode is wanted in UHD too; null for a Movie. */
  uhd_new_episodes: s.nullable(s.boolean()),
  /** `uhd`: whether the UHD Version wants any episode of the season. */
  seasons: s.array(
    s.object({ number: s.int(), monitored: s.boolean(), uhd: s.boolean() }),
  ),
  release_dates: s.array(releaseDate),
  ratings: s.array(rating),
  versions: perResolution(versionDetail),
});

const episodeCell = s.object({
  state,
  score: s.nullable(s.int()),
  cutoff,
  long_missing: s.boolean(),
  last_search: s.nullable(lastSearch),
  file: s.nullable(
    s.object({
      id: s.int(),
      path: s.string(),
      size: s.int(),
      release_name: s.string(),
      imported_at: s.instant(),
      episode_ids: s.array(s.int()),
      ...fileFacts,
    }),
  ),
});

export const episode = s.object({
  id: s.int(),
  season: s.int(),
  number: s.int(),
  /** The original title; "" for a Placeholder Episode. */
  name: s.string(),
  primary_name: s.string(),
  air_date: s.nullable(day),
  monitored: s.boolean(),
  /** Whether the UHD Version wants it while it is monitored. */
  uhd: s.boolean(),
  /** Added because a Release named it before TheTVDB listed it. */
  placeholder: s.boolean(),
  versions: perResolution(episodeCell),
});

export const lookup = route({
  method: "GET",
  path: "/lookup",
  operationId: "lookup",
  summary: "Search TMDB for something to add",
  query: s.object({ q: s.string(), kind: s.optional(kind) }),
  response: s.object({
    did_you_mean: s.nullable(s.string()),
    items: s.array(
      s.object({
        kind,
        tmdb_id: s.int(),
        tvdb_id: s.nullable(s.int()),
        title: s.string(),
        year: s.nullable(s.int()),
        poster: s.nullable(s.string()),
        ratings: s.array(rating),
        origin_country: s.nullable(s.string()),
        network: s.nullable(s.string()),
        seasons: s.nullable(s.int()),
        runtime_minutes: s.nullable(s.int()),
        in_library: s.nullable(s.int()),
        addable: s.boolean(),
        not_addable_reason: s.nullable(
          s.oneOf("not_on_tvdb", "tvdb_unavailable"),
        ),
      }),
    ),
  }),
});

export const lookupTitle = route({
  method: "GET",
  path: "/lookup/:kind/:tmdb_id",
  operationId: "lookupTitle",
  summary:
    "One search result in full, with the Profiles it would be added under",
  params: s.object({ kind, tmdb_id: s.int({ min: 1 }) }),
  response: s.object({
    kind,
    tmdb_id: s.int(),
    title: s.string(),
    year: s.nullable(s.int()),
    overview: s.string(),
    poster: s.nullable(s.string()),
    runtime_minutes: s.nullable(s.int()),
    genres: s.array(s.string()),
    certification: s.nullable(s.string()),
    certification_country: s.nullable(s.string()),
    ratings: s.array(rating),
    in_library: s.nullable(s.int()),
    /** The Version defaults for the kind. */
    versions: perResolution(s.string()),
  }),
});

export const linkSeries = route({
  method: "PUT",
  path: "/lookup/series/:tmdb_id/tvdb",
  operationId: "linkSeries",
  summary:
    "Set by hand which TheTVDB Series a TMDB Series is, when Kestrel cannot find it",
  params: s.object({ tmdb_id: s.int({ min: 1 }) }),
  /** A TheTVDB id, or a link to the Series on thetvdb.com. */
  body: s.object({ tvdb: s.string() }),
  response: s.object({ tvdb_id: s.int(), name: s.string() }),
});

export const lookupSeriesOverview = route({
  method: "GET",
  path: "/lookup/series/:tmdb_id/overview",
  operationId: "lookupSeriesOverview",
  summary:
    "A Series' seasons on TheTVDB, apart from the rest of the lookup so that it never holds that up",
  params: s.object({ tmdb_id: s.int({ min: 1 }) }),
  response: s.object({
    status: s.nullable(s.string()),
    network: s.nullable(s.string()),
    /** The TheTVDB id, when it was set by hand. */
    by_hand: s.optional(s.int()),
    first_aired: s.nullable(day),
    last_aired: s.nullable(day),
    latest_season: s.nullable(s.int()),
    seasons: s.array(
      s.object({
        number: s.int(),
        episodes: s.int(),
        first_aired: s.nullable(day),
        last_aired: s.nullable(day),
      }),
    ),
  }),
});

export const listTitles = route({
  method: "GET",
  path: "/titles",
  operationId: "listTitles",
  summary: "The Library, newest first",
  query: s.object({
    kind: s.optional(kind),
    q: s.optional(s.string()),
    wanted: s.optional(s.boolean()),
    long_missing: s.optional(s.boolean()),
    sort: s.optional(s.oneOf("added_at", "wanted_since")),
    cursor: s.optional(s.string()),
    limit: s.optional(s.int({ min: 1, max: 10000 })),
  }),
  response: s.object({
    items: s.array(titleRow),
    next_cursor: s.nullable(s.string()),
  }),
});

export const addTitle = route({
  method: "POST",
  path: "/titles",
  operationId: "addTitle",
  summary: "Add a Movie or Series",
  body: s.object({
    kind,
    tmdb_id: s.int({ min: 1 }),
    /** The Profile of each Version; null for none. Left out, the Version defaults. */
    versions: s.optional(
      s.object({
        hd: s.optional(s.nullable(s.string())),
        uhd: s.optional(s.nullable(s.string())),
      }),
    ),
    root_folder: s.optional(s.string()),
    series_monitor: s.optional(seriesMonitor),
    /** The seasons to monitor now, Specials when named. series_monitor then only decides seasons not yet airing. */
    seasons: s.optional(s.array(s.int({ min: 0 }), { max: 500 })),
  }),
  response: titleDetail,
  status: 201,
});

export const getTitle = route({
  method: "GET",
  path: "/titles/:id",
  operationId: "getTitle",
  summary: "One Title",
  params: id,
  response: titleDetail,
});

export const patchTitle = route({
  method: "PATCH",
  path: "/titles/:id",
  operationId: "patchTitle",
  summary:
    "Change a Title's monitoring, freeze its metadata or move it to another Root folder",
  params: id,
  body: s.object({
    /** A Movie's; a Series is monitored through series_monitor. */
    monitored: s.optional(s.boolean()),
    series_monitor: s.optional(seriesMonitor),
    monitor_new_seasons: s.optional(s.boolean()),
    monitor_specials: s.optional(s.boolean()),
    uhd_new_episodes: s.optional(s.boolean()),
    metadata_frozen: s.optional(s.boolean()),
    /** Another Root folder of the kind, on the same filesystem: the Title's folder moves there. */
    root_folder: s.optional(s.string()),
  }),
  response: titleDetail,
});

export const removeTitle = route({
  method: "DELETE",
  path: "/titles/:id",
  operationId: "removeTitle",
  summary:
    "Remove a Title from the Library and cancel its downloads; its files stay on disk unless asked",
  params: id,
  query: s.object({ delete_files: s.optional(s.boolean()) }),
});

export const refreshTitle = route({
  method: "POST",
  path: "/titles/:id/refresh",
  operationId: "refreshTitle",
  summary:
    "Start a refresh of a Title's metadata; a frozen Title is left as it is",
  params: id,
  status: 202,
});

const versionParams = s.object({ id: s.int(), resolution });

export const bulkTitles = route({
  method: "POST",
  path: "/titles/bulk",
  operationId: "bulkTitles",
  summary: "One change to many Titles, answered per Title",
  body: s.object({
    action: s.oneOf(
      "monitor",
      "switch_profile",
      "add_version",
      "remove_version",
      "search",
      "refresh",
      "freeze",
      "remove",
    ),
    title_ids: s.array(s.int()),
    /** `monitor`: whether to. A Series gets `series_monitor`, or keeps its mode, or `all`. */
    monitored: s.optional(s.boolean()),
    series_monitor: s.optional(seriesMonitor),
    /** `switch_profile`, `add_version`, `remove_version`. */
    resolution: s.optional(resolution),
    profile_key: s.optional(s.string()),
    /** `remove`, `remove_version`: delete the files from disk too. */
    delete_files: s.optional(s.boolean()),
    /** `freeze`. */
    frozen: s.optional(s.boolean()),
  }),
  response: s.object({
    items: s.array(
      s.object({
        title_id: s.int(),
        outcome: s.oneOf("changed", "skipped", "failed"),
        reason: s.nullable(
          s.oneOf(
            "unchanged",
            "not_found",
            "no_version",
            "slot_taken",
            "profile_kind",
            "nothing_wanted",
            "frozen",
            "download_client",
            "internal",
          ),
        ),
        message: s.nullable(s.string()),
      }),
    ),
  }),
});

export const putVersion = route({
  method: "PUT",
  path: "/titles/:id/versions/:resolution",
  operationId: "putVersion",
  summary: "Add the HD or UHD Version, or switch its Profile",
  params: versionParams,
  body: s.object({ profile_key: s.string() }),
  response: versionDetail,
});

export const removeVersion = route({
  method: "DELETE",
  path: "/titles/:id/versions/:resolution",
  operationId: "removeVersion",
  summary:
    "Stop keeping the HD or UHD Version and cancel its downloads; its files stay on disk unless asked",
  params: versionParams,
  query: s.object({ delete_files: s.optional(s.boolean()) }),
});

export const listEpisodes = route({
  method: "GET",
  path: "/titles/:id/episodes",
  operationId: "listEpisodes",
  summary: "A Series' episodes in aired order",
  params: id,
  response: s.object({ items: s.array(episode) }),
});

export const monitorEpisodes = route({
  method: "POST",
  path: "/titles/:id/episodes/monitor",
  operationId: "monitorEpisodes",
  summary:
    "Monitor or unmonitor episodes, or take them into or out of the UHD Version",
  params: id,
  /** At least one of `monitored` and `uhd`. */
  body: s.object({
    episode_ids: s.array(s.int(), { max: 10000 }),
    monitored: s.optional(s.boolean()),
    uhd: s.optional(s.boolean()),
  }),
});

export const patchSeason = route({
  method: "PATCH",
  path: "/titles/:id/seasons/:season",
  operationId: "patchSeason",
  summary:
    "Monitor or unmonitor a season, or take it into or out of the UHD Version",
  params: s.object({ id: s.int(), season: s.int({ min: 0 }) }),
  /** At least one of the two. */
  body: s.object({
    monitored: s.optional(s.boolean()),
    uhd: s.optional(s.boolean()),
  }),
});

export const getPoster = route({
  method: "GET",
  path: "/titles/:id/poster",
  operationId: "getPoster",
  summary: "A Title's poster",
  params: id,
  contentType: "image/jpeg",
});

const upcomingVersion = s.object({
  id: s.int(),
  state,
  long_missing: s.boolean(),
  wanted_since: s.nullable(s.instant()),
  /** The held file's; null unless filled. */
  quality: s.nullable(s.string()),
});
const releaseKind = s.oneOf("theatrical", "digital", "physical");
const agendaTitle = {
  kind,
  title_id: s.int(),
  title: s.string(),
  year: s.nullable(s.int()),
  has_poster: s.boolean(),
  network: s.nullable(s.string()),
  versions: perResolution(upcomingVersion),
};

export const upcoming = s.object({
  from: day,
  to: day,
  items: s.array(
    s.object({
      ...agendaTitle,
      date: day,
      /** The episode's, else the Title's. */
      overview: s.string(),
      monitored: s.boolean(),
      released: s.boolean(),
      /** A Movie's release on this day; null for an episode. */
      release: s.nullable(
        s.object({
          type: releaseKind,
          /** The day it becomes searchable in the release-date country. */
          searchable_from: s.nullable(day),
          /** Whether this is the date that makes it searchable. */
          searchable: s.boolean(),
          dates: s.array(s.object({ type: releaseKind, date: day })),
        }),
      ),
      episode: s.nullable(
        s.object({
          id: s.int(),
          season: s.int(),
          number: s.int(),
          name: s.string(),
          air_at: s.nullable(s.instant()),
          markers: s.array(
            s.oneOf(
              "series_premiere",
              "season_premiere",
              "season_finale",
              "special",
            ),
          ),
        }),
      ),
    }),
  ),
  /** Monitored Titles with something expected but no date yet, by name. */
  undated: s.array(
    s.object({
      ...agendaTitle,
      reason: s.oneOf("no_air_date", "no_release_date", "announced"),
      /** How many monitored episodes have no air date. */
      episodes: s.nullable(s.int()),
    }),
  ),
});

export const listUpcoming = route({
  method: "GET",
  path: "/upcoming",
  operationId: "listUpcoming",
  summary:
    "Episodes airing and Movie release dates in a window of days, by default today and 30 days on, in UTC",
  query: s.object({
    from: s.optional(day),
    to: s.optional(day),
    unmonitored: s.optional(s.boolean()),
  }),
  response: upcoming,
});

export const recent = s.object({
  items: s.array(
    s.object({
      title_id: s.int(),
      title: s.string(),
      year: s.nullable(s.int()),
      kind,
      has_poster: s.boolean(),
      resolution,
      release_name: s.string(),
      score: s.nullable(s.int()),
      /** What an upgrade gained over the file it replaced; null for a first Import. */
      score_delta: s.nullable(s.int()),
      files: s.int(),
      is_upgrade: s.boolean(),
      imported_at: s.instant(),
    }),
  ),
  /** The Imports of the last 7 days. */
  total: s.int(),
});

export const listRecentlyAdded = route({
  method: "GET",
  path: "/recent",
  operationId: "listRecentlyAdded",
  summary: "The latest Imports",
  response: recent,
});
