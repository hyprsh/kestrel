import { route } from "./route.ts";
import * as s from "./schema.ts";

const day = s.string();
const nullableInt = s.nullable(s.int());
const range = s.oneOf("7d", "30d", "90d");

export const stats = s.object({
  range,
  /** The first and last UTC day of the range. */
  from: day,
  to: day,
  /** Now, whatever the range. */
  library: s.object({
    titles: s.int(),
    movies: s.int(),
    series: s.int(),
    bytes: s.int(),
  }),
  /** Wanted Versions now; `long_missing` those Wanted for over 90 days. */
  wanted: s.object({ count: s.int(), long_missing: s.int() }),
  grabs: s.object({
    imported: s.int(),
    failed: s.int(),
    per_day: s.array(s.object({ day, imported: s.int(), failed: s.int() })),
    /** The chart columns: a day each for 7 days, a week each for 30 and 90. */
    columns: s.array(
      s.object({ from: day, to: day, imported: s.int(), failed: s.int() }),
    ),
  }),
  /** The median from becoming Wanted to the Import that filled it, against the range before. */
  time_to_fill: s.object({
    median_seconds: nullableInt,
    previous_median_seconds: nullableInt,
    fills: s.int(),
  }),
  indexers: s.array(
    s.object({
      id: s.int(),
      name: s.string(),
      imported: s.int(),
      failed: s.int(),
      searches: s.int(),
      hit_rate: s.nullable(s.number()),
      median_answer_ms: nullableInt,
    }),
  ),
  /** The most imported Grabs among the indexers with a `hit_rate` of at least 0.5. */
  best_indexer_id: nullableInt,
  download_client: s.object({
    state: s.oneOf("ok", "failing", "none"),
    name: s.nullable(s.string()),
    completed: s.int(),
    failed: s.int(),
    avg_bytes_per_second: s.nullable(s.number()),
    current_bytes_per_second: nullableInt,
    median_download_seconds: nullableInt,
    speed_per_day: s.array(
      s.object({ day, to: day, bytes_per_second: s.nullable(s.number()) }),
    ),
  }),
  quality: s.array(
    s.object({
      resolution: s.oneOf("hd", "uhd"),
      files: s.int(),
      remux_bluray: s.int(),
      web_dl: s.int(),
      webrip_or_lower: s.int(),
    }),
  ),
  /** Files below their Profile's cutoff. */
  below_cutoff: s.int(),
  release_groups: s.array(s.object({ name: s.string(), files: s.int() })),
  requests: s.object({
    total: s.int(),
    searching: s.int(),
    median_fulfil_seconds: nullableInt,
    requesters: s.array(
      s.object({
        name: s.string(),
        source: s.string(),
        requests: s.int(),
        done: s.int(),
      }),
    ),
  }),
  storage: s.object({
    disks: s.array(
      s.object({ path: s.string(), free_bytes: s.int(), total_bytes: s.int() }),
    ),
    free_bytes: s.int(),
    total_bytes: s.int(),
    growth_bytes_per_week: nullableInt,
    series_share: s.nullable(s.number()),
    months_until_full: s.nullable(s.number()),
  }),
});

export const getStats = route({
  method: "GET",
  path: "/stats",
  operationId: "getStats",
  summary: "Statistics (the Overview's dashboard)",
  query: s.object({ range: s.optional(range) }),
  response: stats,
});
