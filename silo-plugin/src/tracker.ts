// issue_tracker.v1: a Silo issue about a file becomes a Kestrel Report, which
// blocklists the file's Release and replaces the file, and the Report's status
// is read back. Every call carries its connection.
import type { ServiceImpl } from "@connectrpc/connect";
import {
  createReport,
  listReports,
  patchReport,
} from "../../server/src/api/contract/reports.ts";
import type { Body, Reply } from "../../server/src/api/contract/route.ts";
import type {
  IssueTracker,
  TrackerIssue,
} from "./gen/silo/plugin/v1/issue_tracker_pb.ts";
import {
  chunks,
  errorText,
  Kestrel,
  KestrelError,
  positiveInt,
  testConnection,
} from "./kestrel.ts";

/** How Kestrel names Silo on a Report. */
const source = "silo";

type Report = Reply<typeof createReport>;

/** The key a filing is idempotent on; a host that sends none has the issue id. */
const filingRef = (issue: TrackerIssue) => issue.filingRef || issue.siloIssueId;

function reportOf(issue: TrackerIssue): Body<typeof createReport> {
  return {
    source,
    source_ref: filingRef(issue),
    title: {
      kind: issue.targetKind === "movie" ? "movie" : "series",
      tmdb_id: positiveInt(issue.ids.tmdb),
      tvdb_id: positiveInt(issue.ids.tvdb),
      imdb_id: issue.ids.imdb || undefined,
    },
    // Kestrel refuses what it does not take.
    target: issue.targetKind as Body<typeof createReport>["target"],
    season: issue.seasonNumber,
    episode: issue.episodeNumber,
    numbering: issue.numbering || undefined,
    episode_tvdb_id: positiveInt(issue.episodeIds.tvdb),
    episode_air_date: issue.episodeAirDate || undefined,
    played_resolution: issue.version?.resolution || undefined,
    category: issue.category,
    reporter: issue.reporter?.displayName ?? "",
    message: issue.message || undefined,
  };
}

export const issueTracker: ServiceImpl<typeof IssueTracker> = {
  /** Kestrel is idempotent on the source_ref, so a repeated create is "found". */
  async createIssue({ connection, issue }, { signal }) {
    let kestrel: Kestrel;
    try {
      kestrel = new Kestrel(connection, signal);
      if (!issue) throw new Error("no issue was given");
    } catch (error) {
      return {
        outcome: "retry",
        message: errorText(error),
        nothingFiled: true,
      };
    }
    try {
      const { status, data } = await kestrel.call(createReport, {
        body: reportOf(issue),
      });
      return {
        outcome: status === 200 ? "found" : "created",
        externalId: String(data.id),
        status: data.status,
      };
    } catch (error) {
      const message = errorText(error);
      if (!(error instanceof KestrelError))
        return { outcome: "retry", message };
      if (error.code === "unsupported_target")
        return { outcome: "unsupported_target", message: error.detail };
      // Sending it again cannot help: the admin's Retry can, after an upgrade.
      if (error.code === "validation")
        return { outcome: "held", message, nothingFiled: true };
      if (error.status >= 400 && error.status < 500)
        return { outcome: "retry", message, nothingFiled: true };
      return { outcome: "retry", message };
    }
  },

  /** Kestrel files a Report within one call, so none found is none filed. */
  async findIssue({ connection, issue }, { signal }) {
    try {
      if (!issue) throw new Error("no issue was given");
      const { data } = await new Kestrel(connection, signal).call(listReports, {
        query: { source, source_ref: filingRef(issue) },
      });
      const report = data.items[0];
      return report
        ? {
            outcome: "found",
            externalId: String(report.id),
            status: report.status,
          }
        : { outcome: "not_found" };
    } catch (error) {
      return { outcome: "retry", message: errorText(error) };
    }
  },

  /** A Report Kestrel leaves out is gone: its Version was removed. */
  async getIssues({ connection, externalIds }, { signal }) {
    const kestrel = new Kestrel(connection, signal);
    const ids = externalIds.flatMap((id) => positiveInt(id) ?? []);
    const reports = new Map<number, Report>();
    for (const some of chunks(ids, 100)) {
      const { data } = await kestrel.call(listReports, { query: { id: some } });
      for (const r of data.items) reports.set(r.id, r);
    }
    return {
      states: externalIds.map((externalId) => {
        const id = positiveInt(externalId);
        if (id === undefined)
          return {
            externalId,
            outcome: "error",
            message: "not a Kestrel Report id",
          };
        const report = reports.get(id);
        return report
          ? {
              externalId,
              outcome: "found",
              status: report.status,
              note: report.note,
            }
          : { externalId, outcome: "missing" };
      }),
    };
  },

  /**
   * Resolving a Report stops Kestrel's search for another Release; opening a
   * resolved one replaces its new files.
   */
  async setIssueStatus({ connection, externalId, status }, { signal }) {
    try {
      const kestrel = new Kestrel(connection, signal);
      const id = positiveInt(externalId);
      if (id === undefined) return { outcome: "missing" };
      const { data } = await kestrel.call(patchReport, {
        params: { id },
        // Kestrel refuses a status it does not have.
        body: { status: status as Report["status"] },
      });
      return { outcome: "done", status: data.status };
    } catch (error) {
      if (error instanceof KestrelError && error.status === 404)
        return { outcome: "missing" };
      return { outcome: "retry", message: errorText(error) };
    }
  },

  testConnection: ({ connection }, { signal }) =>
    testConnection(connection, signal),

  /**
   * Checks the address without contacting Kestrel. Reports live in one Kestrel,
   * so its normalised address is the tracker namespace.
   */
  validate({ connection }, { signal }) {
    try {
      const { base } = new Kestrel(connection, signal);
      return { trackerNamespace: new URL(base).href.replace(/\/+$/, "") };
    } catch (error) {
      return { formError: errorText(error) };
    }
  },
};
