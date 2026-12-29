// Reports: a problem with a Version's file. The file's Release is blocklisted and the Version searched for a better
// one, which replaces it whatever its Score (the import and the Upgrade search read the marks in report_units).
import type * as contract from "../api/contract/reports.ts";
import type { Body, Query } from "../api/contract/route.ts";
import type { Infer } from "../api/contract/schema.ts";
import type { Acquire } from "../acquire/acquire.ts";
import { invalidFields, notFound, Problem } from "../api/problem.ts";
import { iso } from "../api/system.ts";
import type { Store } from "../db/store.ts";
import type { Library } from "../library/service.ts";
import type { Resolution } from "../profiles/service.ts";
import { classOfSize } from "../scoring/resolution.ts";

export type ReportView = Infer<typeof contract.report>;
type Create = Body<typeof contract.createReport>;
type Status = Infer<typeof contract.reportStatus>;

/** One thing a Report covers: the Movie (episode null) or an episode, with the file that holds it. */
interface Unit {
  episodeId: number | null;
  fileId: number | null;
  release: string;
  probe: string | null;
  season: number | null;
  number: number | null;
}

interface Row {
  id: number;
  source: string;
  source_ref: string;
  title_id: number;
  version_id: number;
  resolution: Resolution;
  target: ReportView["target"];
  season: number | null;
  episode: number | null;
  category: string;
  reporter: string;
  message: string;
  status: Status;
  note: string;
  created_at: number;
  updated_at: number;
}

const select =
  "SELECT r.*, v.title_id, v.resolution FROM reports r JOIN versions v ON v.id = r.version_id";
const unsupported = (detail: string) =>
  new Problem(422, "unsupported_target", detail);

const searching = "Searching for another release.";
const notFoundYet =
  "No other acceptable release found yet; Kestrel keeps looking.";
const notSearched =
  "Kestrel searches for another release once the Title is monitored and nothing is downloading for it.";
const blockedNote = (lead: string, blocked: string[], then: string) =>
  `${lead}${blocked.length ? `Blocklisted ${blocked.join(", ")}. ` : ""}${then}`;

export interface ReportsDeps {
  store: Store;
  library: Pick<Library, "find">;
  acquire: Pick<Acquire, "blockFile" | "startUpgradeSearch">;
  now?: () => number;
}

export function createReports({
  store: { db },
  library,
  acquire,
  now = Date.now,
}: ReportsDeps) {
  /** The file a Version holds for the Movie or an episode. */
  function fileOf(versionId: number, episodeId: number | null) {
    type File = { fileId: number; release: string; probe: string | null };
    const columns = "f.id AS fileId, f.release_name AS release, f.probe";
    return episodeId === null
      ? db
          .query<File, [number]>(
            `SELECT ${columns} FROM files f WHERE f.version_id = ? ORDER BY f.id DESC LIMIT 1`,
          )
          .get(versionId)
      : db
          .query<File, [number, number]>(
            `SELECT ${columns} FROM file_episodes fe JOIN files f ON f.id = fe.file_id WHERE fe.version_id = ? AND fe.episode_id = ?`,
          )
          .get(versionId, episodeId);
  }

  /** The Report's units with what holds them now, and whether every one has another file than the one reported. */
  function current(row: Row) {
    let replaced = true;
    const names = new Set<string>();
    const units = db
      .query<{ episode_id: number | null; file_id: number | null }, [number]>(
        "SELECT episode_id, file_id FROM report_units WHERE report_id = ?",
      )
      .all(row.id)
      .map(({ episode_id, file_id }) => {
        const file = fileOf(row.version_id, episode_id);
        if (!file || file.fileId === file_id) replaced = false;
        else names.add(file.release);
        return { episodeId: episode_id, fileId: file?.fileId ?? null };
      });
    return { units, replaced: replaced && units.length > 0, names: [...names] };
  }

  /** An open Report whose units all hold new files is resolved now, and stored so. */
  function view(row: Row): ReportView {
    if (row.status === "open") {
      const { replaced, names } = current(row);
      if (replaced) {
        row = {
          ...row,
          status: "resolved",
          note: `Replaced with ${names.join(", ")}.`,
          updated_at: now(),
        };
        db.query(
          "UPDATE reports SET status = ?, note = ?, updated_at = ? WHERE id = ?",
        ).run(row.status, row.note, row.updated_at, row.id);
      }
    }
    return {
      ...row,
      created_at: iso(row.created_at),
      updated_at: iso(row.updated_at),
    };
  }

  function get(id: number): ReportView {
    const row = db.query<Row, [number]>(`${select} WHERE r.id = ?`).get(id);
    if (!row) throw notFound("no such Report");
    return view(row);
  }

  const bySource = (source: string, ref: string) =>
    db
      .query<Row, [string, string]>(
        `${select} WHERE r.source = ? AND r.source_ref = ?`,
      )
      .get(source, ref);

  /** The episodes a season or episode Report names. Kestrel numbers them as TheTVDB does. */
  function episodesOf(titleId: number, r: Create) {
    type Episode = { id: number; season: number; number: number };
    const where = (clause: string, ...args: (number | string)[]) =>
      db
        .query<Episode, (number | string)[]>(
          `SELECT id, season, number FROM episodes WHERE title_id = ? AND ${clause}`,
        )
        .all(titleId, ...args);
    let found: Episode[] = [];
    if (r.target === "season") found = where("season = ?", r.season!);
    else if (r.numbering === "tvdb" && r.episode != null)
      found = where("season = ? AND number = ?", r.season!, r.episode);
    else if (r.episode_tvdb_id) found = where("tvdb_id = ?", r.episode_tvdb_id);
    // Unnumbered, the numbers are taken as TheTVDB's once no id says otherwise.
    else if (!r.numbering && r.episode != null)
      found = where("season = ? AND number = ?", r.season!, r.episode);
    else if (r.episode_air_date) {
      found = where("air_date = ?", r.episode_air_date);
      if (found.length > 1) found = [];
    }
    if (!found.length)
      throw unsupported(`Kestrel cannot find this ${r.target} of the series.`);
    return found;
  }

  /** The units the Report covers in the one Version whose file was played. */
  function pick(
    titleId: number,
    r: Create,
  ): { versionId: number; units: Unit[] } {
    const kind = db
      .query<{ kind: "movie" | "series" }, [number]>(
        "SELECT kind FROM titles WHERE id = ?",
      )
      .get(titleId)!.kind;
    if ((r.target === "movie") !== (kind === "movie"))
      throw unsupported(
        `Kestrel has this title as a ${kind}, not a ${kind === "movie" ? "series" : "movie"}.`,
      );
    const scope = kind === "movie" ? [null] : episodesOf(titleId, r);
    let held = db
      .query<{ id: number }, [number]>(
        "SELECT id FROM versions WHERE title_id = ?",
      )
      .all(titleId)
      .map((v) => ({
        versionId: v.id,
        units: scope.flatMap((e): Unit[] => {
          const file = fileOf(v.id, e?.id ?? null);
          return file
            ? [
                {
                  ...file,
                  episodeId: e?.id ?? null,
                  season: e?.season ?? null,
                  number: e?.number ?? null,
                },
              ]
            : [];
        }),
      }))
      .filter((v) => v.units.length);
    const height = Number(/^(\d+)p?$/.exec(r.played_resolution ?? "")?.[1]);
    if (held.length > 1 && height) {
      // A file whose probe says nothing could be any of them.
      const played = classOfSize(0, height);
      held = held.filter((v) =>
        v.units.some(({ probe }) => {
          const info = probe
            ? (JSON.parse(probe) as { width?: number; height?: number })
            : {};
          return (
            !(info.width || info.height) ||
            classOfSize(info.width ?? 0, info.height ?? 0) === played
          );
        }),
      );
    }
    if (!held.length) throw unsupported("Kestrel holds no file for it.");
    if (held.length > 1)
      throw unsupported(
        "Kestrel holds more than one Version of it and cannot tell which one was played.",
      );
    return held[0]!;
  }

  /** Blocklists the Release of each unit's file and returns their names. */
  function block(
    titleId: number,
    versionId: number,
    category: string,
    units: { fileId: number | null }[],
  ): string[] {
    const names = units.flatMap((u) =>
      u.fileId === null
        ? []
        : [
            acquire.blockFile(
              titleId,
              versionId,
              u.fileId,
              `Reported: ${category}`,
            ),
          ],
    );
    return [...new Set(names)];
  }

  /** Searches for another Release for the units and keeps the Report's note on what came of it. */
  function search(
    id: number,
    titleId: number,
    versionId: number,
    units: { episodeId: number | null }[],
    lead: string,
    blocked: string[],
  ): void {
    const note = (text: string) =>
      db
        .query(
          "UPDATE reports SET note = ?, updated_at = ? WHERE id = ? AND status = 'open'",
        )
        .run(text, now(), id);
    const episodeIds = units.flatMap((u) =>
      u.episodeId === null ? [] : [u.episodeId],
    );
    const started = acquire.startUpgradeSearch(
      versionId,
      titleId,
      episodeIds.length ? { episodeIds } : {},
      (grabbed) => {
        note(
          grabbed.length
            ? `Grabbed ${grabbed.join(", ")}. It replaces the reported file once it is imported.`
            : blockedNote(lead, blocked, notFoundYet),
        );
      },
    );
    if (!started) note(blockedNote(lead, blocked, notSearched));
  }

  function submit(r: Create): { report: ReportView; created: boolean } {
    const stored = bySource(r.source, r.source_ref);
    if (stored) return { report: view(stored), created: false };
    const bad = (field: string, message: string) =>
      invalidFields([{ field, code: "required", message }]);
    if (!r.source) throw bad("source", "Say where the Report comes from");
    if (!r.source_ref)
      throw bad(
        "source_ref",
        "The source's own reference for the Report is required",
      );
    if (r.target === "series")
      throw unsupported(
        "Kestrel replaces the file of a movie, a season or an episode; report the season or the episode instead of the whole series.",
      );
    if (r.target !== "movie" && r.season == null)
      throw bad("season", "Name the season");
    if (
      r.target === "episode" &&
      r.episode == null &&
      !r.episode_tvdb_id &&
      !r.episode_air_date
    )
      throw bad("episode", "Name the episode");
    const titleId = library.find(
      r.title.kind,
      r.title.tmdb_id,
      r.title.tvdb_id,
    );
    if (titleId === null)
      throw unsupported("Kestrel does not have this title.");
    const { versionId, units } = pick(titleId, r);
    const blocked = block(titleId, versionId, r.category, units);
    const id = db.transaction(() => {
      const at = now();
      // Silo keeps this id. A new database starts at the clock, so it never hands out one from before it.
      const id = Number(
        db
          .query(
            `INSERT INTO reports (id, source, source_ref, version_id, target, season, episode, category, reporter, message, status, note, created_at, updated_at)
             VALUES ((SELECT COALESCE(MAX(id), unixepoch()) + 1 FROM reports), ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
          )
          .run(
            r.source,
            r.source_ref,
            versionId,
            r.target,
            r.target === "movie" ? null : units[0]!.season,
            r.target === "episode" ? units[0]!.number : null,
            r.category,
            r.reporter,
            r.message ?? "",
            blockedNote("", blocked, searching),
            at,
            at,
          ).lastInsertRowid,
      );
      for (const u of units)
        db.query(
          "INSERT INTO report_units (report_id, episode_id, file_id) VALUES (?, ?, ?)",
        ).run(id, u.episodeId, u.fileId);
      return id;
    })();
    search(id, titleId, versionId, units, "", blocked);
    return { report: get(id), created: true };
  }

  /**
   * Resolving stops the search for another Release; nothing comes off the Blocklist. Opening a resolved Report again
   * means its new files are bad too: they are blocklisted and replaced in turn.
   */
  function setStatus(id: number, status: Status): ReportView {
    const report = get(id);
    if (report.status === status) return report;
    if (status === "resolved") {
      db.query(
        "UPDATE reports SET status = 'resolved', note = 'Closed. Kestrel stopped looking for another release.', updated_at = ? WHERE id = ?",
      ).run(now(), id);
      return get(id);
    }
    const { units } = current(
      db.query<Row, [number]>(`${select} WHERE r.id = ?`).get(id)!,
    );
    const blocked = block(
      report.title_id,
      report.version_id,
      report.category,
      units,
    );
    const lead = "Reopened. ";
    db.transaction(() => {
      for (const u of units)
        db.query(
          "UPDATE report_units SET file_id = ? WHERE report_id = ? AND episode_id IS ?",
        ).run(u.fileId, id, u.episodeId);
      db.query(
        "UPDATE reports SET status = 'open', note = ?, updated_at = ? WHERE id = ?",
      ).run(blockedNote(lead, blocked, searching), now(), id);
    })();
    search(id, report.title_id, report.version_id, units, lead, blocked);
    return get(id);
  }

  return {
    submit,
    get,
    setStatus,

    /** The named Reports, or the one stored for a source's reference. */
    list({
      id,
      source,
      source_ref,
    }: Query<typeof contract.listReports>): ReportView[] {
      if (id?.length) {
        return db
          .query<Row, [string]>(
            `${select} WHERE r.id IN (SELECT value FROM json_each(?))`,
          )
          .all(JSON.stringify(id))
          .map(view);
      }
      if (!source || !source_ref)
        throw invalidFields([
          {
            field: "id",
            code: "required",
            message: "Name Reports by id, or by source and source_ref",
          },
        ]);
      const row = bySource(source, source_ref);
      return row ? [view(row)] : [];
    },

    /** The open Reports of a Title, oldest first. */
    openOfTitle: (titleId: number): ReportView[] =>
      db
        .query<Row, [number]>(
          `${select} WHERE v.title_id = ? AND r.status = 'open' ORDER BY r.id`,
        )
        .all(titleId)
        .map(view)
        .filter((r) => r.status === "open"),
  };
}

export type Reports = ReturnType<typeof createReports>;
