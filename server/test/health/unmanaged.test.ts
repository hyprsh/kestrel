import { expect, test } from "bun:test";
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { unmanagedEntries } from "../../src/adoption/planner.ts";
import { recordedPaths } from "../../src/imports/files.ts";
import { tempDir } from "../fakes.ts";

test("only what holds videos and belongs to no Title or channel is unmanaged", () => {
  const dir = tempDir();
  const movies = join(dir, "movies");
  const shows = join(movies, "shows");
  const put = (path: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "x");
  };
  put(join(movies, "Known (2000)", "a.mkv"));
  put(join(movies, "New (2001)", "b.mkv"));
  put(join(movies, "loose.mkv"));
  put(join(movies, "held.mkv"));
  put(join(movies, "Empty", "readme.txt"));
  put(join(movies, "Trailers only", "Trailers", "t.mkv"));
  put(join(shows, "Show", "Season 01", "S01E01.mkv"));
  symlinkSync(join(dir, "nowhere"), join(movies, "dead.mkv"));

  expect(
    unmanagedEntries(
      { movies: [movies], series: [shows] },
      recordedPaths([join(movies, "Known (2000)")]),
      recordedPaths([join(movies, "held.mkv")]),
    )!.sort(),
  ).toEqual(
    [
      join(movies, "New (2001)"),
      join(movies, "loose.mkv"),
      join(shows, "Show"),
    ].sort(),
  );
});

// A disk that ignores case answers to the recorded name and lists another. A symlink does the same here; two folders
// that differ only in case stay two.
test("a folder or file listed under another spelling is still the Library's", () => {
  const root = tempDir();
  for (const name of ["SHOW", "Film", "FILM"]) {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, "a.mkv"), "x");
  }
  symlinkSync(join(root, "SHOW"), join(root, "Show"));
  writeFileSync(join(root, "LOOSE.mkv"), "x");
  symlinkSync(join(root, "LOOSE.mkv"), join(root, "Loose.mkv"));

  expect(
    unmanagedEntries(
      { movies: [root], series: [] },
      recordedPaths([join(root, "Show"), join(root, "Film")]),
      recordedPaths([join(root, "Loose.mkv")]),
    ),
  ).toEqual([join(root, "FILM")]);
});

test("a Root folder that cannot be read leaves the answer unknown", () => {
  expect(
    unmanagedEntries(
      { movies: [join(tempDir(), "gone")], series: [] },
      recordedPaths([]),
      recordedPaths([]),
    ),
  ).toBeNull();
});
