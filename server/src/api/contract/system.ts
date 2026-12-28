import { adoptionProgress } from "./adoption.ts";
import { route } from "./route.ts";
import * as s from "./schema.ts";

export const system = s.object({
  version: s.string(),
  commit: s.string(),
  api_major: s.int(),
  base_url: s.string(),
});

export const job = s.object({
  name: s.string(),
  status: s.oneOf("idle", "running", "disabled"),
  disabled_by: s.nullable(s.oneOf("github_check", "trash_auto_update")),
  runnable: s.boolean(),
  last_run: s.nullable(
    s.object({
      started_at: s.instant(),
      finished_at: s.instant(),
      duration_ms: s.int(),
      error: s.nullable(s.string()),
    }),
  ),
  recent_runs: s.array(
    s.object({
      started_at: s.instant(),
      finished_at: s.instant(),
      duration_ms: s.int(),
      error: s.nullable(s.string()),
    }),
  ),
  next_at: s.nullable(s.instant()),
  schedule: s.object({
    every_ms: s.int(),
    busy_every_ms: s.nullable(s.int()),
    runs_every_ms: s.nullable(s.int()),
  }),
  progress: s.nullable(s.object({ done: s.int(), total: s.int() })),
  outcome: s.nullable(
    s.object({ kind: s.string(), text: s.string(), at: s.instant() }),
  ),
});
export const jobList = s.object({ items: s.array(job) });

export const activity = s.object({
  /** Names of the loops mid-pass. */
  running: s.array(s.string()),
  passes: s.array(s.object({ name: s.string(), started_at: s.instant() })),
  /** The Adoption scan or commit running now. */
  adoption: s.nullable(adoptionProgress),
});

export const getSystem = route({
  method: "GET",
  path: "/system",
  operationId: "getSystem",
  summary: "Version and API major of this instance",
  public: "until_setup",
  response: system,
});
export const listJobs = route({
  method: "GET",
  path: "/jobs",
  operationId: "listJobs",
  summary: "The background jobs",
  response: jobList,
});
export const runJob = route({
  method: "POST",
  path: "/jobs/:name/run",
  operationId: "runJob",
  summary: "Run a background job now",
  params: s.object({ name: s.string() }),
  status: 202,
});
export const getActivity = route({
  method: "GET",
  path: "/activity",
  operationId: "getActivity",
  summary: "The background work running now",
  response: activity,
});
