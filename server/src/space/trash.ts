// The trash of Free up space: files wait a week in a hidden folder of their own Root folder, and can be put back.
//
// They only ever move by name, so they stay on their disk and are never copied. What is about to move is committed
// to the database first, and what did move is read back off the disk, never assumed. So a run that died at any point is
// finished by the next pass:
//   into the trash:  make the folder, commit the plan and unmonitor, rename, then drop the `files` rows of what is in the trash;
//   out of it:       commit where each file goes, rename, then write the `files` rows and drop the entry;
//   for good:        delete the files, then drop the entry, then its folder.
// An entry's folder is there for as long as its row is. When it cannot be found the disk is away, and nothing is decided.
import {
  closeSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, relative } from "node:path";
import { notFound, Problem } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import { resolutionName } from "../history/history.ts";
import type { Context } from "../imports/context.ts";
import {
  codeOfError,
  extension,
  isInside,
  sidecarsOf,
  stemOf,
  subtitleExts,
  trashFolder,
} from "../imports/files.ts";
import type { FileRecord } from "../imports/records.ts";
import type { TitleRecord } from "../library/records.ts";
import type { Library } from "../library/service.ts";
import type { Resolution } from "../profiles/service.ts";

/** How long files wait before they are deleted for good. */
export const trashDays = 7;
const waitMs = trashDays * 24 * 60 * 60 * 1000;

/** An episode by what a refresh keeps it by: its TheTVDB id, else its place. */
interface EpisodeKey {
  tvdbId: number | null;
  season: number;
  number: number;
}

type Stored = FileRecord & {
  replaced_score: number | null;
  resolution: Resolution;
  episodes: EpisodeKey[];
};

/** `on` is the Movie's or the season's own switch. */
interface Monitoring {
  on: number;
  episodes: (EpisodeKey & { monitored: number; uhd: number })[];
}

interface Entry {
  id: string;
  title_id: number | null;
  title: string;
  year: number | null;
  season: number | null;
  root_folder: string;
  folder: string | null;
  monitoring: string;
  state: "moving" | "held" | "returning";
  expires_at: number;
}

interface TrashFile {
  id: number;
  name: string;
  path: string;
  target: string | null;
  size: number;
  mtime: number;
  inode: string;
  record: string | null;
}

export interface TrashDeps {
  store: Store;
  context: Context;
  library: Pick<Library, "patch" | "monitorSeason">;
  /** Scores a Version's files again: the Profile or TRaSH's data may have changed while one was in the trash. */
  rescore?: (titleId: number, versionId: number) => unknown;
  now?: () => number;
  /** A seam for tests: called wherever a crash would leave something half done. */
  step?: () => void;
}

export type Disk = ReturnType<typeof lstatSync> | null;

/** What deleting these files gives back: a file with a link elsewhere stays on the disk. */
export function freed(paths: string[], disk: (path: string) => Disk): number {
  const links = new Map<string, { size: number; here: number; all: number }>();
  for (const path of paths) {
    const stat = disk(path);
    if (!stat) continue; // Already gone: nothing to give back
    const inode = `${stat.dev}:${stat.ino}`;
    const found = links.get(inode);
    if (found) found.here++;
    else
      links.set(inode, {
        size: Number(stat.size),
        here: 1,
        all: Number(stat.nlink),
      });
  }
  return [...links.values()].reduce(
    (sum, l) => sum + (l.here >= l.all ? l.size : 0),
    0,
  );
}

const refuse = (detail: string) => new Problem(409, "cannot_undo", detail);

/** Whether anything is at the path, a dangling link included. It throws when that cannot be told. */
function isAt(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(codeOfError(error)!)) return false;
    throw error;
  }
}

/** Whether the file at the path is this one, which a rename leaves as large and as old as it was. */
function isSame(path: string, f: { size: number; mtime: number }): boolean {
  if (!isAt(path)) return false;
  const { size, mtimeMs } = lstatSync(path);
  return size === f.size && Math.abs(mtimeMs - f.mtime) < 2;
}

const inodeOf = (path: string) => String(lstatSync(path, { bigint: true }).ino);

const identityOf = (path: string) => {
  const { size, mtimeMs } = lstatSync(path);
  return { size, mtime: mtimeMs, inode: inodeOf(path) };
};

/** Whether two names are of one file. */
function isOne(a: string, b: string): boolean {
  if (!isAt(a) || !isAt(b)) return false;
  const [x, y] = [a, b].map((path) => lstatSync(path, { bigint: true }));
  return x!.dev === y!.dev && x!.ino === y!.ino && x!.nlink > 1n;
}

const isFolder = (path: string) => {
  try {
    return lstatSync(path).isDirectory(); // A link to a folder is not one
  } catch {
    return false;
  }
};

function reasonOf(error: unknown): string {
  if (error instanceof Problem) return error.detail;
  if (codeOfError(error) === "EXDEV")
    return "it is on another disk than the Root folder's trash";
  return (
    codeOfError(error) ??
    (error instanceof Error ? error.message : String(error))
  );
}

/** Writes a folder's names to the disk, and says whether this file system can. */
function flush(dir: string): boolean {
  try {
    const fd = openSync(dir, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return true;
  } catch {
    return false;
  }
}

/** Removes a folder only when nothing is in it. */
function removeEmpty(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    // Something else is in it, or it is gone.
  }
}

export function createTrash(deps: TrashDeps) {
  const { store, context, library } = deps;
  const { db } = store;
  const { records, history } = context;
  const now = deps.now ?? context.now;
  const rename = context.rename ?? renameSync;
  const step = () => deps.step?.();

  /**
   * Gives a file another name on its disk, and fails when that name is taken: a rename would replace what is there. So
   * it gets the new name first and then loses the old one. A run that died in between is finished by the same call.
   */
  function move(from: string, to: string): void {
    if (isAt(to)) {
      if (!isOne(from, to))
        throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
      unlinkSync(from);
      return;
    }
    if (!context.rename) {
      let linked = false;
      try {
        linkSync(from, to);
        linked = true;
      } catch (error) {
        // Not every file system has links, nor may every user link to a file of someone else's.
        if (
          !["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EMLINK"].includes(
            codeOfError(error)!,
          )
        )
          throw error;
      }
      if (linked) {
        try {
          // The new name is on the disk before the old one goes, or a power cut could take both.
          if (flush(dirname(to))) {
            step();
            // Looked at again: a name is only removed while the other is of the same file.
            if (isOne(from, to)) unlinkSync(from);
            else if (!isAt(to))
              throw new Error("it was removed while it moved");
            return; // What is at the old name now, if anything, is another file
          }
        } catch (error) {
          // Only while the old name is there: else this is the last one.
          if (isOne(from, to)) unlinkSync(to);
          throw error;
        }
        if (!isOne(from, to)) throw new Error("it changed while it moved");
        unlinkSync(to);
      }
      if (isAt(to))
        throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
    }
    rename(from, to);
  }

  const entryOf = (id: string) =>
    db
      .query<Entry, [string]>("SELECT * FROM trash_entries WHERE id = ?")
      .get(id);
  const filesOf = (id: string) =>
    db
      .query<TrashFile, [string]>(
        "SELECT * FROM trash_files WHERE entry_id = ? ORDER BY id",
      )
      .all(id);
  const drop = (id: string) =>
    db.query("DELETE FROM trash_entries WHERE id = ?").run(id);
  const hold = (id: string) =>
    db
      .query(
        "UPDATE trash_entries SET state = 'held', expires_at = ? WHERE id = ?",
      )
      .run(now() + waitMs, id);

  const trashOf = (e: Entry) => join(e.root_folder, trashFolder);
  const folderOf = (e: Entry) => join(trashOf(e), e.id);
  /** Whether the entry's folder is there. Neither it nor the trash may be a link to somewhere else. */
  const isThere = (e: Entry) => isFolder(trashOf(e)) && isFolder(folderOf(e));

  const nameOf = (e: Entry) =>
    e.season === null ? e.title : `${e.title}, season ${e.season}`;

  /** "film.mkv" or "10 files of season 1", for the Log, which names the Title itself while there is one. */
  function whatOf(e: Entry, files: TrashFile[]): string {
    const videos = files.filter((f) => f.record);
    const of = e.title_id === null ? ` of ${nameOf(e)}` : "";
    if (videos.length === 1) return `${basename(videos[0]!.path)}${of}`;
    return `${videos.length} files${of || (e.season === null ? "" : ` of season ${e.season}`)}`;
  }

  /** Commits and waits for the disk: a power cut must not undo a plan its files already followed. */
  function durably(work: () => void): void {
    db.run("PRAGMA synchronous = FULL");
    try {
      db.transaction(work)();
    } finally {
      db.run("PRAGMA synchronous = NORMAL");
    }
  }

  const episodesOf = (titleId: number) =>
    db
      .query<
        {
          id: number;
          tvdbId: number | null;
          season: number;
          number: number;
          monitored: number;
          uhd: number;
        },
        [number]
      >(
        "SELECT id, tvdb_id AS tvdbId, season, number, monitored, uhd FROM episodes WHERE title_id = ?",
      )
      .all(titleId);

  const match = <T extends EpisodeKey>(episodes: T[], key: EpisodeKey) =>
    (key.tvdbId !== null && episodes.find((e) => e.tvdbId === key.tvdbId)) ||
    episodes.find((e) => e.season === key.season && e.number === key.number);

  function monitoringOf(t: TitleRecord, season: number | null): Monitoring {
    if (season === null) return { on: t.monitored, episodes: [] };
    return {
      on: records.seasonsOf(t.id).find((s) => s.number === season)!.monitored,
      episodes: episodesOf(t.id)
        .filter((e) => e.season === season)
        .map(({ id: _, ...e }) => e),
    };
  }

  /**
   * Turns on again what was on before, and nothing off: a Movie that went in two parts was already off for the second,
   * and somebody may have turned it on since. An episode that is not among the `known` was made again just now, and
   * gets exactly what it had.
   */
  function restoreMonitoring(e: Entry, known?: Set<number>): void {
    if (e.title_id === null) return;
    const before = JSON.parse(e.monitoring) as Monitoring;
    if (e.season === null) {
      db.query(
        "UPDATE titles SET monitored = max(monitored, ?) WHERE id = ?",
      ).run(before.on, e.title_id);
      return;
    }
    const episodes = episodesOf(e.title_id);
    for (const was of before.episodes) {
      const episode = match(episodes, was);
      if (episode)
        db.query("UPDATE episodes SET monitored = ?, uhd = ? WHERE id = ?").run(
          known && !known.has(episode.id)
            ? was.monitored
            : Math.max(was.monitored, episode.monitored),
          was.uhd,
          episode.id,
        );
    }
    db.query(
      "UPDATE seasons SET monitored = max(monitored, ?) WHERE title_id = ? AND number = ?",
    ).run(before.on, e.title_id, e.season);
  }

  /** An entry's folder, and the trash when there is none yet. It is on the disk before anything counts on it. */
  function makeFolder(folder: string): void {
    const trash = dirname(folder);
    mkdirSync(trash, { recursive: true });
    if (!isFolder(trash)) throw new Error(`${trash} is a link, not a folder`);
    mkdirSync(folder);
    flush(trash);
    flush(dirname(trash));
  }

  /**
   * Moves a Movie's or a season's files to the trash and stops monitoring it. `left` says why something stayed; if
   * nothing went, the monitoring is as it was.
   */
  function put(
    titleId: number,
    season: number | null,
  ): Promise<{ moved: number; left: string[] }> {
    return context.locked(titleId, () => {
      const t = records.title(titleId);
      if (!t) throw notFound("no such Title");
      if (!context.rootUsable(t.root_folder))
        throw new Error("its Root folder cannot be reached");
      const left: string[] = [];
      const byFile = records.episodesByFile(titleId);
      const episodes = episodesOf(titleId);
      const names = new Set<string>();
      const plan = new Map<
        string,
        {
          name: string;
          size: number;
          mtime: number;
          inode: string;
          record: Stored | null;
        }
      >();
      const add = (path: string, record: Stored | null) => {
        if (plan.has(path)) return;
        // Two folders can hold a file of the same name, and a disk may not tell `A` from `a`.
        const same = (name: string) => name.normalize("NFC").toLowerCase();
        let name = basename(path);
        while (names.has(same(name))) name = randomUUID() + extension(path);
        names.add(same(name));
        plan.set(path, { name, ...identityOf(path), record });
      };
      for (const version of records.versionsOf(titleId)) {
        for (const file of records.filesOfVersion(version.id)) {
          const held = byFile.get(file.id) ?? [];
          if (season !== null && !held.some((e) => e.season === season))
            continue;
          if (!isAt(file.path)) {
            left.push(`${basename(file.path)} is not on the disk`);
            continue;
          }
          const record = {
            ...(file as Stored),
            resolution: version.resolution,
            episodes: held.map(({ id }) => {
              const { tvdbId, season, number } = episodes.find(
                (e) => e.id === id,
              )!;
              return { tvdbId, season, number };
            }),
          };
          add(file.path, record);
          for (const sub of sidecarsOf(file.path, subtitleExts)) add(sub, null);
        }
      }
      if (!plan.size) return { moved: 0, left };

      const id = randomUUID();
      try {
        makeFolder(join(t.root_folder, trashFolder, id));
      } catch (error) {
        return { moved: 0, left: [...left, reasonOf(error)] };
      }
      step();
      durably(() => {
        db.query(
          `INSERT INTO trash_entries (id, title_id, title, year, season, root_folder, folder, monitoring, state, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'moving', ?)`,
        ).run(
          id,
          t.id,
          t.title || t.original_title,
          t.year,
          season,
          t.root_folder,
          t.folder,
          JSON.stringify(monitoringOf(t, season)),
          now() + waitMs,
        );
        for (const [path, f] of plan)
          db.query(
            "INSERT INTO trash_files (entry_id, name, path, size, mtime, inode, record) VALUES (?, ?, ?, ?, ?, ?, ?)",
          ).run(
            id,
            f.name,
            path,
            f.size,
            f.mtime,
            f.inode,
            f.record && JSON.stringify(f.record),
          );
        if (season === null) library.patch(titleId, { monitored: false });
        else library.monitorSeason(titleId, season, { monitored: false });
      });
      step();
      const entry = entryOf(id)!;
      for (const [path, f] of plan) {
        if (!f.record) continue; // A subtitle follows once its video is there
        try {
          move(path, join(folderOf(entry), f.name));
        } catch (error) {
          left.push(`${basename(path)}: ${reasonOf(error)}`);
        }
        step();
      }
      const moved = settle(entry, left);
      if (moved === null) left.push("the disk went away");
      return { moved: moved ?? 0, left };
    });
  }

  /**
   * Finishes a move into the trash by what is on the disk: a file in the trash leaves the Library, one that is not
   * leaves the entry. How many videos are in the trash, or null while the disk is away.
   */
  function settle(entry: Entry, left: string[] = []): number | null {
    const files = filesOf(entry.id);
    if (!isThere(entry)) return null;
    const placeOf = (f: TrashFile) => join(folderOf(entry), f.name);
    const videos = files.filter((f) => f.record && isAt(placeOf(f)));
    for (const f of videos)
      if (isOne(f.path, placeOf(f))) move(f.path, placeOf(f));
    // One that cannot follow its video stays on record, so that Clean up leaves it and Undo finds it.
    const behind: TrashFile[] = [];
    for (const f of files) {
      if (
        f.record ||
        !isSame(f.path, f) ||
        !videos.some((v) => f.path.startsWith(`${stemOf(v.path)}.`))
      )
        continue;
      try {
        move(f.path, placeOf(f));
      } catch (error) {
        behind.push(f);
        left.push(`${basename(f.path)}: ${reasonOf(error)}`);
      }
      step();
    }
    const moved = files.filter((f) => isAt(placeOf(f)));
    if (!isThere(entry)) return null;
    flush(folderOf(entry));
    for (const dir of new Set(moved.map((f) => dirname(f.path)))) flush(dir);
    durably(() => {
      if (!moved.length) {
        restoreMonitoring(entry);
        drop(entry.id);
        return;
      }
      for (const f of files) {
        if (behind.includes(f)) continue;
        if (!moved.includes(f)) {
          db.query("DELETE FROM trash_files WHERE id = ?").run(f.id);
        } else if (f.record)
          db.query("DELETE FROM files WHERE id = ? AND path = ?").run(
            (JSON.parse(f.record) as Stored).id,
            f.path,
          );
      }
      hold(entry.id);
    });
    step();
    const what = whatOf(entry, moved.length ? moved : files);
    const about = {
      titleId: entry.title_id ?? undefined,
      trigger: context.trigger("trash"),
    };
    const why = left.length ? `; left ${left.join(", ")}` : "";
    if (!moved.length) {
      removeEmpty(folderOf(entry));
      history.record({
        ...about,
        kind: "monitoring",
        message: `${nameOf(entry)}: monitored as before, since nothing went to the trash${why}`,
        reason: "its files could not be moved to the trash",
      });
      return 0;
    }
    if (entry.folder)
      context.folderChanged?.(join(entry.root_folder, entry.folder));
    history.record({
      ...about,
      kind: "file_trashed",
      message: `Moved ${what} to the trash${why}`,
      reason: "deleted to free up space",
      data: { paths: moved.map((f) => f.path) },
    });
    return moved.filter((f) => f.record).length;
  }

  const setTargets = (files: TrashFile[]) => {
    for (const f of files)
      db.query(
        "UPDATE trash_files SET target = ?, size = ?, mtime = ?, inode = ? WHERE id = ?",
      ).run(f.target, f.size, f.mtime, f.inode, f.id);
  };

  /** Where a file goes back to: its place in the Title's folder, which may have been renamed or moved meanwhile. */
  function targetOf(e: Entry, t: TitleRecord, path: string): string {
    const old = e.folder && join(e.root_folder, e.folder);
    return old && t.folder && isInside(path, old)
      ? join(t.root_folder, t.folder, relative(old, path))
      : path;
  }

  /**
   * Puts an entry's files back, or refuses and leaves it in the trash. Returns the names of those that somebody took
   * out of the trash meanwhile. Run again on an entry it died on, it carries on from there.
   */
  function putBack(id: string): string[] {
    const entry = entryOf(id);
    if (!entry || entry.state === "moving")
      throw notFound("It is no longer in the trash");
    const again = entry.state === "returning";
    if (!isThere(entry))
      throw refuse(`The trash in ${entry.root_folder} cannot be reached`);
    const t = entry.title_id === null ? null : records.title(entry.title_id);
    if (t && !context.rootUsable(t.root_folder))
      throw refuse(`The Root folder ${t.root_folder} cannot be reached`);
    const inTrash = (f: TrashFile) => join(folderOf(entry), f.name);
    let files = filesOf(id);
    const missing: string[] = [];
    try {
      if (!t)
        throw refuse(
          `${nameOf(entry)} is no longer in the Library. Its files are in ${folderOf(entry)} until they are deleted`,
        );
      // The Title may have moved since a run that died, and what that run had put back with it.
      files = files.map((f) =>
        again && !isAt(inTrash(f)) && isSame(f.target!, f)
          ? f
          : { ...f, target: targetOf(entry, t, f.path) },
      );
      if (again) durably(() => setTargets(files));
      const present = files.filter((f) => {
        // A subtitle that could not go to the trash is still in its place.
        const back =
          (again || !f.record) && !isAt(inTrash(f)) && isSame(f.target!, f);
        if (!back && !isAt(inTrash(f))) {
          missing.push(f.name);
          return false;
        }
        // A run that died can have left a file with both names. Any other link there is somebody's own.
        if (
          !back &&
          isAt(f.target!) &&
          !(again && isOne(inTrash(f), f.target!))
        )
          throw refuse(`Another file is at ${f.target} now`);
        return true;
      });
      if (!isThere(entry) || !context.rootUsable(t.root_folder))
        throw refuse("The disk went away");
      if (!present.some((f) => f.record))
        throw refuse("Its files are no longer in the trash");
      const versions = records.versionsOf(t.id);
      const episodes = episodesOf(t.id);
      const videos = present.flatMap((f) => {
        if (!f.record) return [];
        const file = JSON.parse(f.record) as Stored;
        const version = versions.find((v) => v.resolution === file.resolution);
        const copy = resolutionName(file.resolution);
        if (!version) throw refuse(`The Title has no ${copy} Version any more`);
        const taken = file.episodes.length
          ? file.episodes.some((key) => {
              const episode = match(episodes, key);
              return episode && records.cell(version.id, episode.id);
            })
          : records.filesOfVersion(version.id).length > 0;
        if (taken)
          throw refuse(
            `The ${copy} Version already has another file in place of ${basename(f.path)}`,
          );
        return [{ target: f.target!, file, versionId: version.id }];
      });

      if (!again) {
        durably(() => {
          // One that is gone is forgotten: whatever is in its old place is not Kestrel's to take back.
          db.query(
            "DELETE FROM trash_files WHERE entry_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))",
          ).run(id, JSON.stringify(present.map((f) => f.id)));
          // As they are now: a disk may number its files anew each time it is mounted.
          setTargets(
            present.map((f) =>
              isAt(inTrash(f)) ? { ...f, ...identityOf(inTrash(f)) } : f,
            ),
          );
          db.query(
            "UPDATE trash_entries SET state = 'returning' WHERE id = ?",
          ).run(id);
        });
        step();
      }
      for (const f of present) {
        if (!isAt(inTrash(f))) continue; // Back since the run that died
        mkdirSync(dirname(f.target!), { recursive: true });

        try {
          move(inTrash(f), f.target!);
        } catch (error) {
          if (codeOfError(error) === "EEXIST")
            throw refuse(`Another file is at ${f.target} now`);
          throw refuse(
            codeOfError(error) === "EXDEV"
              ? `The Title is in a Root folder on another disk now, ${t.root_folder}`
              : `${basename(f.path)} could not be moved back: ${reasonOf(error)}`,
          );
        }
        step();
      }
      for (const dir of new Set(present.map((f) => dirname(f.target!))))
        flush(dir);
      // Nothing is listed that is not there: the disk may have gone away half way.
      if (!isThere(entry) || !present.every((f) => isAt(f.target!)))
        throw refuse("The disk went away");
      // On the disk before the folder goes, without which it could not be finished.
      durably(() => {
        for (const { target, file, versionId } of videos)
          insert(t.id, versionId, target, file);
        restoreMonitoring(entry, new Set(episodes.map((e) => e.id)));
        drop(id);
      });
      step();
      removeEmpty(folderOf(entry));
      if (t.folder) context.folderChanged?.(join(t.root_folder, t.folder));
      history.record({
        kind: "file_restored",
        titleId: t.id,
        trigger: context.trigger("trash"),
        message: `Put ${whatOf(entry, present)} back from the trash${missing.length ? `; no longer there: ${missing.join(", ")}` : ""}`,
        reason: "undone by hand, with the monitoring as it was before",
        data: { paths: present.map((f) => f.target!) },
      });
      for (const versionId of new Set(videos.map((v) => v.versionId))) {
        try {
          deps.rescore?.(t.id, versionId);
        } catch (error) {
          console.warn(`scoring what was put back failed:`, error);
        }
      }
      return missing;
    } catch (error) {
      if (entryOf(id)?.state === "returning") rollBack(id);
      throw error instanceof Problem ? error : refuse(reasonOf(error));
    }
  }

  /** Takes back into the trash what a refused Undo had already moved out. */
  function rollBack(id: string): void {
    const entry = entryOf(id)!;
    const listed = records.heldPaths();
    let whole = true;
    for (const f of filesOf(id)) {
      const there = join(folderOf(entry), f.name);
      // Only what Undo put there: another file may have taken the place since a run that died.
      const ours = isAt(there)
        ? isOne(there, f.target!)
        : isSame(f.target!, f) && inodeOf(f.target!) === f.inode;
      if (listed.has(f.target!)) continue;
      if (!ours) {
        // It looks like the file but has another number. Not sure enough to take it, nor to forget it.
        if (!isAt(there) && isSame(f.target!, f)) whole = false;
        continue;
      }
      try {
        move(f.target!, there);
      } catch (error) {
        whole = false;
        console.warn(`taking ${f.target} back failed:`, reasonOf(error));
      }
      step();
    }
    const t = entry.title_id === null ? null : records.title(entry.title_id);
    // The next pass tries again.
    if (!whole || !isThere(entry) || (t && !context.rootUsable(t.root_folder)))
      return;
    flush(folderOf(entry));
    hold(id);
  }

  /** The `files` row as it was, with its episodes and any open Report about it. */
  function insert(
    titleId: number,
    versionId: number,
    path: string,
    file: Stored,
  ): void {
    const { lastInsertRowid } = db
      .query(
        `INSERT INTO files (version_id, grab_id, path, size, release_name, parsed_release, probe, score, replaced_score, misfit, original_only, imported_at)
         VALUES (?, (SELECT id FROM grabs WHERE id = ? AND title_id = ?), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        versionId,
        file.grab_id,
        titleId,
        path,
        file.size,
        file.release_name,
        file.parsed_release,
        file.probe,
        file.score,
        file.replaced_score,
        file.misfit,
        file.original_only,
        file.imported_at,
      );
    const fileId = Number(lastInsertRowid);
    // A refresh deletes a Placeholder Episode that has no file.
    const have = episodesOf(titleId);
    const gone = file.episodes.filter((key) => !match(have, key));
    if (gone.length) context.placeholders(titleId, gone);
    const episodes = episodesOf(titleId);
    const held = file.episodes.map((key) => match(episodes, key)!.id);
    for (const episodeId of held)
      db.query(
        "INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (?, ?, ?)",
      ).run(fileId, versionId, episodeId);
    // Else the Report would take the file it is about for the one that replaced it.
    for (const episodeId of held.length ? held : [null])
      db.query(
        `UPDATE report_units SET file_id = ? WHERE file_id IS NULL AND episode_id IS ?
           AND report_id IN (SELECT id FROM reports WHERE status = 'open' AND version_id = ?)`,
      ).run(fileId, episodeId, versionId);
  }

  const lockedEntry = <T>(e: Entry, work: () => T): Promise<T> =>
    e.title_id === null
      ? Promise.resolve().then(work)
      : context.locked(e.title_id, work);

  async function undo(id: string): Promise<string[]> {
    const entry = entryOf(id);
    if (!entry || entry.state === "moving")
      throw notFound("It is no longer in the trash");
    if (entry.title_id !== null && context.importing(entry.title_id))
      throw refuse("An Import into the Title is running");
    return lockedEntry(entry, () => putBack(id));
  }

  /**
   * Deletes an entry's files for good and says what that freed. It throws with the reason when some are left. One whose
   * folder is not there is never forgotten, not even by hand: another disk may be mounted in its place.
   */
  function purge(entry: Entry, reason: string): number {
    if (!isThere(entry))
      throw new Error(`the trash in ${entry.root_folder} cannot be reached`);

    const files = filesOf(entry.id);
    const deleted: TrashFile[] = [];
    const left: string[] = [];
    let bytes = 0;
    for (const f of files) {
      if (basename(f.name) !== f.name)
        throw new Error(`${f.name} is not a name in the trash`);
      const path = join(folderOf(entry), f.name);
      try {
        if (isAt(path)) {
          const { nlink, size } = lstatSync(path);
          unlinkSync(path); // Never what a link points to, and never a folder
          if (nlink === 1) bytes += size;
          deleted.push(f);
        } else if (!isThere(entry)) throw new Error("the disk went away");
        db.query("DELETE FROM trash_files WHERE id = ?").run(f.id);
      } catch (error) {
        left.push(`${f.name}: ${reasonOf(error)}`);
      }
      step();
    }
    if (!left.length && !isThere(entry)) left.push("the disk went away");
    if (!left.length) {
      durably(() => drop(entry.id));
      step();
      removeEmpty(folderOf(entry));
    }
    if (deleted.some((f) => f.record))
      history.record({
        kind: "delete",
        titleId: entry.title_id ?? undefined,
        trigger: context.trigger("trash"),
        message: `Deleted ${whatOf(entry, deleted)} for good`,
        reason,
        data: { paths: deleted.map((f) => f.path) },
      });
    if (left.length) throw new Error(left.join(", "));
    return bytes;
  }

  /** Deletes these entries for good, now. */
  function deleteNow(ids: string[]) {
    let deleted = 0;
    let bytes = 0;
    const failed: { title: string; reason: string }[] = [];
    for (const id of ids) {
      const entry = entryOf(id);
      if (!entry || entry.state === "moving") continue; // Put back or deleted meanwhile
      if (entry.state === "returning") {
        failed.push({
          title: nameOf(entry),
          reason: "an Undo of it is not finished",
        });
        continue;
      }
      try {
        bytes += purge(entry, "deleted from the trash by hand");
        deleted++;
      } catch (error) {
        failed.push({ title: nameOf(entry), reason: reasonOf(error) });
      }
    }
    return { deleted, bytes, failed };
  }

  /** Finishes what a run that died left, then deletes for good what has waited its week. */
  async function run(): Promise<void> {
    const having = (state: string) =>
      db
        .query<Entry, [string]>("SELECT * FROM trash_entries WHERE state = ?")
        .all(state);
    for (const entry of [...having("moving"), ...having("returning")]) {
      try {
        await lockedEntry(entry, () =>
          entry.state === "moving" ? settle(entry) : putBack(entry.id),
        );
      } catch (error) {
        console.warn(`the trash: ${nameOf(entry)}:`, reasonOf(error));
      }
    }
    for (const entry of having("held")) {
      if (entry.expires_at > now()) continue;
      try {
        purge(entry, `its ${trashDays} days in the trash were over`);
      } catch (error) {
        console.warn(`emptying the trash: ${nameOf(entry)}:`, reasonOf(error));
      }
    }
  }

  /** What of an entry is in the trash, or null while that cannot be told. */
  function inTrashOf(e: Entry): TrashFile[] | null {
    if (e.state !== "held") return null;
    try {
      const files = filesOf(e.id).filter((f) =>
        isAt(join(folderOf(e), f.name)),
      );
      return isThere(e) ? files : null;
    } catch {
      return null;
    }
  }

  /** What is in the trash, also where an Undo died half way, what goes first on top, and what deleting all of it that can be reached frees. */
  function list() {
    const freedBy = (paths: string[]) =>
      freed(paths, (path) => lstatSync(path));
    const all: string[] = [];
    const entries = db
      .query<Entry, []>(
        "SELECT * FROM trash_entries WHERE state <> 'moving' ORDER BY expires_at, rowid",
      )
      .all()
      .flatMap((e) => {
        const found = inTrashOf(e);
        const files = found ?? filesOf(e.id);
        if (!files.length) return []; // Deleted by hand
        const paths = (found ?? []).map((f) => join(folderOf(e), f.name));
        all.push(...paths);
        return [
          {
            id: e.id,
            title: e.title,
            year: e.year,
            season: e.season,
            files: files.filter((f) => f.record).length,
            reachable: !!found,
            /** What deleting it frees; while the disk is away, how large the files were. */
            size: found
              ? freedBy(paths)
              : files.reduce((sum, f) => sum + f.size, 0),
            expiresAt: e.expires_at,
          },
        ];
      });
    // Not the sum of theirs: two entries can hold links to one file.
    return { entries, size: freedBy(all) };
  }

  return { put, undo, deleteNow, run, list };
}

export type Trash = ReturnType<typeof createTrash>;
