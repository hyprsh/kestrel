// Takes over files already on disk. A scan builds one stored plan, the admin reviews and edits it, and a commit adopts
// what is ticked, one Title at a time. Nothing is written to the Library or the disk before the commit.
import { resolutionName } from "../history/history.ts";
import { mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { conflict, invalidFields, notFound } from "../api/problem.ts";
import {
  exists,
  removeWithSidecars,
  stemOf,
  recordedPaths,
} from "../imports/files.ts";
import { NotInstalled } from "../probe/probe.ts";
import { seasonFolder } from "../imports/naming.ts";
import type { NewFile } from "../imports/records.ts";
import type { createRescorer } from "../imports/rescore.ts";
import type { SeriesMonitor } from "../library/rules.ts";
import type { Library } from "../library/service.ts";
import { MetadataError } from "../metadata/error.ts";
import { seriesIn } from "../metadata/tvdb.ts";
import type { Kind, MovieDetails, SeriesDetails } from "../metadata/types.ts";
import type { Resolution } from "../profiles/service.ts";
import type { RootFolders } from "../settings/root-folders.ts";
import {
  createPlanner,
  type Entry,
  entriesOf,
  entryOf,
  NotSettleable,
  type Planned,
  type PlannerDeps,
  type Planning,
  settle,
} from "./planner.ts";
import {
  adopts,
  type Current,
  type Filter,
  type Outcome,
  type PlanFile,
  type PlanState,
  type Row,
  type RowStatus,
  willAdopt,
} from "./types.ts";

export interface AdoptionDeps extends PlannerDeps {
  library: Library;
  rescorer: Pick<ReturnType<typeof createRescorer>, "version">;
  roots: () => RootFolders;
}

interface PlanRecord {
  state: PlanState;
  monitor: SeriesMonitor;
  revision: number;
  done: number;
  total: number;
  error: string | null;
  scanned_at: number | null;
  adopted: number | null;
  failed: number | null;
  adopted_titles: string | null;
}

export interface RowPatch {
  ticked?: boolean;
  monitor?: SeriesMonitor;
  tmdb_id?: number;
  files?: { path: string; ticked: boolean }[];
}

export interface BulkRequest {
  action: "tick" | "untick" | "accept_suggested" | "set_monitor";
  monitor?: SeriesMonitor;
  rowIds?: number[];
  filter?: Filter;
}

export type BulkReason =
  | "already"
  | "no_such_row"
  | "not_matched"
  | "not_needs_choice"
  | "no_suggestion"
  | "not_confident"
  | "not_settleable"
  | "tracked";

export interface BulkResult {
  rowId: number;
  result: "changed" | "left" | "failed";
  reason: BulkReason | null;
  message: string | null;
  status: RowStatus | null;
  skipReason: Row["skipReason"];
}

const order: RowStatus[] = ["matched", "needs_choice", "skipped"];
/** How many rows an accept plans at once. */
const acceptWorkers = 8;

/** The rows the filter keeps, matched first, then needs choice, then skipped. */
function filtered(rows: Row[], filter: Filter = "all"): Row[] {
  const keeps = (r: Row) => {
    if (filter === "duplicate")
      return r.files.some((f) => f.left === "duplicate");
    if (filter === "replacement")
      return r.files.some((f) => f.action === "replace" && !f.left);
    return filter === "all" || r.status === filter;
  };
  return order.flatMap((status) =>
    rows.filter((r) => r.status === status && keeps(r)),
  );
}

function summarize(rows: Row[]) {
  const review = rows.filter((r) => !r.outcome);
  return {
    matched: filtered(review, "matched").length,
    needs_choice: filtered(review, "needs_choice").length,
    skipped: filtered(review, "skipped").length,
    duplicate: filtered(review, "duplicate").length,
    replacement: filtered(review, "replacement").length,
    adopting: review.filter(willAdopt).length,
  };
}

const outcomesOf = (rows: Row[]) => {
  const count = (outcome: Outcome) =>
    rows.filter((r) => r.outcome === outcome).length;
  return {
    adopted: count("adopted"),
    failed: count("failed"),
    skipped: count("skipped"),
    not_chosen: count("not_chosen"),
    unticked: count("unticked"),
  };
};

/** An error that stops a run, as something the admin can act on. */
function errorText(error: unknown): string {
  if (error instanceof MetadataError && error.code === "auth")
    return "The metadata provider refused or lacks an API key; set one in Settings";
  if (error instanceof NotInstalled)
    return "ffprobe is not installed, so files cannot be checked";
  return error instanceof Error ? error.message : String(error);
}

/** A file's new path and its subtitles', moved into the folder of a Title that is not the one the scan planned. */
function rehome(file: PlanFile, titleDir: string): PlanFile {
  const dir = file.episodes[0]
    ? join(titleDir, seasonFolder(file.episodes[0].season))
    : titleDir;
  if (dirname(file.to) === dir) return file;
  const moved = (path: string) => join(dir, basename(path));
  return {
    ...file,
    to: moved(file.to),
    subtitles: file.subtitles.map((s) => ({ from: s.from, to: moved(s.to) })),
  };
}

export function createAdoption(deps: AdoptionDeps) {
  const { store, context, library, rescorer, profiles, tmdb, tvdb } = deps;
  const { db } = store;
  const { history, records } = context;

  const plan = () =>
    db.query<PlanRecord, []>("SELECT * FROM adoption_plan WHERE id = 1").get()!;
  const set = (columns: Partial<PlanRecord>) => {
    const names = Object.keys(columns);
    db.query(
      `UPDATE adoption_plan SET ${names.map((n) => `${n} = ?`).join(", ")} WHERE id = 1`,
    ).run(...(Object.values(columns) as (string | number | null)[]));
  };
  const bump = () =>
    db.run("UPDATE adoption_plan SET revision = revision + 1 WHERE id = 1");

  type Stored = Omit<Row, "id" | "status" | "ticked">;
  const rows = (): Row[] =>
    db
      .query<
        { id: number; status: RowStatus; ticked: number; data: string },
        []
      >("SELECT * FROM adoption_rows ORDER BY id")
      .all()
      .map((r) => ({
        ...(JSON.parse(r.data) as Stored),
        id: r.id,
        status: r.status,
        ticked: r.ticked === 1,
      }));
  const columns = ({
    id: _,
    status,
    ticked,
    ...data
  }: Row | (Planned & { id?: number })) =>
    [status, ticked ? 1 : 0, JSON.stringify(data)] as const;
  const insert = (row: Planned) =>
    db
      .query(
        "INSERT INTO adoption_rows (status, ticked, data) VALUES (?, ?, ?)",
      )
      .run(...columns(row));
  const update = (row: Row) =>
    db
      .query(
        "UPDATE adoption_rows SET status = ?, ticked = ?, data = ? WHERE id = ?",
      )
      .run(...columns(row), row.id);
  const clear = () => db.run("DELETE FROM adoption_rows");

  // A scan or commit that a restart cut short is undone: the scan's plan goes, the commit's rows stay for review, and
  // the rows a Try again was planning stay as the commit left them.
  db.run("INSERT OR IGNORE INTO adoption_plan (id, state) VALUES (1, 'idle')");
  const interrupted = plan();
  if (interrupted.state === "committing") set({ state: "planned" });
  if (interrupted.state === "scanning") {
    // A scan clears the last commit's result and a Try again keeps it, which tells them apart.
    if (interrupted.adopted === null) clear();
    set({
      state: "idle",
      error: `${interrupted.adopted === null ? "the scan" : "Try again"} was interrupted by a restart`,
    });
  }

  let current: Current | null = null;
  let running: Promise<void> = Promise.resolve();
  const stopping = new AbortController();

  // One change of the plan at a time: an edit that asks the providers must not be overtaken.
  let tail: Promise<unknown> = Promise.resolve();
  function exclusive<T>(work: () => T | Promise<T>): Promise<T> {
    const result = tail.then(work);
    tail = result.catch(() => {});
    return result;
  }

  const busy = () => conflict("An Adoption scan or commit is already running");
  function idleOrPlanned(): PlanRecord {
    const p = plan();
    if (p.state === "scanning" || p.state === "committing") throw busy();
    return p;
  }
  /** The plan under review, for an edit. */
  function editable(): Row[] {
    if (idleOrPlanned().state === "idle")
      throw notFound("there is no Adoption plan");
    return rows();
  }

  /** Settles the rows, since an edit can flip another row's files to or from duplicate, and writes them. */
  function save(all: Row[]): void {
    settle(all);
    db.transaction(() => {
      for (const row of all) update(row);
      bump();
    })();
  }

  const planner = (run: Partial<Planning> = {}) =>
    createPlanner(deps, { signal: stopping.signal, working: () => {}, ...run });
  const working: Planning["working"] = (entry, step, files) =>
    (current = { entry, step, files, title: null });

  /** The entry of a row as it is on disk now. */
  function entryNow(row: Row): Entry {
    let isDir: boolean;
    try {
      isDir = statSync(row.entry).isDirectory();
    } catch {
      throw new NotSettleable();
    }
    return entryOf(row.kind, row.entryRoot, row.entry, isDir, row.probed);
  }

  /** The row planned again against the Title chosen; it may come back skipped. */
  async function replan(
    planEntry: ReturnType<typeof createPlanner>,
    row: Row,
    tmdbId: number,
  ): Promise<Row> {
    const planned = await planEntry(entryNow(row), tmdbId);
    if (!planned) throw new NotSettleable();
    return { ...planned, id: row.id, monitor: row.monitor };
  }

  /** Runs `work` in the background and ends the plan's state as planned, or idle with why it failed. */
  function background(what: string, work: () => Promise<void>): void {
    running = work()
      .catch((error) => {
        // Left as it is: the next start undoes it.
        if (stopping.signal.aborted) return;
        console.error(`${what} failed:`, error);
        set({ state: "idle", error: errorText(error) });
      })
      .finally(() => (current = null));
  }

  const scanned = (message: string, reason: string) =>
    history.record({
      kind: "adoption_scanned",
      message,
      reason: `adoption: ${reason}`,
      trigger: context.trigger("adoption"),
    });

  function scan(named?: string[] | null): Promise<void> {
    return exclusive(() => {
      const configured = deps.roots();
      const wanted = named?.length
        ? new Set(named.map((r) => join(r, ".")))
        : null;
      const unknown = [...(wanted ?? [])].find(
        (r) => !configured.movies.includes(r) && !configured.series.includes(r),
      );
      if (unknown !== undefined)
        throw invalidFields([
          {
            field: "root_folders",
            code: "invalid",
            message: `${unknown} is not a configured Root folder`,
          },
        ]);
      const pick = (folders: string[]) =>
        folders.filter((r) => !wanted || wanted.has(r));
      const roots = {
        movies: pick(configured.movies),
        series: pick(configured.series),
      };
      idleOrPlanned();
      db.transaction(() => {
        clear();
        set({
          state: "scanning",
          monitor: "all",
          done: 0,
          total: 0,
          error: null,
          scanned_at: null,
          adopted: null,
          failed: null,
          adopted_titles: null,
        });
        bump();
      })();
      background("adoption scan", async () => {
        // A YouTube channel's folder is not a Title, whatever its name matches.
        const channels = recordedPaths(
          store.db
            .query<{ root_folder: string; folder: string }, []>(
              "SELECT root_folder, folder FROM youtube_channels",
            )
            .all()
            .map((c) => join(c.root_folder, c.folder)),
        );
        const entries = entriesOf(roots).filter((e) => !channels.has(e.path));
        const planEntry = planner({ working });
        set({ total: entries.length });
        const planned: Planned[] = [];
        for (const [i, entry] of entries.entries()) {
          stopping.signal.throwIfAborted();
          const row = await planEntry(entry);
          if (row) planned.push(row);
          set({ done: i + 1 });
        }
        settle(planned);
        db.transaction(() => {
          clear();
          for (const row of planned) insert(row);
          set({ state: "planned", scanned_at: context.now() });
          bump();
        })();
        const of = (status: RowStatus) =>
          planned.filter((r) => r.status === status).length;
        scanned(
          `Adoption scan: ${of("matched")} matched, ${of("needs_choice")} need a choice, ${of("skipped")} skipped`,
          "a scan of the library folders finished",
        );
      });
    });
  }

  /** Every rename of one row, undone if the Library cannot be written, then the rows of its Title and files. */
  async function adoptRow(row: Row, monitor: SeriesMonitor): Promise<number> {
    const match = row.match!;
    const find = () =>
      db
        .query<{ id: number }, [Kind, number]>(
          "SELECT id FROM titles WHERE kind = ? AND tmdb_id = ?",
        )
        .get(row.kind, match.tmdbId)?.id;
    // Asked first, so that everything after it runs in one go.
    let movie: MovieDetails | undefined;
    let series:
      | { tmdb: SeriesDetails; tvdb: Awaited<ReturnType<typeof seriesIn>> }
      | undefined;
    if (find() === undefined) {
      if (row.kind === "movie")
        movie = await tmdb.movie(match.tmdbId, stopping.signal);
      else
        series = {
          tmdb: await tmdb.series(match.tmdbId, stopping.signal),
          tvdb: await seriesIn(
            tvdb,
            match.tvdbId!,
            profiles.primaryLanguage(),
            stopping.signal,
          ),
        };
    }

    const write = () => {
      const tracked = find();
      const title = tracked === undefined ? undefined : records.title(tracked)!;
      const root = title?.root_folder ?? row.root;
      const folder = title?.folder ?? match.folder;
      const dir = join(root, folder);

      const done: [from: string, to: string][] = [];
      const rename = (from: string, to: string) => {
        mkdirSync(dirname(to), { recursive: true });
        renameSync(from, to);
        done.push([from, to]);
      };
      try {
        const moved: PlanFile[] = [];
        for (const planned of row.files.filter(adopts)) {
          const file = rehome(planned, dir);
          // Gone since the scan, or something took the name since.
          if (!exists(file.path) || (file.path !== file.to && exists(file.to)))
            continue;
          if (file.path !== file.to) rename(file.path, file.to);
          for (const sub of file.subtitles)
            if (sub.from !== sub.to && !exists(sub.to) && exists(sub.from))
              rename(sub.from, sub.to);
          moved.push(file);
        }
        if (!moved.length)
          throw new Error("none of the files could be adopted");
        const written = writeTitle(row, moved, {
          tracked,
          root,
          folder,
          monitor,
          movie,
          series,
        });
        // Deleted while the Title is still locked, so that no rename or move takes their folder away first.
        removeReplaced(written.replaced, moved);
        return { dir, moved, ...written };
      } catch (error) {
        for (const [from, to] of done.reverse()) {
          try {
            renameSync(to, from);
          } catch (undo) {
            console.warn(`renaming ${to} back to ${from} failed:`, undo);
          }
        }
        throw error;
      }
    };

    const id = find();
    const { titleId, moved, versions, dir } =
      id === undefined ? write() : await context.locked(id, write);
    // The plan holds the Scores of the scan: the TRaSH data or the language may have changed since.
    try {
      for (const versionId of versions.values())
        rescorer.version(titleId, versionId, "the Title was adopted");
    } catch (error) {
      console.warn(`re-scoring the adopted Title ${titleId} failed:`, error);
    }
    const names = [...versions.keys()].map((resolution) => {
      const own = moved.filter((f) => f.resolution === resolution);
      return row.kind === "movie"
        ? resolutionName(resolution)
        : `${resolutionName(resolution)}: ${own.reduce((n, f) => n + f.episodes.length, 0)} episodes`;
    });
    history.record({
      kind: "adoption",
      titleId,
      message: `Adopted ${titleOf(row)} ${row.kind === "movie" ? "in" : "—"} ${names.join(", ")}`,
      reason:
        "adoption: the folder's files were matched to the Title and the plan was committed",
      trigger: context.trigger("adoption"),
    });
    context.folderChanged?.(dir);
    return titleId;
  }

  function removeReplaced(replaced: string[], moved: PlanFile[]): void {
    const kept = new Set(moved.map((f) => f.to));
    const stems = new Set(moved.map((f) => stemOf(f.to)));
    for (const path of replaced) {
      if (kept.has(path)) continue;
      // A replaced file of the same name but its extension shares the new one's subtitles.
      if (!stems.has(stemOf(path))) removeWithSidecars(path);
      else
        try {
          rmSync(path, { force: true });
        } catch (error) {
          console.warn(`deleting ${path} failed:`, error);
        }
    }
  }

  interface Target {
    tracked: number | undefined;
    root: string;
    folder: string;
    monitor: SeriesMonitor;
    movie?: MovieDetails;
    series?: {
      tmdb: SeriesDetails;
      tvdb: Awaited<ReturnType<typeof seriesIn>>;
    };
  }

  /** The Title if it is new, the missing Versions and the files, in one transaction. Returns the paths replaced. */
  function writeTitle(
    row: Row,
    files: PlanFile[],
    { tracked, root, folder, monitor, movie, series }: Target,
  ) {
    return db.transaction(() => {
      const chosen: Partial<Record<Resolution, string>> = {};
      for (const file of files) chosen[file.resolution] ??= file.profileKey!;
      let titleId = tracked;
      const had = new Set(
        tracked === undefined
          ? []
          : records.versionsOf(tracked).map((v) => v.resolution),
      );
      if (titleId === undefined) {
        const choices = { versions: chosen, rootFolder: root };
        if (row.kind === "movie")
          titleId = library.addMovie({
            ...choices,
            details: movie!,
            adopted: { monitored: monitor !== "none" },
          });
        else
          titleId = library.addSeries({
            ...choices,
            ...series!,
            monitor,
            adopted: true,
          });
      }
      const versions = new Map<Resolution, number>();
      for (const file of files)
        versions.set(
          file.resolution,
          library.adoptVersion(titleId, file.resolution, file.profileKey!),
        );

      const replaced: string[] = [];
      const episodes = records.episodesOf(titleId);
      // The files this commit writes, which a later file of the row may share episodes with.
      const written = new Set<number>();
      for (const file of files) {
        const versionId = versions.get(file.resolution)!;
        const added: NewFile = {
          versionId,
          grabId: null,
          path: file.to,
          size: file.size,
          releaseName: file.releaseName,
          parsed: file.parsed,
          probe: file.probe,
          score: file.score,
          original: false,
        };
        const ids = file.episodes.flatMap(
          (p) =>
            episodes.find((e) => e.season === p.season && e.number === p.number)
              ?.id ?? [],
        );
        if (row.kind === "series" && !ids.length)
          throw new Error("none of the file's episodes is in the Series");
        const held =
          row.kind === "movie"
            ? records.filesOfVersion(versionId)
            : ids.flatMap((id) => records.cell(versionId, id)?.file ?? []);
        // Only what the admin saw is replaced: an Import may have brought a better file since the scan.
        if (
          held.some((f) => !written.has(f.id) && !file.heldFiles.includes(f.id))
        ) {
          throw new Error(
            `the ${file.resolution.toUpperCase()} Version's files have changed since the scan: scan again`,
          );
        }
        const gone =
          row.kind === "movie"
            ? records.replaceFile(titleId, folder, added)
            : records.replaceEpisodeFile(titleId, folder, added, ids);
        replaced.push(...gone.map((f) => f.path));
        const id = records
          .filesOfVersion(versionId)
          .find((f) => f.path === file.to)!.id;
        written.add(id);
        records.applyRescore([
          {
            fileId: id,
            score: file.score,
            misfit: file.misfit,
            original: false,
          },
        ]);
      }
      if (row.kind === "series") keptInUhd(row, titleId, files, had);
      return { titleId, versions, replaced };
    })();
  }

  /**
   * A Series partly in UHD must not fetch the rest of it: decided as Adoption adds its UHD Version, and again as it
   * adds the HD one to a UHD Version that was taken for the whole Series. `had` are the Versions before this row.
   */
  function keptInUhd(
    row: Row,
    titleId: number,
    adopting: PlanFile[],
    had: Set<Resolution>,
  ): void {
    const versions = records.versionsOf(titleId);
    const uhd = versions.find((v) => v.resolution === "uhd");
    if (!uhd) return;
    const hd = versions.find((v) => v.resolution === "hd");
    const episodes = records.episodesOf(titleId);
    const others = rows().filter(
      (r) =>
        r.id !== row.id &&
        r.kind === "series" &&
        r.match?.tmdbId === row.match!.tmdbId,
    );
    const places = (resolution: Resolution, files: PlanFile[]) =>
      new Set(
        files
          .filter((f) => f.resolution === resolution)
          .flatMap((f) => f.episodes.map((p) => `${p.season}:${p.number}`)),
      );
    const inPlaces = (set: Set<string>) =>
      episodes
        .filter((e) => set.has(`${e.season}:${e.number}`))
        .map((e) => e.id);
    const inLibrary = (versionId: number) =>
      episodes.filter((e) => records.cell(versionId, e.id)).map((e) => e.id);

    const files = records.filesOfVersion(uhd.id);
    const untouched =
      files.length > 0 &&
      files.every((f) => f.grab_id === null) &&
      episodes.every((e) => e.uhd === 1);
    if (had.has("uhd") && !(hd && !had.has("hd") && untouched))
      return library.adoptUhd(titleId, inPlaces(places("uhd", adopting)));

    // Only what will be adopted counts as kept in UHD, while every HD file on disk counts as there.
    const coming = others
      .filter((r) => r.outcome === "adopted" || willAdopt(r))
      .flatMap((r) => r.files.filter(adopts));
    const kept = new Set([
      ...inLibrary(uhd.id),
      ...inPlaces(places("uhd", coming)),
    ]);
    const onHd = [
      ...inPlaces(
        places("hd", [...row.files, ...others.flatMap((r) => r.files)]),
      ),
      ...(hd ? inLibrary(hd.id) : []),
    ];
    const regular = new Set(
      episodes.filter((e) => e.season > 0).map((e) => e.id),
    );
    library.adoptUhd(
      titleId,
      inLibrary(uhd.id),
      onHd.some((id) => regular.has(id) && !kept.has(id)),
    );
  }

  const titleOf = (row: Row) =>
    row.match!.year
      ? `${row.match!.title} (${row.match!.year})`
      : row.match!.title;

  function commit(revision: number, monitor?: SeriesMonitor): Promise<void> {
    return exclusive(() => {
      const before = idleOrPlanned();
      if (before.state === "idle" || before.revision !== revision)
        throw conflict(
          "The Adoption plan changed since you reviewed it; review it again",
        );
      if (monitor) set({ monitor });
      const all = rows();
      const todo = all.filter(willAdopt);
      // Kept with the row, so a Try again adopts it the same way.
      for (const row of todo) row.monitor ??= monitor ?? before.monitor;
      set({ state: "committing", done: 0, total: todo.length, error: null });
      const titles: number[] = before.adopted_titles
        ? (JSON.parse(before.adopted_titles) as number[])
        : [];
      background("adoption commit", async () => {
        const adopted: number[] = [];
        for (const [i, row] of todo.entries()) {
          if (stopping.signal.aborted) break;
          current = {
            entry: row.entry,
            step: "moving",
            files: row.files.filter(adopts).length,
            title: titleOf(row),
          };
          try {
            adopted.push(await adoptRow(row, row.monitor!));
            row.outcome = "adopted";
          } catch (error) {
            if (stopping.signal.aborted) break;
            console.warn(`adopting ${row.entry} failed:`, error);
            Object.assign(row, { outcome: "failed", error: errorText(error) });
          }
          // Kept at once: a crash must not bring an adopted entry back for review.
          update(row);
          set({ done: i + 1 });
        }
        // A shutdown leaves the rows not tried under review.
        const stopped = stopping.signal.aborted;
        if (!stopped)
          for (const row of all)
            row.outcome ??=
              row.status === "skipped"
                ? "skipped"
                : row.status === "needs_choice"
                  ? "not_chosen"
                  : "unticked";
        db.transaction(() => {
          for (const row of all) update(row);
          const outcomes = outcomesOf(all);
          set({
            state: stopped ? "planned" : "idle",
            adopted: outcomes.adopted,
            failed: outcomes.failed,
            adopted_titles: JSON.stringify([...titles, ...adopted]),
          });
        })();
      });
    });
  }

  /** Plans the failed entries of the last commit again, without a scan, and puts them back under review. */
  function retry(): Promise<void> {
    return exclusive(() => {
      const before = idleOrPlanned();
      // A run that fails ends idle, which would strand rows under review.
      if (before.state === "planned")
        throw conflict("Commit or discard the plan under review first");
      const failed = rows().filter((r) => r.outcome === "failed" && r.match);
      if (!failed.length)
        throw conflict(
          "No entry failed in the last commit, so there is nothing to try again",
        );
      set({ state: "scanning", done: 0, total: failed.length, error: null });
      background("adoption Try again", async () => {
        const planEntry = planner({ working });
        const planned: Row[] = [];
        let gone = 0;
        for (const [i, row] of failed.entries()) {
          stopping.signal.throwIfAborted();
          try {
            planned.push(await replan(planEntry, row, row.match!.tmdbId));
          } catch (error) {
            if (!(error instanceof NotSettleable)) throw error;
            gone++;
            planned.push({
              ...row,
              error:
                "The entry is gone, or can no longer be matched to its Title",
            });
          }
          set({ done: i + 1 });
        }
        const again = new Map(planned.map((r) => [r.id, r]));
        save(rows().map((r) => again.get(r.id) ?? r));
        set({ state: "planned", scanned_at: before.scanned_at });
        scanned(
          `Adoption Try again: ${failed.length - gone} planned again, ${gone} gone`,
          "Try again planned the failed entries again",
        );
      });
    });
  }

  /** Puts the entries a commit left without a choice back under review, without a scan. */
  function reopen(): Promise<void> {
    return exclusive(() => {
      if (idleOrPlanned().state === "planned")
        throw conflict("Commit or discard the plan under review first");
      const open = rows().filter((r) => r.outcome === "not_chosen");
      if (!open.length)
        throw conflict(
          "No entry was left without a choice, so there is nothing to reopen",
        );
      db.transaction(() => {
        for (const row of open) update({ ...row, outcome: null, error: null });
        set({ state: "planned" });
        bump();
      })();
      scanned(
        `Adoption reopened ${open.length} entries without a choice`,
        "entries without a choice were reopened for review",
      );
    });
  }

  function patchRow(id: number, patch: RowPatch): Promise<Row> {
    return exclusive(async () => {
      const all = editable();
      const at = all.findIndex((r) => r.id === id && !r.outcome);
      if (at < 0) throw notFound("no such Adoption row");
      let row = all[at]!;
      if (patch.tmdb_id)
        row = all[at] = await replan(planner(), row, patch.tmdb_id);
      if (patch.monitor) row.monitor = patch.monitor;
      if (patch.ticked !== undefined) row.ticked = patch.ticked;
      for (const tick of patch.files ?? [])
        for (const file of row.files)
          if (file.path === tick.path) file.ticked = tick.ticked;
      save(all);
      return row;
    });
  }

  const left = (row: Row, reason: BulkReason | null = null): BulkResult => ({
    rowId: row.id,
    result: "left",
    reason,
    message: null,
    status: row.status,
    skipReason: row.skipReason,
  });
  const changed = (row: Row): BulkResult => ({
    ...left(row),
    result: "changed",
  });

  function edit(row: Row, { action, monitor }: BulkRequest): BulkResult {
    if (action === "set_monitor") {
      if (row.match?.titleId) return left(row, "tracked");
      if (row.monitor === monitor) return left(row, "already");
      row.monitor = monitor!;
      return changed(row);
    }
    if (row.status !== "matched") return left(row, "not_matched");
    if (row.ticked === (action === "tick")) return left(row, "already");
    row.ticked = action === "tick";
    return changed(row);
  }

  /** The rows a bulk edit names, in its order, and a result for each id that names none under review. */
  function targets(
    all: Row[],
    { rowIds, filter }: BulkRequest,
  ): { rows: Row[]; missing: BulkResult[] } {
    const review = all.filter((r) => !r.outcome);
    if (!rowIds?.length) return { rows: filtered(review, filter), missing: [] };
    const byId = new Map(review.map((r) => [r.id, r]));
    const ids = [...new Set(rowIds)];
    return {
      rows: ids.flatMap((id) => byId.get(id) ?? []),
      missing: ids.flatMap((id): BulkResult[] =>
        byId.has(id)
          ? []
          : [
              {
                rowId: id,
                result: "left",
                reason: "no_such_row",
                message: null,
                status: null,
                skipReason: null,
              },
            ],
      ),
    };
  }

  // Planning against the providers takes long, so the plan is let go meanwhile; if it changed, nothing is written.
  async function acceptSuggested(request: BulkRequest) {
    const { revision, all } = await exclusive(() => {
      const all = editable();
      return { revision: plan().revision, all };
    });
    const { rows: named, missing } = targets(all, request);
    const planEntry = planner();
    const accepted = new Map<number, Row>();
    const results = new Array<BulkResult>(named.length);
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < named.length; i = next++) {
        const row = named[i]!;
        const suggestion = row.candidates.find((c) => c.suggested);
        if (row.status !== "needs_choice")
          results[i] = left(row, "not_needs_choice");
        else if (!suggestion) results[i] = left(row, "no_suggestion");
        else if (!suggestion.confident) results[i] = left(row, "not_confident");
        else {
          try {
            const planned = await replan(planEntry, row, suggestion.tmdbId);
            accepted.set(row.id, planned);
            results[i] = changed(planned);
          } catch (error) {
            results[i] =
              error instanceof NotSettleable
                ? left(row, "not_settleable")
                : { ...left(row), result: "failed", message: errorText(error) };
          }
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(acceptWorkers, named.length) }, worker),
    );
    return exclusive(() => {
      const now = plan();
      if (now.state !== "planned" || now.revision !== revision)
        throw conflict(
          "The Adoption plan changed since you reviewed it; review it again",
        );
      if (accepted.size) save(all.map((r) => accepted.get(r.id) ?? r));
      return { revision: plan().revision, items: [...missing, ...results] };
    });
  }

  function bulk(
    request: BulkRequest,
  ): Promise<{ revision: number; items: BulkResult[] }> {
    if (request.action === "accept_suggested") return acceptSuggested(request);
    return exclusive(() => {
      const all = editable();
      const { rows: named, missing } = targets(all, request);
      const items = named.map((row) => edit(row, request));
      if (items.some((i) => i.result === "changed")) save(all);
      return { revision: plan().revision, items: [...missing, ...items] };
    });
  }

  return {
    scan,
    commit,
    retry,
    reopen,
    patchRow,
    bulk,

    setMonitor: (monitor: SeriesMonitor) =>
      exclusive(() => {
        editable();
        set({ monitor });
        bump();
      }),

    discard: () =>
      exclusive(() => {
        idleOrPlanned();
        db.transaction(() => {
          clear();
          set({
            state: "idle",
            monitor: "all",
            done: 0,
            total: 0,
            error: null,
            scanned_at: null,
            adopted: null,
            failed: null,
            adopted_titles: null,
          });
          bump();
        })();
      }),

    /** The plan's state without its rows: cheap enough for the stream to read on every tick. */
    progress() {
      const { state, done, total } = plan();
      return {
        state,
        done,
        total,
        current:
          state === "scanning" || state === "committing" ? current : null,
      };
    },

    get() {
      const p = plan();
      const all = rows();
      const { done, total, current } = this.progress();
      return {
        ...p,
        progress: { done, total, current },
        summary: summarize(all),
        result:
          p.adopted === null
            ? null
            : {
                adopted: p.adopted,
                failed: p.failed!,
                title_ids: JSON.parse(p.adopted_titles ?? "[]") as number[],
                outcomes: outcomesOf(all),
              },
      };
    },

    /** A page of the rows under review, or with `outcome` of those a commit kept as that. */
    rows(
      filter: Filter | undefined,
      outcome: Outcome | undefined,
      offset: number,
      limit = Infinity,
    ) {
      const all = rows();
      const kept = filtered(all, filter).filter(
        (r) => r.outcome === (outcome ?? null),
      );
      return {
        items: kept.slice(offset, offset + limit),
        total: kept.length,
        counts: summarize(all),
      };
    },

    /** Resolves when no scan or commit runs. */
    wait: () => running,

    async stop(): Promise<void> {
      stopping.abort();
      await running;
    },
  };
}

export type Adoption = ReturnType<typeof createAdoption>;
