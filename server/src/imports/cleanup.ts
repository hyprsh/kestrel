// Clean up: deletes Unmanaged files inside tracked Titles' folders, by category. It is manual and permanent: a preview
// lists, and a run deletes what it listed, as far as it is still that.
import { lstatSync, readdirSync, rmdirSync, rmSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, join, relative, sep } from "node:path";
import { notFound } from "../api/problem.ts";
import type { Context } from "./context.ts";
import {
  extension,
  extraDirs,
  isExtra,
  isInside,
  sampleRx,
  stemOf,
  subtitleExts,
  subtitleOf,
  trashFolder,
  videoExts,
  type RecordedPaths,
} from "./files.ts";
import { codeOfIso } from "./languages.ts";

export const categories = [
  "junk",
  "samples",
  "orphaned_subtitles",
  "empty_folders",
  "other_language_subtitles",
  "artwork",
  "extras",
  "unmanaged_videos",
] as const;
export type Category = (typeof categories)[number];

/** The categories safe enough to be ticked by default. */
const ticked = new Set<Category>([
  "junk",
  "samples",
  "orphaned_subtitles",
  "empty_folders",
]);

const junkExts = new Set([".nfo", ".sfv", ".txt", ".url", ".exe"]);
const junkNames = new Set(["thumbs.db", ".ds_store"]);
const imageExts = new Set([".jpg", ".jpeg", ".png", ".webp", ".tbn"]);
const artworkRx =
  /(^|[-_. ])(poster|fanart|folder|banner|logo|clearart|clearlogo|landscape|thumb|backdrop|background|cover|disc|keyart)$|^season[-0-9a-z ]*$/i;
const previewTtlMs = 3_600_000;
const maxPreviews = 8;

export interface CleanupFile {
  path: string;
  size: number;
  /** When it was last changed: with the size, it tells the file from another put in its place. */
  mtime: number;
  titleId: number;
}

export interface CleanupCategory {
  key: Category;
  defaultTicked: boolean;
  size: number;
  files: CleanupFile[];
}

/** The Unmanaged files and empty folders under a Title folder, each with its category. */
function scan(
  root: string,
  held: RecordedPaths,
  wanted: string[],
): [Category, string][] {
  const files: string[] = [];
  /** Never listed nor followed, but a video has its subtitles and a folder is not empty. */
  const symlinks: string[] = [];
  const dirs: string[] = [];
  const unread: string[] = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      console.warn(
        `Clean up cannot read ${dir}:`,
        error instanceof Error ? error.message : error,
      );
      unread.push(dir);
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.name === trashFolder) continue; // Of a Root folder in here
      if (entry.isDirectory()) {
        dirs.push(path);
        walk(path);
      } else if (entry.isSymbolicLink()) symlinks.push(path);
      else if (
        entry.isFile() &&
        !entry.name.startsWith(".kestrel-") &&
        !/\.(partial|tmp)$/.test(entry.name)
      )
        files.push(path);
    }
  };
  walk(root);
  const videos = [...files, ...symlinks].filter((f) =>
    videoExts.has(extension(f)),
  );
  const out: [Category, string][] = [];
  for (const path of files) {
    if (held.has(path)) continue;
    const name = basename(path).toLowerCase();
    const ext = extension(path);
    const stem = stemOf(basename(path));
    const above = relative(root, dirname(path)).split(sep).filter(Boolean);
    if (junkExts.has(ext) || junkNames.has(name)) out.push(["junk", path]);
    else if (videoExts.has(ext)) {
      if (above.some((d) => sampleRx.test(d)) || sampleRx.test(stem))
        out.push(["samples", path]);
      else if (
        above.some((d) => extraDirs.has(d.toLowerCase())) ||
        isExtra(stem)
      )
        out.push(["extras", path]);
      else out.push(["unmanaged_videos", path]);
    } else if (subtitleExts.has(ext)) {
      const of = videos.filter(
        (v) => dirname(v) === dirname(path) && path.startsWith(`${stemOf(v)}.`),
      );
      if (!of.length) out.push(["orphaned_subtitles", path]);
      else if (of.some((v) => held.has(v))) {
        const { lang } = subtitleOf(path);
        if (lang && !wanted.includes(lang))
          out.push(["other_language_subtitles", path]);
      }
    } else if (imageExts.has(ext) && artworkRx.test(stem))
      out.push(["artwork", path]);
  }
  // Empty folders: no file anywhere below.
  // One that could not be read may hold something.
  for (const dir of dirs)
    if (
      ![...files, ...symlinks].some((f) => isInside(f, dir)) &&
      !unread.some((u) => u === dir || isInside(u, dir))
    )
      out.push(["empty_folders", dir]);
  return out;
}

/** Removes each folder and, while they are empty, its parents, never reaching a Title folder itself. */
function removeEmptyDirs(dirs: string[], folders: string[]): void {
  for (let dir of [...dirs].sort((a, b) => b.length - a.length)) {
    while (folders.some((folder) => isInside(dir, folder))) {
      try {
        rmdirSync(dir);
      } catch {
        break;
      }
      dir = dirname(dir);
    }
  }
}

export function createCleanup(context: Context) {
  const { records, history } = context;
  const previews = new Map<
    string,
    { at: number; categories: CleanupCategory[]; folders: Map<number, string> }
  >();

  /** What is not Clean up's: files a Version holds, and what the trash of Free up space still counts on. */
  function inUse(): RecordedPaths {
    const [held, trash] = [records.heldPaths(), records.trashPaths()];
    return { has: (path) => held.has(path) || trash.has(path) };
  }

  /** A Title's folder and what is Unmanaged in it now, or null when there is no such folder. */
  function look(
    t: ReturnType<typeof records.tracked>[number],
    held: RecordedPaths,
  ) {
    const folder = join(t.root, t.folder);
    try {
      if (!statSync(folder).isDirectory()) return null;
    } catch {
      return null;
    }
    const wanted = [context.primaryCode(), codeOfIso(t.originalLanguage)];
    return { folder, found: scan(folder, held, wanted) };
  }

  /** The Unmanaged files of the named Titles, or of every tracked Title. Files a Version holds are never listed. */
  function preview(titleIds: number[] = []) {
    const tracked = records.tracked();
    for (const id of titleIds)
      if (!tracked.some((t) => t.id === id))
        throw notFound("no such Title folder");
    const held = inUse();
    const groups = categories.map((key): CleanupCategory => ({
      key,
      defaultTicked: ticked.has(key),
      size: 0,
      files: [],
    }));
    const folders = new Map<number, string>();
    for (const t of tracked) {
      if (titleIds.length && !titleIds.includes(t.id)) continue;
      const looked = look(t, held);
      if (!looked) continue;
      folders.set(t.id, looked.folder);
      for (const [category, path] of looked.found) {
        let size = 0;
        let mtime = 0;
        try {
          if (category !== "empty_folders")
            ({ size, mtimeMs: mtime } = lstatSync(path));
        } catch {
          continue; // gone since the walk
        }
        const group = groups.find((g) => g.key === category)!;
        group.files.push({ path, size, mtime, titleId: t.id });
        group.size += size;
      }
    }
    for (const group of groups)
      group.files.sort((a, b) => (a.path < b.path ? -1 : 1));
    const now = context.now();
    for (const [id, p] of previews)
      if (now - p.at > previewTtlMs) previews.delete(id);
    while (previews.size >= maxPreviews)
      previews.delete(previews.keys().next().value!);
    const id = randomBytes(12).toString("hex");
    previews.set(id, { at: now, categories: groups, folders });
    return { id, categories: groups };
  }

  /**
   * Deletes what the preview listed in the named categories, but no excluded path. A file that changed since, or that a
   * new preview would not list there, is left and counted as failed: a Version may hold it, or it is a video's subtitle.
   */
  function run(previewId: string, chosen: Category[], exclude: string[] = []) {
    const found = previews.get(previewId);
    if (!found || context.now() - found.at > previewTtlMs)
      throw notFound("That Clean up preview is gone; preview again");
    previews.delete(previewId);
    const held = inUse();
    const skip = new Set(exclude);
    const keyOf = (category: Category, titleId: number, path: string) =>
      `${category}:${titleId}:${path}`;
    const still = new Set<string>();
    for (const t of records.tracked())
      if (found.folders.has(t.id))
        for (const [category, path] of look(t, held)?.found ?? [])
          still.add(keyOf(category, t.id, path));
    const result = { deleted: 0, bytes: 0, failed: 0 };
    const perTitle = new Map<number, { deleted: number; bytes: number }>();
    const dirs: string[] = [];
    for (const group of found.categories) {
      if (!chosen.includes(group.key)) continue;
      for (const file of group.files) {
        if (skip.has(file.path)) continue;
        if (group.key === "empty_folders") {
          dirs.push(file.path);
          continue;
        }
        try {
          const stat = lstatSync(file.path);
          if (
            !stat.isFile() ||
            stat.size !== file.size ||
            stat.mtimeMs !== file.mtime ||
            !still.has(keyOf(group.key, file.titleId, file.path))
          ) {
            result.failed++;
            continue;
          }
          rmSync(file.path);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT")
            result.failed++;
          continue;
        }
        result.deleted++;
        result.bytes += file.size;
        const title = perTitle.get(file.titleId) ?? { deleted: 0, bytes: 0 };
        perTitle.set(file.titleId, {
          deleted: title.deleted + 1,
          bytes: title.bytes + file.size,
        });
        if (chosen.includes("empty_folders")) dirs.push(dirname(file.path));
      }
    }
    removeEmptyDirs(dirs, [...found.folders.values()]);
    for (const [titleId, { deleted, bytes }] of perTitle) {
      history.record({
        kind: "cleanup",
        titleId,
        message: `Cleaned up ${deleted} Unmanaged file(s), ${bytes} bytes`,
        reason:
          "clean up: the Title folder held Unmanaged files and the plan was confirmed",
        trigger: context.trigger("cleanup"),
      });
      context.folderChanged?.(found.folders.get(titleId)!);
    }
    return result;
  }

  return { preview, run };
}
