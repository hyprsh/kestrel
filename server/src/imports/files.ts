// What an Import takes from a finished download and how files reach the library and leave it.
import {
  constants,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { chmod, copyFile, link, stat, unlink } from "node:fs/promises";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { languageToken } from "./languages.ts";
import { subtitleFileName } from "./naming.ts";

export const videoExts = new Set([
  ".mkv",
  ".mp4",
  ".m4v",
  ".avi",
  ".mov",
  ".wmv",
  ".ts",
  ".m2ts",
  ".mpg",
  ".mpeg",
  ".webm",
]);
/** The hidden folder of a Root folder that holds what Free up space deleted. */
export const trashFolder = ".kestrel-trash";
/** The subtitle formats Import keeps; image subtitles (.sub/.idx, .sup) are not. */
export const textSubExts = new Set([".srt", ".ass", ".ssa", ".vtt", ".smi"]);

/** Image subtitles count too: Import does not keep them, but Adoption does. */
export const subtitleExts = new Set([...textSubExts, ".sub", ".idx", ".sup"]);

export const sampleRx = /(^|[^a-z0-9])samples?([^a-z0-9]|$)/i;
const extraRx =
  /[-._ ](trailer|featurette|interview|behindthescenes|deleted)([-._ ]|$)/i;
const extraSuffixRx =
  /[^ .]-(trailer|featurette|interview|behindthescenes|deleted)$/i;
/** `S01E02`, `1x02` or a date. */
const episodeRx =
  /s\d+[ ._-]?e\d+|(^|[ ._[(-])\d{1,2}x\d{2}(?!\d)|(19|20)\d\d[ ._-]\d\d[ ._-]\d\d(?!\d)/i;
/** Whether a video's name marks it a bonus clip. A title may hold the same words: an episode's, so there only the
 * suffix counts, or a Movie's, which stands before its year. */
export const isExtra = (stem: string) =>
  episodeRx.test(stem)
    ? extraSuffixRx.test(stem)
    : extraRx.test(stem.replace(/^.*?[ ._(](19|20)\d\d(?![\dxp])/i, ""));

const partRx = /[-._ [(](cd|dis[ck]|part|pt)[-._ ]?(\d+)([-._ \])]|$)/i;
const archiveRx = /(\.(rar|7z|zip|r\d{2,})|-missing\.txt)$/i;
export const extraDirs = new Set([
  "extras",
  "extra",
  "featurettes",
  "featurette",
  "behind the scenes",
  "deleted scenes",
  "interviews",
  "trailers",
  "scenes",
  "shorts",
  "other",
  "bonus",
]);

export const extension = (path: string) => extname(path).toLowerCase();
export const stemOf = (path: string) =>
  path.slice(0, path.length - extname(path).length);

/** Whether anything is at the path, a dangling link included. */
export function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

export interface Subtitle {
  path: string;
  /** Canonical code; "" when the name says none. */
  lang: string;
  forced: boolean;
  sdh: boolean;
}

export interface Selection {
  /** The episode-sized videos, largest first; a Series download may hold one per episode. */
  videos: string[];
  multiPart: boolean;
  /** The client's unpack failed: archive parts or SABnzbd "-missing.txt" markers are left. */
  archives: boolean;
  subs: Subtitle[];
}

/** A subtitle's language and flags, read off its file name. */
export function subtitleOf(path: string): Subtitle {
  const sub: Subtitle = { path, lang: "", forced: false, sdh: false };
  for (const token of stemOf(basename(path))
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)) {
    if (token === "forced") sub.forced = true;
    if (token === "sdh" || token === "hi" || token === "cc") sub.sdh = true;
    sub.lang ||= languageToken(token);
  }
  return sub;
}

/** Whether the videos are the discs or parts of one Movie (CD1, CD2). */
export const multiPart = (videos: string[]) =>
  new Set(videos.flatMap((v) => partRx.exec(basename(v))?.[2] ?? [])).size >= 2;

/** Walks a finished download, never picking samples, extras or junk. Throws ENOENT when it is not there. */
export function selectFiles(source: string): Selection {
  const selection: Selection = {
    videos: [],
    multiPart: false,
    archives: false,
    subs: [],
  };
  if (!statSync(source).isDirectory()) {
    if (videoExts.has(extension(source))) selection.videos.push(source);
    return selection;
  }
  const videos: { path: string; size: number }[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort(
      (a, b) => (a.name < b.name ? -1 : 1),
    )) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (
          !sampleRx.test(entry.name) &&
          !extraDirs.has(entry.name.toLowerCase())
        )
          walk(path);
        continue;
      }
      const ext = extension(path);
      const stem = stemOf(entry.name);
      if (archiveRx.test(entry.name)) selection.archives = true;
      else if (videoExts.has(ext)) {
        if (!sampleRx.test(stem) && !isExtra(stem))
          videos.push({ path, size: statSync(path).size });
      } else if (textSubExts.has(ext)) selection.subs.push(subtitleOf(path));
    }
  };
  walk(source);
  videos.sort((a, b) => b.size - a.size || (a.path < b.path ? -1 : 1));
  selection.videos = videos.map((v) => v.path);
  selection.multiPart = multiPart(selection.videos);
  return selection;
}

export type Link = (from: string, to: string) => Promise<void>;

export const codeOfError = (error: unknown) =>
  (error as NodeJS.ErrnoException | null)?.code;

export async function copyVerified(from: string, to: string): Promise<void> {
  try {
    await copyFile(from, to, constants.COPYFILE_EXCL);
    // The copy carries the source's mode, which a media server may not be able to read.
    await chmod(to, 0o666 & ~process.umask());
    if ((await stat(from)).size !== (await stat(to)).size)
      throw new Error("copy is shorter than the source");
  } catch (error) {
    if (codeOfError(error) !== "EEXIST") await unlink(to).catch(() => {});
    throw error;
  }
}

/** Puts `from` at `to` without disturbing it: a hardlink, or across filesystems a verified copy (`cross`). */
export async function place(
  from: string,
  to: string,
  hardlink: Link = link,
): Promise<{ cross: boolean }> {
  try {
    await hardlink(from, to);
    return { cross: false };
  } catch (error) {
    if (codeOfError(error) !== "EXDEV") throw error;
  }
  await copyVerified(from, to);
  return { cross: true };
}

/** The video a subtitle is named after: `film.extended.en.srt` is of `film.extended.mkv`, not of `film.mkv`. */
export const videoOf = (sub: string, videos: string[]): string | undefined =>
  videos
    .filter((video) => sub.startsWith(`${stemOf(video)}.`))
    .sort((a, b) => stemOf(b).length - stemOf(a).length)[0];

/** The subtitles that are a video's, of these formats. */
export function sidecarsOf(video: string, exts = textSubExts): string[] {
  const dir = dirname(video);
  if (!existsSync(dir)) return [];
  const paths = readdirSync(dir).map((name) => join(dir, name));
  // It comes first: of `film.mkv` and `film.mp4` each has the subtitles.
  const videos = [video, ...paths.filter((p) => videoExts.has(extension(p)))];
  return paths.filter(
    (path) => exts.has(extension(path)) && videoOf(path, videos) === video,
  );
}

/** A subtitle that cannot go is left: it must not stop the delete its video is part of. */
export function removeSidecars(video: string): void {
  const warn = (path: string, error: unknown) =>
    console.warn(
      `deleting ${path} failed:`,
      error instanceof Error ? error.message : error,
    );
  try {
    for (const sub of sidecarsOf(video)) {
      try {
        rmSync(sub, { force: true });
      } catch (error) {
        warn(sub, error);
      }
    }
  } catch (error) {
    warn(`the subtitles of ${video}`, error);
  }
}

export function removeWithSidecars(video: string): void {
  try {
    rmSync(video, { force: true });
  } catch (error) {
    console.warn(
      `deleting ${video} failed:`,
      error instanceof Error ? error.message : error,
    );
  }
  removeSidecars(video);
}

/**
 * Puts the subtitles in the Primary or Original Language next to `target`, named after it. Running it again is safe: a
 * subtitle already there with the same content is not copied twice.
 */
export function copySubtitles(
  subs: Subtitle[],
  target: string,
  wanted: string[],
): void {
  const dir = dirname(target);
  const stem = stemOf(basename(target));
  for (const sub of subs) {
    if (!sub.lang || !wanted.includes(sub.lang)) continue;
    try {
      const body = readFileSync(sub.path);
      const differs = (name: string) =>
        existsSync(join(dir, name)) &&
        !readFileSync(join(dir, name)).equals(body);
      const to = join(
        dir,
        subtitleFileName(
          stem,
          sub.lang,
          sub.forced,
          sub.sdh,
          extension(sub.path),
          differs,
        ),
      );
      if (exists(to)) continue;
      writeFileSync(`${to}.tmp`, body);
      renameSync(`${to}.tmp`, to);
    } catch (error) {
      console.warn(
        `keeping the subtitle ${sub.path} failed:`,
        error instanceof Error ? error.message : error,
      );
    }
  }
}

/** Whether `path` lies under `dir`. */
export const isInside = (path: string, dir: string) => {
  const rel = relative(dir, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`);
};

/** The device and file number of what a path opens, or null when it opens nothing. */
export function fileOf(path: string): string | null {
  try {
    const { dev, ino } = statSync(path, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return null;
  }
}

/**
 * Paths recorded in the database, to ask whether a path listed on disk is one of them. A disk that ignores case can
 * list another spelling than the one recorded, so a path that differs as text is compared as the file it opens.
 */
export function recordedPaths(paths: Iterable<string>) {
  const exact = new Set(paths);
  let opened: Set<string | null> | undefined;
  return {
    has(path: string): boolean {
      if (exact.has(path)) return true;
      opened ??= new Set([...exact].map(fileOf));
      const file = fileOf(path);
      return file !== null && opened.has(file);
    },
  };
}

export type RecordedPaths = ReturnType<typeof recordedPaths>;
