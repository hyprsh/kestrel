import { rmSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { FieldError } from "../api/problem.ts";
import type { Documents } from "./documents.ts";

/** Where Imports put Titles: absolute paths per kind, the first being the default when adding a Title. */
export interface RootFolders {
  movies: string[];
  series: string[];
}

export const rootFoldersKey = "root_folders";

/** Unsaved, they are <data dir>/media/movies and <data dir>/media/tv. */
export function rootFolders(
  documents: Documents,
  dataDir: string,
): RootFolders {
  return (
    documents.get<RootFolders>(rootFoldersKey) ?? {
      movies: [join(dataDir, "media", "movies")],
      series: [join(dataDir, "media", "tv")],
    }
  );
}

/** The Root folder a new Title goes in: the requested one if it is one of them, else the first. null when neither. */
export function pickRootFolder(
  folders: RootFolders,
  kind: "movie" | "series",
  requested = "",
): string | null {
  const configured = kind === "movie" ? folders.movies : folders.series;
  if (requested) return configured.includes(requested) ? requested : null;
  return configured[0] ?? null;
}

/** What is wrong with the lists named: each folder must exist, be a directory and be writable. */
export function checkRootFolders(change: Partial<RootFolders>): FieldError[] {
  const errors: FieldError[] = [];
  for (const kind of ["movies", "series"] as const) {
    const list = change[kind];
    if (!list) continue;
    if (!list.length)
      errors.push({
        field: kind,
        code: "required",
        message: "Add at least one folder",
      });
    for (const [i, path] of list.entries()) {
      const problem = checkFolder(path);
      if (problem)
        errors.push({
          field: `${kind}[${i}]`,
          code: problem[0],
          message: problem[1],
        });
    }
  }
  return errors;
}

export function checkFolder(path: string): [string, string] | null {
  if (!path) return ["required", "Enter a folder"];
  if (!isAbsolute(path)) return ["not_absolute", "Use an absolute path"];
  let directory: boolean;
  try {
    directory = statSync(path).isDirectory();
  } catch {
    return ["not_found", "This folder does not exist"];
  }
  if (!directory) return ["not_directory", "This is not a folder"];
  const probe = join(path, `.kestrel-write-check-${crypto.randomUUID()}`);
  try {
    writeFileSync(probe, "", { flag: "wx" });
    rmSync(probe);
  } catch {
    return ["not_writable", "Kestrel cannot write to this folder"];
  }
  return null;
}
