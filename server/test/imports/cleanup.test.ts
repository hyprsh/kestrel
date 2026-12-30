import { expect, test } from "bun:test";
import { existsSync, mkdirSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { createCleanup } from "../../src/imports/cleanup.ts";
import { clip, files, harness, write } from "./harness.ts";

test("only Unmanaged files are listed and deleted, by category, and only once", async () => {
  const h = harness();
  const id = h.movie();
  await h.importer.import(
    h.job(id, "Paddington.2014.1080p.BluRay.x264-GRP", {
      "m.mkv": clip(),
      "m.en.srt": "s",
    }),
  );
  const folder = join(h.root, "Paddington (2014) {tmdb-116149}");
  const kept = files(folder);
  for (const name of [
    "info.nfo",
    "sample/x-sample.mkv",
    "gone.en.srt",
    "poster.jpg",
    "Extras/making.mkv",
    "other.mkv",
  ])
    write(join(folder, name));
  mkdirSync(join(folder, "empty"));
  write(join(h.root, "not a Title", "info.nfo"));

  const cleanup = createCleanup(h.context);
  const { id: preview, categories } = cleanup.preview();
  expect(
    Object.fromEntries(
      categories.flatMap((c) =>
        c.files.length
          ? [[c.key, c.files.map((f) => f.path.slice(folder.length + 1))]]
          : [],
      ),
    ),
  ).toEqual({
    junk: ["info.nfo"],
    samples: ["sample/x-sample.mkv"],
    orphaned_subtitles: ["gone.en.srt"],
    empty_folders: ["empty"],
    artwork: ["poster.jpg"],
    extras: ["Extras/making.mkv"],
    unmanaged_videos: ["other.mkv"],
  });
  const ticked = categories.filter((c) => c.defaultTicked).map((c) => c.key);
  const result = h.byHand(() =>
    cleanup.run(preview, ticked, [join(folder, "info.nfo")]),
  );
  expect(result).toMatchObject({ deleted: 2, failed: 0 });
  expect(files(folder)).toEqual(
    [
      ...kept,
      "Extras/making.mkv",
      "info.nfo",
      "other.mkv",
      "poster.jpg",
    ].sort(),
  );
  expect(existsSync(join(folder, "empty"))).toBe(false);
  expect(existsSync(folder)).toBe(true);
  expect(existsSync(join(h.root, "not a Title", "info.nfo"))).toBe(true);
  expect(() => cleanup.run(preview, ticked)).toThrow("preview again");
});

// A disk that ignores case answers to the recorded name and lists another. A symlink does the same here.
test("a held file listed under another spelling is not Unmanaged, nor deleted", async () => {
  const h = harness();
  const id = h.movie();
  await h.importer.import(
    h.job(id, "Paddington.2014.1080p.BluRay.x264-GRP", {
      "m.mkv": clip(),
    }),
  );
  const folder = join(h.root, "Paddington (2014) {tmdb-116149}");
  const [held] = files(folder);
  const listed = join(folder, held!.toUpperCase());
  renameSync(join(folder, held!), listed);
  symlinkSync(listed, join(folder, held!));

  const cleanup = createCleanup(h.context);
  const { id: preview, categories } = cleanup.preview();
  expect(categories.flatMap((c) => c.files)).toEqual([]);
  h.byHand(() => cleanup.run(preview, ["unmanaged_videos"]));
  expect(existsSync(listed)).toBe(true);
});
