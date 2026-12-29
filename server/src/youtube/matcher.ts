// What the matcher works out before it touches a folder: which video each file is, which files go with it, and the
// renames that follow. Nothing here writes except `renameAll`, which undoes itself.
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { extension, stemOf, videoExts } from "../imports/files.ts";
import type { Ref } from "./ytdlp.ts";

/** Every video under `dir`. A folder that cannot be read counts as empty. */
export function videoFiles(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...videoFiles(path));
    else if (entry.isFile() && videoExts.has(extension(entry.name)))
      out.push(path);
  }
  return out.sort();
}

/**
 * The files named after a video: `<stem>.…` and `<stem>-thumb.…`. Another video is never one of them, and a file two
 * videos could claim goes to the one with the longer name.
 */
export function sidecars(video: string): string[] {
  const dir = dirname(video);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const isVideo = (n: string) => videoExts.has(extension(n));
  const stems = names.filter(isVideo).map((n) => stemOf(n));
  const stem = stemOf(basename(video));
  const belongs = (n: string, s: string) =>
    n.startsWith(`${s}.`) || n.startsWith(`${s}-thumb.`);
  return names
    .filter(
      (n) =>
        !isVideo(n) &&
        belongs(n, stem) &&
        !stems.some((s) => s.length > stem.length && belongs(n, s)),
    )
    .map((n) => join(dir, n));
}

/** A title as two sources would both write it: its words, lower case. */
const words = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(" ");

export interface Found {
  file: string;
  stem: string;
  /** The video's id on YouTube, or "" when the file could not be tied to one. */
  id: string;
  title: string;
  description: string;
  aired: string;
}

/** What a `<stem>.info.json` yt-dlp wrote beside a video says. */
function infoOf(file: string) {
  try {
    const path = `${file.slice(0, -extension(file).length)}.info.json`;
    if (statSync(path).size > 20_000_000) return {};
    return JSON.parse(readFileSync(path, "utf8")) as {
      id?: string;
      title?: string;
      description?: string;
      upload_date?: string;
    };
  } catch {
    return {};
  }
}

/**
 * Ties files to videos: by the id in the name or in the info.json, then by the exact title, then by a title the name
 * ends with. A tie, or a short title, ties nothing.
 */
export function identify(files: string[], videos: Ref[]): Found[] {
  const found = files.map((file) => {
    const stem = stemOf(basename(file));
    const info = infoOf(file);
    const named = /\[([A-Za-z0-9_-]{11})\]/.exec(stem)?.[1] ?? "";
    const listed = videos.find((v) => stem.includes(v.id))?.id ?? "";
    const day = /^(\d{4})(\d{2})(\d{2})$/.exec(info.upload_date ?? "");
    return {
      file,
      stem,
      id: named || listed || info.id || "",
      title: info.title ?? "",
      description: info.description ?? "",
      aired: day ? `${day[1]}-${day[2]}-${day[3]}` : "",
    };
  });
  const used = new Set<string>();
  for (const f of found) {
    if (used.has(f.id)) f.id = "";
    if (f.id) used.add(f.id);
  }
  const free = () => videos.filter((v) => !used.has(v.id));
  const only = (list: Ref[]) => (list.length === 1 ? list[0] : undefined);
  const tie = (match: (name: string) => Ref | undefined) => {
    for (const f of found) {
      if (f.id) continue;
      const ref = match(words(f.stem));
      if (ref) {
        f.id = ref.id;
        used.add(ref.id);
      }
    }
  };
  tie((name) => only(free().filter((v) => words(v.title) === name)));
  tie((name) => {
    const ends = free()
      .filter((v) => {
        const title = words(v.title);
        return title.length >= 8 && name.endsWith(` ${title}`);
      })
      .sort((a, b) => words(b.title).length - words(a.title).length);
    return ends[1] &&
      words(ends[1].title).length === words(ends[0]!.title).length
      ? undefined
      : ends[0];
  });
  return found.map((f) => ({
    ...f,
    title: videos.find((v) => v.id === f.id)?.title || f.title || f.stem,
  }));
}

export type Move = [from: string, to: string];

/** The renames that give a video and its sidecars the name `target`. */
export function movesOf(video: string, target: string): Move[] {
  const stem = stemOf(basename(video));
  const files = [video, ...sidecars(video)];
  const named = files.map((path) => basename(path).slice(stem.length));
  return files.map((path, i) => [
    path,
    // Other downloaders name the thumbnail like the video; media servers and Kestrel look for "-thumb".
    `${target}${named[i] === ".jpg" && !named.includes("-thumb.jpg") ? "-thumb.jpg" : named[i]}`,
  ]);
}

/** Renames all, never onto another file, or none: a failure puts back what had moved. */
export function renameAll(moves: Move[]): void {
  const done: Move[] = [];
  try {
    for (const [from, to] of moves) {
      if (from === to) continue;
      if (existsSync(to)) throw new Error(`${to} is in the way`);
      renameSync(from, to);
      done.push([from, to]);
    }
  } catch (error) {
    undo(done);
    throw error;
  }
}

export function undo(moves: Move[]): void {
  for (const [from, to] of [...moves].reverse())
    if (from !== to && existsSync(to)) renameSync(to, from);
}
