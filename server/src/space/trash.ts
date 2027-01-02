// The trash of Free up space: files wait a week in a hidden folder of their own Root folder, and can be put back.
//
// They only ever move by name, so they stay on their disk and are never copied. What is about to move is committed
// to the database first, and what did move is read back off the disk, never assumed. So a run that died at any point is
// finished by the next pass:
//   into the trash:  make the folder, commit the plan and unmonitor, rename, then drop the `files` rows of what is in the trash;
//   out of it:       commit that it goes back, give every file its old name too, take the names in the trash away, then
//                    write the `files` rows and drop the entry;
//   for good:        delete the files, then drop the entry, then its folder.
// Nothing else changes a Title's files before that (`finishTrash`). A file is only moved or deleted while it is as large
// and as old as on record, so another one in its place is left alone.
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
  statSync,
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
  videoOf,
  subtitleExts,
  trashFolder,
} from "../imports/files.ts";
import type { FileRecord } from "../imports/records.ts";
import type { TitleRecord } from "../library/records.ts";
import type { Library } from "../library/service.ts";
import type { Resolution } from "../profiles/service.ts";
import { forgetEntry, forgetReturn, keepForReturn } from "./returns.ts";

/** How long files wait before they are deleted for good. */
export const trashDays = 7;
const waitMs = trashDays * 24 * 60 * 60 * 1000;

/** An episode as it was: its row, its TheTVDB id and its place, any of which a refresh may change or take away. */
interface EpisodeKey {
  id: number;
  tvdbId: number | null;
  season: number;
  number: number;
}

type Stored = FileRecord & {
  replaced_score: number | null;
  resolution: Resolution;
  episodes: EpisodeKey[];
};

interface PutBack {
  missing: string[];
  unlisted: string[];
}

/**
 * `on` is the Movie's or the season's own switch. An entry of one Version also says which episodes it held a file of,
 * `held`, what had been dropped before, and the `newest` episode there was.
 */
interface Monitoring {
  on: number;
  dropped?: Resolution | null;
  newest?: number;
  episodes: (EpisodeKey & {
    monitored: number;
    uhd: number;
    dropped?: Resolution | null;
    held?: boolean;
  })[];
}

interface Entry {
  id: string;
  title_id: number | null;
  title: string;
  year: number | null;
  season: number | null;
  copy: Resolution | null;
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
  size: number;
  mtime: number;
  record: string | null;
}

export interface TrashDeps {
  store: Store;
  context: Context;
  library: Pick<Library, "patch" | "monitorSeason" | "dropCopy">;
  /** Scores a Version's files again: the Profile or TRaSH's data may have changed while one was in the trash. */
  rescore?: (titleId: number, versionId: number) => unknown;
  now?: () => number;
  /** A seam for tests: called wherever a crash would leave something half done. */
  step?: () => void;
  /** Another: told each folder whose names were just written to the disk. */
  synced?: (dir: string) => void;
}

export type Disk = ReturnType<typeof lstatSync> | null;

/**
 * What deleting these files gives back: a file with a link elsewhere stays on the disk, and so does what a symlink
 * points to. `disk` looks at the path itself.
 */
export function freed(paths: string[], disk: (path: string) => Disk): number {
  const links = new Map<string, { size: number; here: number; all: number }>();
  for (const path of paths) {
    const stat = disk(path);
    if (!stat || stat.isSymbolicLink()) continue; // Nothing to give back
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

/** What tells a file from another put in its place. Not its number: some disks give new ones at each mount. */
interface Identity {
  size: number;
  mtime: number;
}

const identityOf = (path: string): Identity => {
  const { size, mtimeMs } = lstatSync(path);
  return { size, mtime: mtimeMs };
};

/** Whether the file on record is at the path. */
function isSame(path: string, f: Identity): boolean {
  if (!isAt(path)) return false;
  const { size, mtime } = identityOf(path);
  return size === f.size && Math.abs(mtime - f.mtime) < 2;
}

/** Whether it may be the file on record, with a new date: enough to list it, not to move or delete it. */
const isLike = (path: string, f: Identity) =>
  isAt(path) && identityOf(path).size === f.size;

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
function sync(dir: string): boolean {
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

/** Whether the file at `path` is on the disk, and would be without `going`: a symlink to one of those would not. */
export function staysWithout(path: string, going: string[]): boolean {
  try {
    const file = statSync(path);
    if (!file.isFile()) return false;
    if (!lstatSync(path).isSymbolicLink()) return true;
    return !going.some((other) => {
      const gone = statSync(other);
      return gone.dev === file.dev && gone.ino === file.ino;
    });
  } catch {
    return false;
  }
}

export function createTrash(deps: TrashDeps) {
  const { store, context, library } = deps;
  const { db } = store;
  const { records, history } = context;
  const now = deps.now ?? context.now;
  const rename = context.rename ?? renameSync;
  const step = () => deps.step?.();
  const flush = (dir: string) => {
    deps.synced?.(dir);
    return sync(dir);
  };

  const taken = () =>
    Object.assign(new Error("another file is there"), { code: "EEXIST" });

  /**
   * Gives a file a second name, which is on the disk when this returns. A rename would replace what has the name, so it
   * is only for disks without links, and there the file loses its old name, unless it has to `keep` it.
   */
  function give(from: string, to: string, f: Identity, keep = false): void {
    if (!isSame(from, f)) throw new Error("it is not the file it was");
    if (isOne(from, to)) return; // From a run that died
    if (isAt(to)) throw taken();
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
        const synced = flush(dirname(to));
        if (synced && isSame(to, f)) return step();
        release(to, from);
        if (synced) throw new Error("it changed while it moved");
        if (isAt(to)) throw taken();
      }
    }
    if (keep) throw new Error("its disk has no links");
    rename(from, to);
    flush(dirname(to));
    step();
  }

  /** Takes a name from a file, but never its last one. */
  function release(name: string, other: string): void {
    if (isOne(name, other)) unlinkSync(name);
  }

  function move(from: string, to: string, f: Identity): void {
    give(from, to, f);
    try {
      release(from, to);
    } catch (error) {
      release(to, from);
      throw error;
    }
    if (!isSame(to, f)) throw new Error("it was removed while it moved");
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
    `${e.title}${e.season === null ? "" : `, season ${e.season}`}${e.copy ? `, ${resolutionName(e.copy)} Version` : ""}`;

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
          dropped: Resolution | null;
        },
        [number]
      >(
        "SELECT id, tvdb_id AS tvdbId, season, number, monitored, uhd, dropped FROM episodes WHERE title_id = ?",
      )
      .all(titleId);

  /**
   * Which episodes an entry's are now, decided together: TheTVDB's ids first, so that a renumbered one is not taken by
   * another that arrived at its old place. A place counts only for an episode nobody's id claims, and only if it is
   * still the same row, which a refresh keeps when TheTVDB gives it a new id, or one of the two has no id. `free` are
   * those whose place holds none, where a Placeholder Episode fits.
   */
  function matchAll<T extends EpisodeKey>(episodes: T[], keys: EpisodeKey[]) {
    const now = new Map<number, T>();
    const free = new Set<number>();
    for (const key of keys) {
      const same = episodes.find((e) => key.tvdbId && e.tvdbId === key.tvdbId);
      if (same) now.set(key.id, same);
    }
    const claimed = new Set([...now.values()].map((e) => e.id));
    for (const key of keys) {
      if (now.has(key.id)) continue;
      const there = episodes.find(
        (e) => e.season === key.season && e.number === key.number,
      );
      if (!there) free.add(key.id);
      else if (
        !claimed.has(there.id) &&
        (!key.tvdbId || !there.tvdbId || key.id === there.id)
      )
        now.set(key.id, there);
    }
    return { now, free };
  }

  const monitoredOf = (e: Entry) => JSON.parse(e.monitoring) as Monitoring;

  function monitoringOf(t: TitleRecord, season: number | null): Monitoring {
    if (season === null)
      return { on: t.monitored, dropped: t.dropped, episodes: [] };
    const all = episodesOf(t.id);
    return {
      on: records.seasonsOf(t.id).find((s) => s.number === season)!.monitored,
      newest: Math.max(...all.map((e) => e.id)),
      episodes: all.filter((e) => e.season === season),
    };
  }

  /**
   * Turns on again what was on before, and nothing off: a Movie that went in two parts was already off for the second,
   * and somebody may have turned it on since. An episode that is not among the `known` was made again just now, and
   * gets exactly what it had.
   */
  function restoreMonitoring(
    e: Entry,
    now: Map<number, { id: number }>,
    /** Left out when nothing went to the trash. */
    known?: Set<number>,
  ): void {
    if (e.title_id === null) return;
    if (e.copy) return wantAgain(e, e.copy, now, !!known);
    if (e.season !== null) {
      if (known) forgetReturn(db, e.title_id, e.season);
      else forgetEntry(db, e.title_id, e.season, e.id);
    }
    const before = monitoredOf(e);
    if (e.season === null) {
      db.query(
        "UPDATE titles SET monitored = max(monitored, ?) WHERE id = ?",
      ).run(before.on, e.title_id);
      return;
    }
    for (const was of before.episodes) {
      const episode = now.get(was.id);
      if (episode)
        db.query(
          known && !known.has(episode.id)
            ? "UPDATE episodes SET monitored = ?1, uhd = ?2 WHERE id = ?3"
            : "UPDATE episodes SET monitored = max(monitored, ?1) WHERE id = ?3",
        ).run(was.monitored, was.uhd, episode.id);
    }
    db.query(
      "UPDATE seasons SET monitored = max(monitored, ?) WHERE title_id = ? AND number = ?",
    ).run(before.on, e.title_id, e.season);
  }

  /**
   * The Version of an entry wants again what it wanted before, and nothing else changes: the other Version may have gone
   * to the trash since. An episode whose file went another way, in a second entry or for good, stays dropped.
   */
  function wantAgain(
    e: Entry,
    copy: Resolution,
    now: Map<number, { id: number }>,
    undone: boolean,
  ): void {
    const before = monitoredOf(e);
    const version = records
      .versionsOf(e.title_id!)
      .find((v) => v.resolution === copy);
    if (e.season === null) {
      if (undone || before.dropped !== copy)
        db.query(
          "UPDATE titles SET dropped = NULL WHERE id = ? AND dropped = ?",
        ).run(e.title_id, copy);
      return;
    }
    let left = false;
    for (const was of before.episodes) {
      const id = now.get(was.id)?.id;
      if (!id) continue;
      if (
        undone && was.held
          ? version && records.cell(version.id, id)
          : was.dropped !== copy
      )
        db.query(
          "UPDATE episodes SET dropped = NULL WHERE id = ? AND dropped = ?",
        ).run(id, copy);
      left ||= !!db
        .query("SELECT 1 FROM episodes WHERE id = ? AND dropped = ?")
        .get(id, copy);
    }
    if (left) return;
    db.query(
      "UPDATE seasons SET dropped = NULL WHERE title_id = ? AND number = ? AND dropped = ?",
    ).run(e.title_id, e.season, copy);
    // What came into being since took it from the season. What moved here may have been dropped with another one.
    db.query(
      `UPDATE episodes SET dropped = NULL WHERE title_id = ?1 AND season = ?2 AND dropped = ?3 AND id > ?4
         AND id NOT IN (SELECT json_extract(was.value, '$.id') FROM trash_entries o, json_each(o.monitoring, '$.episodes') was
                        WHERE o.title_id = ?1 AND o.copy = ?3 AND o.id <> ?5)`,
    ).run(e.title_id, e.season, copy, before.newest!, e.id);
  }

  /** Whether the other Version has a file on the disk for everything `copy` has one for. */
  function otherStays(
    titleId: number,
    season: number | null,
    copy: Resolution,
  ): boolean {
    const byFile = records.episodesByFile(titleId);
    const going = records
      .versionsOf(titleId)
      .filter((v) => v.resolution === copy)
      .flatMap((v) => records.filesOfVersion(v.id).map((f) => f.path))
      .filter(isAt);
    const holds = (mine: boolean) =>
      records
        .versionsOf(titleId)
        .filter((v) => (v.resolution === copy) === mine)
        .flatMap((v) => records.filesOfVersion(v.id))
        .filter((f) => mine || (!f.misfit && staysWithout(f.path, going)))
        .flatMap((f): (number | null)[] =>
          season === null
            ? [null]
            : (byFile.get(f.id) ?? [])
                .filter((e) => e.season === season)
                .map((e) => e.id),
        );
    const others = new Set(holds(false));
    return others.size > 0 && holds(true).every((id) => others.has(id));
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
   * Moves a Movie's or a season's files to the trash and stops monitoring it. Of one Version only, its `copy`, it takes
   * that one's files and lets only that one stop wanting it. A season that `comesBack` is left for Watch-ahead to bring
   * back. `check` throws to leave it all, once nothing else changes the Title. `left` says why something stayed; if nothing went, the
   * monitoring is as it was.
   */
  function put(
    titleId: number,
    season: number | null,
    copy: Resolution | null = null,
    comesBack = false,
    check?: () => void,
  ): Promise<{ moved: number; left: string[] }> {
    return context.locked(titleId, () => {
      const t = records.title(titleId);
      if (!t) throw notFound("no such Title");
      check?.();
      if (!context.rootUsable(t.root_folder))
        throw new Error("its Root folder cannot be reached");
      if (copy && !otherStays(titleId, season, copy))
        throw new Error("the other Version's files are not all on the disk");
      const left: string[] = [];
      const byFile = records.episodesByFile(titleId);
      const episodes = episodesOf(titleId);
      const names = new Set<string>();
      const plan = new Map<
        string,
        Identity & { name: string; record: Stored | null }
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
      const monitoring = monitoringOf(t, season);
      // `film.mkv` and `film.mp4` share their subtitles, and the one that stays needs them.
      const theirs = new Set(
        records
          .versionsOf(titleId)
          .filter((v) => copy && v.resolution !== copy)
          .flatMap((v) => records.filesOfVersion(v.id))
          .flatMap((f) => sidecarsOf(f.path, subtitleExts)),
      );
      for (const version of records.versionsOf(titleId)) {
        if (copy && version.resolution !== copy) continue;
        if (copy)
          for (const e of monitoring.episodes)
            e.held = !!records.cell(version.id, e.id);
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
              return { id, tvdbId, season, number };
            }),
          };
          add(file.path, record);
          for (const sub of sidecarsOf(file.path, subtitleExts))
            if (!theirs.has(sub)) add(sub, null);
        }
      }
      if (!plan.size) return { moved: 0, left };
      // What a Version had a file of or wanted, and was not dropped from it.
      const returning = monitoring.episodes.flatMap((e) => {
        const versions = records
          .versionsOf(titleId)
          .filter(
            ({ id, resolution }) =>
              e.dropped !== resolution &&
              (records.cell(id, e.id) ||
                (e.monitored && (resolution === "hd" || e.uhd))),
          )
          .map((v) => v.resolution);
        const { id, tvdbId, season, number } = e;
        return versions.length
          ? [{ id, tvdbId, season, number, versions }]
          : [];
      });

      const id = randomUUID();
      try {
        makeFolder(join(t.root_folder, trashFolder, id));
      } catch (error) {
        return { moved: 0, left: [...left, reasonOf(error)] };
      }
      step();
      durably(() => {
        db.query(
          `INSERT INTO trash_entries (id, title_id, title, year, season, copy, root_folder, folder, monitoring, state, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'moving', ?)`,
        ).run(
          id,
          t.id,
          t.title || t.original_title,
          t.year,
          season,
          copy,
          t.root_folder,
          t.folder,
          JSON.stringify(monitoring),
          now() + waitMs,
        );
        for (const [path, f] of plan)
          db.query(
            "INSERT INTO trash_files (entry_id, name, path, size, mtime, record) VALUES (?, ?, ?, ?, ?, ?)",
          ).run(
            id,
            f.name,
            path,
            f.size,
            f.mtime,
            f.record && JSON.stringify(f.record),
          );
        if (copy) library.dropCopy(titleId, season, copy);
        else if (season === null) library.patch(titleId, { monitored: false });
        else {
          library.monitorSeason(titleId, season, { monitored: false });
          if (comesBack)
            keepForReturn(db, titleId, season, now(), returning, id);
          else forgetReturn(db, titleId, season);
        }
      });
      step();
      const moved = settle(entryOf(id)!, left, true);
      if (moved === null) left.push("the disk went away");
      return { moved: moved ?? 0, left };
    });
  }

  /**
   * Finishes a move into the trash by what is on the disk: a file in the trash leaves the Library, one that is not
   * leaves the entry. A `fresh` one still has to go there. How many videos are in the trash, or null while the disk is
   * away.
   */
  function settle(
    entry: Entry,
    left: string[] = [],
    fresh = false,
  ): number | null {
    const files = filesOf(entry.id);
    if (!isThere(entry)) return null;
    const placeOf = (f: TrashFile) => join(folderOf(entry), f.name);
    // Nobody else puts files there. One that changed since stays listed, and is neither put back nor deleted.
    const inTrash = (f: TrashFile) => isAt(placeOf(f));
    const tryMove = (f: TrashFile) => {
      try {
        move(f.path, placeOf(f), f);
        return true;
      } catch (error) {
        left.push(`${basename(f.path)}: ${reasonOf(error)}`);
        return false;
      } finally {
        step();
      }
    };
    const videos = files.filter((f) => f.record);
    for (const f of videos) if (fresh || isOne(f.path, placeOf(f))) tryMove(f);
    // One that cannot follow its video stays on record, so that Clean up leaves it and Undo finds it.
    const behind = files.filter((f) => {
      if (f.record || !isAt(f.path)) return false;
      const video = videoOf(
        f.path,
        videos.map((v) => v.path),
      );
      return inTrash(videos.find((v) => v.path === video)!) && !tryMove(f);
    });
    const moved = files.filter(inTrash);
    if (!isThere(entry)) return null;
    flush(folderOf(entry));
    for (const dir of new Set(moved.map((f) => dirname(f.path)))) flush(dir);
    durably(() => {
      if (!moved.length) {
        if (entry.title_id !== null)
          restoreMonitoring(
            entry,
            matchAll(episodesOf(entry.title_id), monitoredOf(entry).episodes)
              .now,
          );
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

  /** Where a file goes back to: its place in the Title's folder, which may have been renamed or moved meanwhile. */
  function targetOf(e: Entry, t: TitleRecord | null, path: string): string {
    const old = e.folder && join(e.root_folder, e.folder);
    return old && t?.folder && isInside(path, old)
      ? join(t.root_folder, t.folder, relative(old, path))
      : path;
  }

  /**
   * Puts an entry's files back, or refuses and leaves it in the trash. `missing` names those that somebody took out of
   * the trash meanwhile. `unlisted` names those whose episode is gone and its place another's: as after a refresh, they
   * are on the disk but not in the Library. Run again on an entry it died on, it carries on from there.
   */
  function putBack(id: string, why = "undone by hand"): PutBack {
    const entry = entryOf(id);
    if (!entry || entry.state === "moving")
      throw notFound("It is no longer in the trash");
    const again = entry.state === "returning";
    if (!isThere(entry))
      throw refuse(`The trash in ${entry.root_folder} cannot be reached`);
    const t = entry.title_id === null ? null : records.title(entry.title_id);
    if (t && !context.rootUsable(t.root_folder))
      throw refuse(`The Root folder ${t.root_folder} cannot be reached`);
    const placeOf = (f: TrashFile) => join(folderOf(entry), f.name);
    const targetFor = (f: TrashFile) => targetOf(entry, t, f.path);
    const missing: string[] = [];
    const unlisted: string[] = [];
    /** The files this run gave their old name. */
    const given = new Set<number>();
    /** Those that had it already. */
    const back = new Set<number>();
    try {
      if (!t)
        throw refuse(
          `${nameOf(entry)} is no longer in the Library. Its files are in ${folderOf(entry)} until they are deleted`,
        );
      const present = filesOf(id).filter((f) => {
        const [place, target] = [placeOf(f), targetFor(f)];
        if (isAt(place)) {
          if (!isSame(place, f))
            throw refuse(`${place} is not the file that was put there`);
          if (isAt(target) && !isOne(place, target))
            throw refuse(`Another file is at ${target} now`);
          return true;
        }
        // Back since the run that died, be it with a new date, or a subtitle that could not go to the trash.
        if ((again || !f.record) && isLike(target, f)) {
          back.add(f.id);
          return true;
        }
        missing.push(f.name);
        return false;
      });
      if (!isThere(entry) || !context.rootUsable(t.root_folder))
        throw refuse("The disk went away");
      if (!present.some((f) => f.record))
        throw refuse("Its files are no longer in the trash");
      const versions = records.versionsOf(t.id);
      const episodes = episodesOf(t.id);
      const keys = [
        ...monitoredOf(entry).episodes,
        ...present.flatMap((f) =>
          f.record ? (JSON.parse(f.record) as Stored).episodes : [],
        ),
      ];
      const { now: found, free } = matchAll(episodes, keys);
      const videos = present.flatMap((f) => {
        if (!f.record) return [];
        const file = JSON.parse(f.record) as Stored;
        const held = file.episodes.filter(
          (e) => found.has(e.id) || free.has(e.id),
        );
        if (file.episodes.length && !held.length) {
          unlisted.push(basename(f.path));
          return [];
        }
        const version = versions.find((v) => v.resolution === file.resolution);
        const copy = resolutionName(file.resolution);
        if (!version) throw refuse(`The Title has no ${copy} Version any more`);
        const taken = held.length
          ? held.some((e) => {
              const episode = found.get(e.id);
              return episode && records.cell(version.id, episode.id);
            })
          : records.filesOfVersion(version.id).length > 0;
        if (taken)
          throw refuse(
            `The ${copy} Version already has another file in place of ${basename(f.path)}`,
          );
        return [{ target: targetFor(f), file, held, versionId: version.id }];
      });

      if (!again) {
        flush(folderOf(entry)); // What is missing stays so
        durably(() => {
          // One that is gone is forgotten: whatever is in its old place is not Kestrel's to take back.
          db.query(
            "DELETE FROM trash_files WHERE entry_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))",
          ).run(id, JSON.stringify(present.map((f) => f.id)));
          db.query(
            "UPDATE trash_entries SET state = 'returning' WHERE id = ?",
          ).run(id);
        });
        step();
      }
      for (const f of present) {
        const [place, target] = [placeOf(f), targetFor(f)];
        if (back.has(f.id)) continue;
        const had = isAt(target);
        try {
          const made = mkdirSync(dirname(target), { recursive: true });
          for (let dir = dirname(target); made && isInside(dir, dirname(made));)
            flush((dir = dirname(dir)));
          give(place, target, f);
        } catch (error) {
          throw refuse(
            codeOfError(error) === "EEXIST"
              ? `Another file is at ${target} now`
              : codeOfError(error) === "EXDEV"
                ? `The Title is in a Root folder on another disk now, ${t.root_folder}`
                : `${basename(f.path)} could not be moved back: ${reasonOf(error)}`,
          );
        }
        if (!had) given.add(f.id);
      }
      // Until here all of them are in the trash as well, but on a disk without links.
      for (const f of present) {
        release(placeOf(f), targetFor(f));
        step();
      }
      for (const f of present)
        if (
          isAt(placeOf(f)) ||
          !(back.has(f.id) ? isAt(targetFor(f)) : isSame(targetFor(f), f))
        )
          throw refuse(`${basename(f.path)} changed while it was put back`);
      if (!isThere(entry)) throw refuse("The disk went away");
      for (const dir of new Set(present.map((f) => dirname(targetFor(f)))))
        flush(dir);
      flush(folderOf(entry)); // Else a power cut could bring back names that nothing lists
      // On the disk before the folder goes, without which it could not be finished.
      durably(() => {
        // A refresh deletes a Placeholder Episode that has no file.
        const gone = videos.flatMap((v) =>
          v.held.filter((e) => free.has(e.id)),
        );
        if (gone.length) context.placeholders(t.id, gone);
        const { now } = matchAll(episodesOf(t.id), keys);
        for (const { target, file, held, versionId } of videos)
          insert(
            t.id,
            versionId,
            target,
            file,
            held.map((e) => now.get(e.id)!.id),
          );
        restoreMonitoring(entry, now, new Set(episodes.map((e) => e.id)));
        drop(id);
      });
      step();
      removeEmpty(folderOf(entry));
      if (t.folder) context.folderChanged?.(join(t.root_folder, t.folder));
      history.record({
        kind: "file_restored",
        titleId: t.id,
        trigger: context.trigger("trash"),
        message: `Put ${whatOf(entry, present)} back from the trash${missing.length ? `; no longer there: ${missing.join(", ")}` : ""}${unlisted.length ? `; on the disk but not in the Library, since TheTVDB gave the place of its episode to another: ${unlisted.join(", ")}` : ""}`,
        reason: `${why}, with the monitoring as it was before`,
        data: { paths: present.map(targetFor) },
      });
      for (const versionId of new Set(videos.map((v) => v.versionId))) {
        try {
          deps.rescore?.(t.id, versionId);
        } catch (error) {
          console.warn(`scoring what was put back failed:`, error);
        }
      }
      return { missing, unlisted };
    } catch (error) {
      if (entryOf(id)?.state === "returning") rollBack(entry, t, given);
      throw error instanceof Problem ? error : refuse(reasonOf(error));
    }
  }

  /**
   * Makes a refused Undo's files wait in the trash again. What is not among the `given` may have got its old name from
   * somebody else, and keeps it.
   */
  function rollBack(
    entry: Entry,
    t: TitleRecord | null,
    given: Set<number>,
  ): void {
    const listed = records.heldPaths();
    let whole = true;
    for (const f of filesOf(entry.id)) {
      const place = join(folderOf(entry), f.name);
      const target = targetOf(entry, t, f.path);
      try {
        const ours = given.has(f.id);
        if (!isAt(place) && isLike(target, f) && !listed.has(target))
          give(target, place, f, !ours);
        if (ours && isSame(place, f)) release(target, place);
      } catch (error) {
        if (f.record) whole = false; // A subtitle can wait where it is
        console.warn(`taking ${target} back failed:`, reasonOf(error));
      }
      step();
    }
    for (const f of filesOf(entry.id))
      if (given.has(f.id)) flush(dirname(targetOf(entry, t, f.path)));
    // The next pass tries again.
    if (!whole || !isThere(entry) || (t && !context.rootUsable(t.root_folder)))
      return;
    hold(entry.id);
  }

  /** The `files` row as it was, with the episodes it now holds and any open Report about it. */
  function insert(
    titleId: number,
    versionId: number,
    path: string,
    file: Stored,
    held: number[],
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

  async function undo(id: string, why?: string): Promise<PutBack> {
    const entry = entryOf(id);
    if (!entry || entry.state === "moving")
      throw notFound("It is no longer in the trash");
    if (entry.title_id !== null && context.importing(entry.title_id))
      throw refuse("An Import into the Title is running");
    return lockedEntry(entry, () =>
      // Waiting for the Title finishes an Undo that a run died on.
      entry.state === "returning" && !entryOf(id)
        ? { missing: [], unlisted: [] }
        : putBack(id, why),
    );
  }

  /**
   * Deletes an entry's files for good and says what that freed, and why some are left. One whose folder is not there is
   * never forgotten, not even by hand: another disk may be mounted in its place.
   */
  function purge(
    entry: Entry,
    reason: string,
  ): { bytes: number; left: string[] } {
    const away = `the trash in ${entry.root_folder} cannot be reached`;
    if (entry.state !== "held")
      return { bytes: 0, left: ["an Undo of it is not finished"] };
    if (!isThere(entry)) return { bytes: 0, left: [away] };
    const deleted: TrashFile[] = [];
    const gone: number[] = [];
    const left: string[] = [];
    let bytes = 0;
    for (const f of filesOf(entry.id)) {
      const path = join(folderOf(entry), basename(f.name));
      try {
        if (!isThere(entry)) throw new Error(away); // Asked each time: it may go, or become a link
        if (isAt(path)) {
          if (!isSame(path, f))
            throw new Error("it is not the file that was put there");
          const frees = freed([path], (p) => lstatSync(p));
          unlinkSync(path); // Never what a link points to, and never a folder
          bytes += frees;
          deleted.push(f);
        }
        if (!isThere(entry)) throw new Error(away);
        gone.push(f.id);
      } catch (error) {
        left.push(`${f.name}: ${reasonOf(error)}`);
      }
      step();
    }
    if (!left.length && !isThere(entry)) left.push(away);
    // Nothing is forgotten before the disk has it, or a power cut could bring back names that nothing lists.
    flush(folderOf(entry));
    durably(() => {
      for (const id of gone)
        db.query("DELETE FROM trash_files WHERE id = ?").run(id);
      if (!left.length) drop(entry.id);
    });
    step();
    if (!left.length) removeEmpty(folderOf(entry));
    if (deleted.some((f) => f.record))
      history.record({
        kind: "delete",
        titleId: entry.title_id ?? undefined,
        trigger: context.trigger("trash"),
        message: `Deleted ${whatOf(entry, deleted)} for good`,
        reason,
        data: { paths: deleted.map((f) => f.path) },
      });
    return { bytes, left };
  }

  /** Deletes these entries for good, now. */
  function deleteNow(ids: string[]) {
    let deleted = 0;
    let bytes = 0;
    const failed: { title: string; reason: string }[] = [];
    for (const id of ids) {
      const entry = entryOf(id);
      if (!entry || entry.state === "moving") continue; // Put back or deleted meanwhile
      const done = purge(entry, "deleted from the trash by hand");
      bytes += done.bytes;
      if (done.left.length)
        failed.push({ title: nameOf(entry), reason: done.left.join(", ") });
      else deleted++;
    }
    return { deleted, bytes, failed };
  }

  /**
   * Finishes what a run that died left of a Title's entries, or of those without a Title. It throws while the disk is
   * away. An Undo that can go neither on nor back on a disk that is there does not hold up the Title: its files are
   * looked for in the Title's folder wherever that is, and never put in another's place.
   */
  function finish(titleId: number | null): void {
    const unfinished = () =>
      db
        .query<Entry, [number | null]>(
          "SELECT * FROM trash_entries WHERE state <> 'held' AND title_id IS ?",
        )
        .all(titleId);
    for (const entry of unfinished()) {
      try {
        if (entry.state === "moving") settle(entry);
        else putBack(entry.id);
      } catch (error) {
        console.warn(`the trash: ${nameOf(entry)}:`, reasonOf(error));
      }
    }
    const entry = unfinished().find((e) => e.state === "moving" || !isThere(e));
    if (entry)
      throw new Problem(
        409,
        "trash_unfinished",
        `Files of ${nameOf(entry)} are half way to or from the trash in ${entry.root_folder}, which cannot be reached now`,
      );
  }
  context.finishTrash = finish;

  /** Finishes what a run that died left, then deletes for good what has waited its week. */
  async function run(): Promise<void> {
    for (const { title_id } of db
      .query<Pick<Entry, "title_id">, []>(
        "SELECT DISTINCT title_id FROM trash_entries WHERE state <> 'held'",
      )
      .all()) {
      try {
        if (title_id === null) finish(null);
        else await context.locked(title_id, () => {});
      } catch (error) {
        console.warn("the trash:", reasonOf(error));
      }
    }
    for (const entry of db
      .query<Entry, [number]>(
        "SELECT * FROM trash_entries WHERE state = 'held' AND expires_at <= ?",
      )
      .all(now())) {
      const { left } = purge(
        entry,
        `its ${trashDays} days in the trash were over`,
      );
      if (left.length)
        console.warn(`emptying the trash: ${nameOf(entry)}:`, left.join(", "));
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
            copy: e.copy,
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
