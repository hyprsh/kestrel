import type { Adoption } from "../adoption/adoption.ts";
import type { History } from "../history/history.ts";
import { routineDays } from "../history/history.ts";
import type { Run, Runner } from "../jobs/runner.ts";
import * as events from "./contract/events.ts";
import * as contract from "./contract/system.ts";
import { apiMajor, type Reply } from "./contract/route.ts";
import { notFound, Problem } from "./problem.ts";
import { handle, type Handler } from "./router.ts";

export const iso = (ms: number) => new Date(ms).toISOString();

export interface SystemDeps {
  version: string;
  commit: string;
  baseUrl: string;
  history: History;
  jobs: Runner;
  adoption?: Adoption;
}

export function jobList(jobs: Runner): Reply<typeof contract.listJobs> {
  const run = (r: Run) => ({
    started_at: iso(r.startedAt),
    finished_at: iso(r.finishedAt),
    duration_ms: r.finishedAt - r.startedAt,
    error: r.error,
  });
  return {
    items: jobs.list().map((j) => {
      const disabledBy = j.loop.disabledBy?.() ?? null;
      const last = j.recent.at(-1);
      return {
        name: j.loop.name,
        status:
          j.startedAt !== null ? "running" : disabledBy ? "disabled" : "idle",
        disabled_by: j.startedAt !== null ? null : disabledBy,
        runnable: j.loop.runnable ?? false,
        last_run: last ? run(last) : null,
        recent_runs: j.recent.map(run),
        next_at: j.nextAt === null ? null : iso(j.nextAt),
        schedule: {
          every_ms: j.loop.everyMs,
          busy_every_ms: j.loop.busyEveryMs ?? null,
          runs_every_ms: j.loop.runsEveryMs ?? null,
        },
        progress: j.progress,
        outcome: j.outcome && { ...j.outcome, at: iso(j.outcome.at) },
      };
    }),
  };
}

export function activity(
  jobs: Runner,
  adoption?: Adoption,
): Reply<typeof contract.getActivity> {
  const progress = adoption?.progress();
  const running = jobs
    .list()
    .filter((j) => j.startedAt !== null)
    .sort((a, b) => a.startedAt! - b.startedAt!);
  return {
    running: running.map((j) => j.loop.name),
    passes: running.map((j) => ({
      name: j.loop.name,
      started_at: iso(j.startedAt!),
    })),
    adoption:
      progress &&
      (progress.state === "scanning" || progress.state === "committing")
        ? progress
        : null,
  };
}

export function systemHandlers({
  version,
  commit,
  baseUrl,
  history,
  jobs,
  adoption,
}: SystemDeps): Handler[] {
  return [
    handle(contract.getSystem, () => ({
      version,
      commit,
      api_major: apiMajor,
      base_url: baseUrl,
    })),
    handle(contract.listJobs, () => jobList(jobs)),
    handle(contract.runJob, ({ params }) => {
      const job = jobs.list().find((j) => j.loop.name === params.name);
      if (!job) throw notFound("no such background job");
      if (!job.loop.runnable)
        throw new Problem(
          409,
          "not_runnable",
          "this background job runs on its own schedule only",
        );
      jobs.kick(params.name);
    }),
    handle(contract.getActivity, () => activity(jobs, adoption)),
    handle(events.listEvents, ({ query }) => ({
      items: history
        .list({
          kinds: query.kind,
          excludeKinds: query.exclude_kind,
          titleIds: query.title_id,
          excludeTitleIds: query.exclude_title_id,
          resolutions: query.resolution,
          excludeResolutions: query.exclude_resolution,
          triggers: query.trigger,
          excludeTriggers: query.exclude_trigger,
          routine: query.routine,
          before: query.before,
          limit: query.limit,
        })
        .map((e) => ({
          id: e.id,
          at: iso(e.at),
          kind: e.kind,
          routine: e.routine,
          title_id: e.titleId,
          version_id: e.versionId,
          episode_id: e.episodeId,
          grab_id: e.grabId,
          request_id: e.requestId,
          message: e.message,
          trigger: e.trigger,
          reason: e.reason,
          data: e.data,
        })),
    })),
    handle(events.getEventsSummary, () => {
      const { counts, oldest } = history.summary();
      return {
        counts,
        oldest: oldest === null ? null : iso(oldest),
        routine_days: routineDays,
      };
    }),
    handle(events.getEventsHistogram, ({ query }) => {
      const bucket = query.bucket ?? "4h";
      const hours = { "1h": 1, "4h": 4, "1d": 24 }[bucket];
      return {
        bucket,
        buckets: history
          .histogram(hours * 3_600_000, query.days ?? 7)
          .map((b) => ({ ...b, at: iso(b.at) })),
      };
    }),
  ];
}
