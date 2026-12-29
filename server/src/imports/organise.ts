// What changes files the Library already holds: renaming, moving to another Root folder, and deleting.
import { renameSync, rmdirSync, rmSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { conflict, invalidFields, notFound, Problem } from "../api/problem.ts";
import type { TitleRecord } from "../library/records.ts";
import type { Info } from "../probe/probe.ts";
import { resolveLanguages } from "../probe/probe.ts";
import { ORIGINAL } from "../release/index.ts";
import type { ParsedRelease } from "../release/types.ts";
import type { Context } from "./context.ts";
import {
  codeOfError,
  exists,
  extension,
  isInside,
  removeSidecars,
  removeWithSidecars,
  sidecarsOf,
  stemOf,
} from "./files.ts";
import { originalCode } from "./fit.ts";
import { codeOf } from "./languages.ts";
import {
  episodeFileName,
  movieFileName,
  movieFolder,
  type NamedTitle,
  NamingError,
  seriesFolder,
} from "./naming.ts";
import type { FileRecord } from "./records.ts";

export interface Scope {
  season?: number;
  episodeIds?: number[];
}

export interface DeletedFile {
  path: string;
  size: number;
  releaseName: string;
  episodeIds: number[];
  blocklisted: boolean;
}

export interface Deleted {
  files: DeletedFile[];
  /** What could not be deleted from disk: it stays the Version's. */
  notDeleted: { path: string; episodeIds: number[]; reason: string }[];
}

/** A video and the subtitles named after it take the new name. */
function renameWithSidecars(from: string, to: string): void {
  const subs = sidecarsOf(from);
  renameSync(from, to);
  for (const sub of subs) {
    const target = stemOf(to) + sub.slice(stemOf(from).length);
    if (!exists(target)) renameSync(sub, target);
  }
}

export function createOrganiser(
  context: Context,
  blockGrab: (grabId: number, reason: string) => unknown,
) {
  const { records, history } = context;
  const rename = context.rename ?? renameSync;
  const remove =
    context.remove ?? ((path: string) => rmSync(path, { force: true }));

  function title(id: number): TitleRecord {
    const found = records.title(id);
    if (!found) throw notFound("no such Title");
    return found;
  }

  /** The name a file should have under the Title's current names; null when it cannot be told. */
  function wantedName(
    t: TitleRecord,
    named: NamedTitle,
    file: FileRecord,
    episodes: { season: number; number: number }[],
    current: string,
  ): string | null {
    if (!file.parsed_release || !file.probe) return null;
    const parsed = JSON.parse(file.parsed_release) as ParsedRelease;
    const probe = JSON.parse(file.probe) as Info;
    const original = originalCode(t);
    const said = parsed.languages.flatMap(
      (l) => (l.id === ORIGINAL.id ? original : codeOf(l)) || [],
    );
    const facts = {
      release: parsed,
      probe,
      languages: resolveLanguages(said, probe.audio).languages,
      primary: context.primaryCode(),
    };
    try {
      if (t.kind === "movie")
        return movieFileName(named, facts, extension(current));
      if (!episodes.length) return null;
      const numbers = episodes.map((e) => e.number);
      return episodeFileName(
        named,
        {
          season: episodes[0]!.season,
          first: Math.min(...numbers),
          last: Math.max(...numbers),
        },
        facts,
        extension(current),
      );
    } catch (error) {
      if (error instanceof NamingError) return null;
      throw error;
    }
  }

  /**
   * Brings the Title's folder and files in line with its current English title and year. It is idempotent and finishes
   * what a run that died half way left. A Title with no folder yet has nothing to rename.
   */
  function renameTitle(titleId: number) {
    return context.locked(titleId, () => {
      const t = title(titleId);
      if (!t.folder) return;
      const named: NamedTitle = {
        name: t.title || t.original_title,
        year: t.year,
        tmdbId: t.tmdb_id,
        tvdbId: t.tvdb_id,
        originalLanguage: originalCode(t),
      };
      const folder = (t.kind === "movie" ? movieFolder : seriesFolder)(named);
      const from = join(t.root_folder, t.folder);
      const to = join(t.root_folder, folder);
      let changed = false;
      if (from !== to && exists(from)) {
        if (exists(to)) throw conflict(`A folder is already at ${to}`);
        renameSync(from, to);
        changed = true;
      }
      const episodes = records.episodesByFile(titleId);
      const moves: { id: number; path: string }[] = [];
      let files = 0;
      for (const file of records.filesOfTitle(titleId)) {
        const current = isInside(file.path, from)
          ? join(to, file.path.slice(from.length + 1))
          : file.path;
        const name = wantedName(
          t,
          named,
          file,
          episodes.get(file.id) ?? [],
          current,
        );
        let want = name ? join(dirname(current), name) : current;
        if (want !== current) {
          if (!exists(current) && exists(want)) {
            // An earlier run moved it; only the record is left.
          } else if (exists(want) || !exists(current)) {
            want = current; // something else sits there, or the file is gone
          } else {
            renameWithSidecars(current, want);
            files++;
          }
        }
        if (want !== file.path) moves.push({ id: file.id, path: want });
      }
      records.applyRename(titleId, folder, moves);
      if (!changed && !files) return;
      context.folderChanged?.(to);
      if (from !== to) context.folderChanged?.(from);
      history.record({
        kind: "rename",
        titleId,
        message: `Renamed "${t.folder}" to "${folder}" (${files} files)`,
        reason: "the Title's English title or year changed",
        trigger: context.trigger("refresh"),
        data: { from: t.folder, to: folder, files },
      });
    });
  }

  /**
   * Puts a Title in another Root folder of its kind: its folder moves there in one directory rename, then the rows
   * follow. The caller checks that `root` is one of the kind's Root folders.
   */
  async function move(titleId: number, root: string): Promise<void> {
    if (context.importing(titleId))
      throw new Problem(
        409,
        "import_running",
        "An Import into this Title is running; try again when it is done",
      );
    await context.locked(titleId, () => {
      const t = title(titleId);
      if (resolve(root) === resolve(t.root_folder)) return;
      const from = t.folder ? join(t.root_folder, t.folder) : "";
      const to = t.folder ? join(root, t.folder) : "";
      const onDisk = !!from && exists(from);
      const moves: { id: number; path: string }[] = [];
      if (onDisk) {
        if (exists(to))
          throw new Problem(
            409,
            "folder_taken",
            "A folder named like this Title's is already in that Root folder",
          );
        for (const file of records.filesOfTitle(titleId))
          if (isInside(file.path, from))
            moves.push({
              id: file.id,
              path: to + file.path.slice(from.length),
            });
        try {
          rename(from, to);
        } catch (error) {
          if (codeOfError(error) !== "EXDEV") throw error;
          throw invalidFields([
            {
              field: "root_folder",
              code: "other_filesystem",
              message:
                "That Root folder is on another filesystem. Kestrel moves a Title only between Root folders on the same mount",
            },
          ]);
        }
      }
      try {
        records.applyMove(titleId, root, moves);
      } catch (error) {
        if (onDisk) rename(to, from);
        throw error;
      }
      if (onDisk) {
        context.folderChanged?.(to);
        context.folderChanged?.(from);
      }
      history.record({
        kind: "move",
        titleId,
        message: `Moved from ${t.root_folder} to ${root}`,
        reason: "moved to another Root folder",
        trigger: context.trigger("move"),
        data: { from: t.root_folder, to: root },
      });
    });
  }

  /** The episodes a scope names, checked against the Series. */
  function inScope(t: TitleRecord, scope: Scope): Set<number> {
    const bad = (field: string, code: string, message: string) =>
      invalidFields([{ field, code, message }]);
    if (t.kind === "movie") {
      if (scope.season !== undefined)
        throw bad("season", "not_a_series", "A Movie has no seasons");
      if (scope.episodeIds?.length)
        throw bad("episode_ids", "not_a_series", "A Movie has no episodes");
      return new Set();
    }
    const episodes = records.episodesOf(t.id);
    const { season, episodeIds = [] } = scope;
    if (season !== undefined && !episodes.some((e) => e.season === season))
      throw bad("season", "unknown", `The Series has no season ${season}`);
    for (const id of episodeIds) {
      const found = episodes.find((e) => e.id === id);
      if (!found || (season !== undefined && found.season !== season))
        throw bad(
          "episode_ids",
          "unknown",
          `Episode ${id} is not one of the Series' episodes in scope`,
        );
    }
    return new Set(
      episodes
        .filter(
          (e) =>
            (season === undefined || e.season === season) &&
            (!episodeIds.length || episodeIds.includes(e.id)),
        )
        .map((e) => e.id),
    );
  }

  const reasonOf = (error: unknown) =>
    codeOfError(error) ??
    (error instanceof Error ? error.message : String(error));

  /**
   * Deletes a Version's files from disk, with their subtitles, and keeps the Version and its monitoring. With
   * `blocklist` each file's Release is blocklisted. A file holding several episodes is deleted whole.
   */
  function deleteFiles(
    titleId: number,
    versionId: number,
    scope: Scope,
    blocklist: boolean,
    reason = "deleted by hand",
  ): Promise<Deleted> {
    return context.locked(titleId, async () => {
      const t = title(titleId);
      const wanted = inScope(t, scope);
      const episodes = records.episodesByFile(titleId);
      const out: Deleted = { files: [], notDeleted: [] };
      const removed: FileRecord[] = [];
      for (const file of records.filesOfVersion(versionId)) {
        const ids = (episodes.get(file.id) ?? []).map((e) => e.id);
        if (t.kind === "series" && !ids.some((id) => wanted.has(id))) continue;
        try {
          remove(file.path);
        } catch (error) {
          if (codeOfError(error) !== "ENOENT") {
            out.notDeleted.push({
              path: file.path,
              episodeIds: ids,
              reason: reasonOf(error),
            });
            continue;
          }
        }
        removeSidecars(file.path);
        removed.push(file);
        out.files.push({
          path: file.path,
          size: file.size,
          releaseName: file.release_name,
          episodeIds: ids,
          blocklisted: false,
        });
      }
      // Once per Grab: a season pack's files share one. A file without a Grab (an adopted one) cannot be blocklisted.
      if (blocklist) {
        const blocked = new Map<number, boolean>();
        for (const [i, file] of removed.entries()) {
          if (file.grab_id === null) continue;
          if (!blocked.has(file.grab_id)) {
            try {
              await blockGrab(file.grab_id, "file deleted and blocklisted");
              blocked.set(file.grab_id, true);
            } catch (error) {
              console.warn(`blocklisting Grab ${file.grab_id} failed:`, error);
              blocked.set(file.grab_id, false);
            }
          }
          out.files[i]!.blocklisted = blocked.get(file.grab_id)!;
        }
      }
      if (removed.length) {
        records.removeFiles(removed.map((f) => f.id));
        if (t.folder) context.folderChanged?.(join(t.root_folder, t.folder));
      }
      recordDeleted(t, versionId, out, blocklist, episodes, reason);
      return out;
    });
  }

  function recordDeleted(
    t: TitleRecord,
    versionId: number,
    out: Deleted,
    blocklist: boolean,
    episodes: ReturnType<typeof records.episodesByFile>,
    reason: string,
  ): void {
    if (!out.files.length && !out.notDeleted.length) return;
    const codes = new Map(
      [...episodes.values()]
        .flat()
        .map((e) => [
          e.id,
          `S${String(e.season).padStart(2, "0")}E${String(e.number).padStart(2, "0")}`,
        ]),
    );
    const held = out.files
      .flatMap((f) => f.episodeIds.map((id) => codes.get(id)!))
      .sort();
    const releases = (blocked: boolean) => [
      ...new Set(
        out.files
          .filter((f) => f.blocklisted === blocked)
          .map((f) => f.releaseName),
      ),
    ];
    const parts: string[] = [];
    if (out.files.length === 1)
      parts.push(
        `Deleted ${basename(out.files[0]!.path)}${held.length ? ` (${held.join(", ")})` : ""}`,
      );
    else if (out.files.length) {
      const which =
        held.length > 6
          ? ` of ${held.length} episodes, ${held[0]} to ${held.at(-1)}`
          : held.length
            ? ` of ${held.join(", ")}`
            : "";
      parts.push(`Deleted ${out.files.length} files${which}`);
    }
    if (releases(true).length)
      parts.push(`blocklisted ${releases(true).join(", ")}`);
    if (blocklist && releases(false).length)
      parts.push(`not blocklisted ${releases(false).join(", ")}`);
    for (const f of out.notDeleted)
      parts.push(`could not delete ${basename(f.path)} (${f.reason})`);
    const message = parts.join("; ");
    history.record({
      kind: "delete",
      titleId: t.id,
      versionId,
      message: message[0]!.toUpperCase() + message.slice(1),
      reason,
      trigger: context.trigger("delete"),
      data: {
        paths: out.files.map((f) => f.path),
        episode_ids: out.files.flatMap((f) => f.episodeIds),
        blocklisted: releases(true),
      },
    });
  }

  /**
   * Removes a Version or a whole Title through `drop` and then takes its files off disk too, with the Title folder if
   * nothing else is in it. No Import into the Title runs meanwhile.
   */
  function removeWithFiles(
    titleId: number,
    resolution: string | null,
    drop: () => void,
  ): Promise<void> {
    return context.locked(titleId, () => {
      const t = title(titleId);
      const versions = records
        .versionsOf(titleId)
        .filter((v) => !resolution || v.resolution === resolution);
      const files = versions.flatMap((v) => records.filesOfVersion(v.id));
      drop();
      for (const file of files) removeWithSidecars(file.path);
      if (!t.folder) return;
      const folder = join(t.root_folder, t.folder);
      for (const dir of new Set(files.map((f) => dirname(f.path)))) {
        // Season folders, then the Title folder, each only if empty.
        if (dir.startsWith(folder + sep)) removeEmpty(dir);
      }
      if (!resolution) removeEmpty(folder);
      if (files.length || !resolution) context.folderChanged?.(folder);
    });
  }

  function removeEmpty(dir: string): void {
    try {
      rmdirSync(dir);
    } catch {
      // Something else is in it.
    }
  }

  return { rename: renameTitle, move, deleteFiles, removeWithFiles };
}
