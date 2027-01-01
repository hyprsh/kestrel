import { route } from "./route.ts";
import * as s from "./schema.ts";

/**
 * GET and PATCH /settings/{section}. A patch names only what changes. A section, or a display setting, that the Config
 * File declares says so in `from_config_file`, and a patch of it answers 409.
 */
function section<D, P>(
  name: string,
  operation: string,
  summary: string,
  document: s.Schema<D>,
  patch: s.Schema<P>,
) {
  const path = `/settings/${name}`;
  return {
    get: route({
      method: "GET",
      path,
      operationId: `get${operation}Settings`,
      summary,
      response: document,
    }),
    patch: route({
      method: "PATCH",
      path,
      operationId: `patch${operation}Settings`,
      summary: `Change: ${summary}`,
      body: patch,
      response: document,
    }),
  };
}

const folders = s.array(s.string());
export const rootFolders = section(
  "root-folders",
  "RootFolders",
  "Root folders",
  s.object({
    movies: folders,
    series: folders,
    /** Empty while Music is off. */
    music: folders,
    from_config_file: s.boolean(),
  }),
  s.object({
    movies: s.optional(folders),
    series: s.optional(folders),
    music: s.optional(folders),
  }),
);

const columns = [
  "score",
  "release",
  "quality",
  "languages",
  "formats",
  "size",
  "age",
  "indexer",
] as const;
type Sort = "best_first" | `${(typeof columns)[number]}_${"asc" | "desc"}`;
// Score descending is best first, so it has no value of its own.
export const sorts = [
  "best_first",
  ...columns.flatMap((c) => [`${c}_asc`, `${c}_desc`]),
].filter((v) => v !== "score_desc") as Sort[];

export const displayFields = {
  season_order: s.oneOf("oldest_first", "newest_first"),
  seasons_open: s.oneOf("latest_and_wanted", "all", "none"),
  manual_search_sort: s.oneOf(...sorts),
  upcoming_display: s.oneOf("agenda", "month"),
};
const kind = s.oneOf("all", "movie", "series");
export const upcomingFilters = s.object({
  kind,
  wanted_only: s.boolean(),
  hide_imported: s.boolean(),
});
export const upcomingFiltersPatch = s.object({
  kind: s.optional(kind),
  wanted_only: s.optional(s.boolean()),
  hide_imported: s.optional(s.boolean()),
});
export const displayPatch = s.object({
  season_order: s.optional(displayFields.season_order),
  seasons_open: s.optional(displayFields.seasons_open),
  manual_search_sort: s.optional(displayFields.manual_search_sort),
  upcoming_display: s.optional(displayFields.upcoming_display),
  upcoming_filters: s.optional(upcomingFiltersPatch),
});
export const display = section(
  "display",
  "Display",
  "View defaults",
  s.object({
    ...displayFields,
    upcoming_filters: upcomingFilters,
    from_config_file: s.object({
      season_order: s.boolean(),
      seasons_open: s.boolean(),
      manual_search_sort: s.boolean(),
      upcoming_display: s.boolean(),
      upcoming_filters: s.boolean(),
    }),
  }),
  displayPatch,
);

export const reverseProxy = section(
  "reverse-proxy",
  "ReverseProxy",
  "Reverse-proxy login",
  s.object({
    enabled: s.boolean(),
    trusted_proxies: s.array(s.string()),
    header: s.string(),
    /** Addresses that sent the header without being trusted, newest first. */
    untrusted: s.array(
      s.object({
        ip: s.string(),
        value: s.string(),
        count: s.int(),
        last_seen: s.instant(),
      }),
    ),
    from_config_file: s.boolean(),
  }),
  s.object({
    enabled: s.optional(s.boolean()),
    trusted_proxies: s.optional(s.array(s.string())),
    header: s.optional(s.string()),
  }),
);

const primaryLanguage = s.oneOf("en", "de", "fr");
export const languageRegion = section(
  "language-region",
  "LanguageRegion",
  "Primary Language and release-date country",
  s.object({
    primary_language: primaryLanguage,
    release_date_country: s.string(),
    from_config_file: s.boolean(),
  }),
  /** A new Language without a country moves the country to the Language's own. */
  s.object({
    primary_language: s.optional(primaryLanguage),
    release_date_country: s.optional(s.string()),
  }),
);

export const metadata = section(
  "metadata",
  "Metadata",
  "Your own TMDB and TheTVDB keys",
  s.object({ tmdb_api_key_set: s.boolean(), tvdb_api_key_set: s.boolean() }),
  /** A key left out stays; "" clears the override. */
  s.object({
    tmdb_api_key: s.optional(s.string()),
    tvdb_api_key: s.optional(s.string()),
  }),
);

export const youtube = section(
  "youtube",
  "Youtube",
  "A YouTube account's cookies, asked with after YouTube refused without them. They are never returned",
  s.object({
    /** `new` until YouTube accepted them once; `rejected` ones are deleted. */
    state: s.oneOf("none", "new", "accepted", "rejected"),
    /** When YouTube last accepted them. */
    accepted_at: s.nullable(s.instant()),
  }),
  /** The text of a cookies.txt; "" removes them. */
  s.object({ cookies: s.string() }),
);

export const pauseGrabs = section(
  "pause-grabs",
  "PauseGrabs",
  "Pause Grabs: nothing is grabbed automatically; searches still run and a Grab by hand goes through",
  s.object({ paused: s.boolean(), from_config_file: s.boolean() }),
  s.object({ paused: s.optional(s.boolean()) }),
);
