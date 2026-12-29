// Adoption takes over files already on disk: a scan builds one plan, the admin reviews and edits it, and a commit
// adopts what is ticked.
import { route } from "./route.ts";
import * as s from "./schema.ts";

const state = s.oneOf("idle", "scanning", "planned", "committing");
/** How the Titles a commit adds are monitored: `future` follows a Series from today on, and monitors a Movie. */
const monitor = s.oneOf("all", "future", "none");
const status = s.oneOf("matched", "needs_choice", "skipped");
const skipReason = s.oneOf(
  "invalid",
  "no_video",
  "no_enabled_profile",
  "not_on_tvdb",
);
const outcome = s.oneOf(
  "adopted",
  "failed",
  "skipped",
  "not_chosen",
  "unticked",
);
const filter = s.oneOf(
  "all",
  "needs_choice",
  "matched",
  "duplicate",
  "replacement",
  "skipped",
);

export const adoptionProgress = s.object({
  state,
  done: s.int(),
  total: s.int(),
  /** The entry the running scan or commit works on; `title` is set while a commit moves it. */
  current: s.nullable(
    s.object({
      entry: s.string(),
      step: s.oneOf("probing", "matching", "moving"),
      files: s.nullable(s.int()),
      title: s.nullable(s.string()),
    }),
  ),
});

const summary = s.object({
  matched: s.int(),
  needs_choice: s.int(),
  skipped: s.int(),
  duplicate: s.int(),
  replacement: s.int(),
  /** The rows a commit would adopt: matched, ticked, with a file that is not left in place. */
  adopting: s.int(),
});

export const adoption = s.object({
  state,
  monitor,
  /** Changes with every edit of the plan; a commit names the one it reviewed. */
  revision: s.int(),
  progress: s.object({
    done: s.int(),
    total: s.int(),
    current: adoptionProgress.fields.current,
  }),
  summary,
  /** Why the last scan could not finish. */
  error: s.nullable(s.string()),
  scanned_at: s.nullable(s.instant()),
  /** What the commits since the last scan did. */
  result: s.nullable(
    s.object({
      adopted: s.int(),
      failed: s.int(),
      title_ids: s.array(s.int()),
      outcomes: s.object({
        adopted: s.int(),
        failed: s.int(),
        skipped: s.int(),
        not_chosen: s.int(),
        unticked: s.int(),
      }),
    }),
  ),
});

export const adoptionFile = s.object({
  path: s.string(),
  /** The path it gets under the naming scheme. */
  to: s.string(),
  size: s.int(),
  /** The Version it becomes the file of: UHD for a 2160p file, else HD. */
  resolution: s.oneOf("hd", "uhd"),
  /** The Profile that Version has or gets; null for a file that is left in place as `unmatched` or `no_enabled_profile`. */
  profile_key: s.nullable(s.string()),
  score: s.int(),
  action: s.oneOf("create", "fill", "replace"),
  /** The Score of the file `replace` would replace. */
  held_score: s.nullable(s.int()),
  /** The Profile does not accept it: once adopted it counts as Wanted, and a Release that fits replaces it. */
  misfit: s.boolean(),
  ticked: s.boolean(),
  /** Why the file stays where it is whatever is ticked. */
  left: s.nullable(
    s.oneOf("duplicate", "path_occupied", "unmatched", "no_enabled_profile"),
  ),
  episodes: s.array(s.object({ season: s.int(), number: s.int() })),
  subtitles: s.array(s.object({ from: s.string(), to: s.string() })),
});

export const adoptionRow = s.object({
  id: s.int(),
  kind: s.oneOf("movie", "series"),
  status,
  skip_reason: s.nullable(skipReason),
  /** The folder or loose file in the Root folder. */
  entry: s.string(),
  ticked: s.boolean(),
  /** The row's own choice; null when it follows the plan's. */
  monitor: s.nullable(monitor),
  match: s.nullable(
    s.object({
      tmdb_id: s.int(),
      tvdb_id: s.nullable(s.int()),
      title: s.string(),
      year: s.nullable(s.int()),
      /** The tracked Title the files join; null when adopting adds it. */
      title_id: s.nullable(s.int()),
      has_poster: s.boolean(),
      source: s.oneOf("tag", "name", "chosen"),
      folder: s.string(),
    }),
  ),
  /** Best first; a `confident` one may be accepted without a look. */
  candidates: s.array(
    s.object({
      tmdb_id: s.int(),
      title: s.string(),
      year: s.nullable(s.int()),
      suggested: s.boolean(),
      confident: s.boolean(),
    }),
  ),
  files: s.array(adoptionFile),
  /** What became of the row after a commit; null while it is under review. */
  outcome: s.nullable(outcome),
  error: s.nullable(s.string()),
});

const rowId = s.object({ id: s.int() });

export const getAdoption = route({
  method: "GET",
  path: "/adoption",
  operationId: "getAdoption",
  summary: "The Adoption scan and plan",
  response: adoption,
});
export const patchAdoption = route({
  method: "PATCH",
  path: "/adoption",
  operationId: "patchAdoption",
  summary: "Choose how the plan's Titles are monitored",
  body: s.object({ monitor }),
  response: adoption,
});
export const discardAdoption = route({
  method: "DELETE",
  path: "/adoption",
  operationId: "discardAdoption",
  summary: "Throw the plan away",
});
export const scanAdoption = route({
  method: "POST",
  path: "/adoption/scan",
  operationId: "scanAdoption",
  summary: "Scan the Root folders for files to adopt",
  /** All of them when left out. */
  body: s.optional(
    s.object({
      root_folders: s.optional(s.nullable(s.array(s.string(), { max: 1000 }))),
    }),
  ),
  response: adoption,
  status: 202,
});
export const listAdoptionRows = route({
  method: "GET",
  path: "/adoption/rows",
  operationId: "listAdoptionRows",
  summary: "The rows of the plan: matched, then needs choice, then skipped",
  /** `outcome` asks for the rows a commit kept instead of those under review. */
  query: s.object({
    filter: s.optional(filter),
    outcome: s.optional(outcome),
    limit: s.optional(s.int({ min: 1, max: 10000 })),
    cursor: s.optional(s.string()),
  }),
  response: s.object({
    items: s.array(adoptionRow),
    next_cursor: s.nullable(s.string()),
    total: s.int(),
    counts: summary,
  }),
});
export const bulkAdoptionRows = route({
  method: "POST",
  path: "/adoption/rows/bulk",
  operationId: "bulkAdoptionRows",
  summary: "Change many rows of the plan at once",
  /** Names `row_ids` or `filter`. */
  body: s.object({
    action: s.oneOf("tick", "untick", "accept_suggested", "set_monitor"),
    monitor: s.optional(monitor),
    row_ids: s.optional(s.array(s.int(), { max: 10000 })),
    filter: s.optional(filter),
  }),
  response: s.object({
    revision: s.int(),
    items: s.array(
      s.object({
        row_id: s.int(),
        result: s.oneOf("changed", "left", "failed"),
        reason: s.nullable(
          s.oneOf(
            "already",
            "no_such_row",
            "not_matched",
            "not_needs_choice",
            "no_suggestion",
            "not_confident",
            "not_settleable",
            "tracked",
          ),
        ),
        message: s.nullable(s.string()),
        status: s.nullable(status),
        skip_reason: s.nullable(skipReason),
      }),
    ),
  }),
});
export const patchAdoptionRow = route({
  method: "PATCH",
  path: "/adoption/rows/:id",
  operationId: "patchAdoptionRow",
  summary: "Tick a row or settle its match",
  params: rowId,
  body: s.object({
    ticked: s.optional(s.boolean()),
    monitor: s.optional(monitor),
    /** Settles or corrects the match: the row is planned again against it. */
    tmdb_id: s.optional(s.int({ min: 1 })),
    files: s.optional(
      s.array(s.object({ path: s.string(), ticked: s.boolean() }), {
        max: 100000,
      }),
    ),
  }),
  response: adoptionRow,
});
export const commitAdoption = route({
  method: "POST",
  path: "/adoption/commit",
  operationId: "commitAdoption",
  summary: "Adopt the ticked rows",
  body: s.object({ revision: s.int(), monitor: s.optional(monitor) }),
  response: adoption,
  status: 202,
});
export const retryAdoption = route({
  method: "POST",
  path: "/adoption/retry",
  operationId: "retryAdoption",
  summary: "Plan the entries that failed again",
  response: adoption,
  status: 202,
});
export const reopenAdoption = route({
  method: "POST",
  path: "/adoption/reopen",
  operationId: "reopenAdoption",
  summary: "Put the entries nobody chose back in the plan",
  response: adoption,
});
