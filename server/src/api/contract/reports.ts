// Reports: a problem with a Version's file, so that Kestrel blocklists its Release and replaces it.
import { requestTitle } from "./requests.ts";
import { route } from "./route.ts";
import * as s from "./schema.ts";

const resolution = s.oneOf("hd", "uhd");
export const reportStatus = s.oneOf("open", "resolved");

export const report = s.object({
  id: s.int(),
  source: s.string(),
  source_ref: s.string(),
  title_id: s.int(),
  version_id: s.int(),
  resolution,
  target: s.oneOf("movie", "season", "episode"),
  /** TheTVDB's numbers; null where the target has none. */
  season: s.nullable(s.int()),
  episode: s.nullable(s.int()),
  category: s.string(),
  reporter: s.string(),
  message: s.string(),
  status: reportStatus,
  /** What Kestrel did last, for the admin. */
  note: s.string(),
  created_at: s.instant(),
  updated_at: s.instant(),
});

export const createReport = route({
  method: "POST",
  path: "/reports",
  operationId: "createReport",
  summary:
    "Report a file: 201 for a new Report, 200 for one already stored under this source and source_ref",
  body: s.object({
    source: s.string(),
    source_ref: s.string(),
    title: requestTitle,
    /** `series` is refused as `unsupported_target`: report the season or the episode. */
    target: s.oneOf("movie", "series", "season", "episode"),
    season: s.optional(s.nullable(s.int({ min: 0 }))),
    episode: s.optional(s.nullable(s.int({ min: 0 }))),
    /** Whose numbers season and episode are: "tvdb", "tmdb"; left out when the source cannot tell. */
    numbering: s.optional(s.nullable(s.string())),
    /** Finds an episode numbered another way, as does its air date (YYYY-MM-DD). */
    episode_tvdb_id: s.optional(s.nullable(s.int())),
    episode_air_date: s.optional(s.nullable(s.string())),
    /** The resolution of the file played, such as "2160p": it picks the Version when the Title has both. */
    played_resolution: s.optional(s.nullable(s.string())),
    category: s.string(),
    reporter: s.string(),
    message: s.optional(s.nullable(s.string())),
  }),
  response: report,
  status: 201,
});

export const listReports = route({
  method: "GET",
  path: "/reports",
  operationId: "listReports",
  summary: "The named Reports, or the one stored for a source’s reference",
  query: s.object({
    id: s.optional(s.array(s.int(), { max: 100 })),
    source: s.optional(s.string()),
    source_ref: s.optional(s.string()),
  }),
  response: s.object({ items: s.array(report) }),
});

export const patchReport = route({
  method: "PATCH",
  path: "/reports/:id",
  operationId: "patchReport",
  summary:
    "Resolve a Report, or open a resolved one again because its new file is bad too",
  params: s.object({ id: s.int() }),
  body: s.object({ status: reportStatus }),
  response: report,
});
