import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  renameSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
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

/** A Movie whose video was renamed, so that its subtitle is listed as orphaned. */
async function renamedVideo() {
  const h = harness();
  const id = h.movie();
  await h.importer.import(
    h.job(id, "Paddington.2014.1080p.BluRay.x264-GRP", { "m.mkv": clip() }),
  );
  const folder = join(h.root, "Paddington (2014) {tmdb-116149}");
  const video = join(folder, files(folder)[0]!);
  const sub = write(video.replace(/mkv$/, "en.srt"), "old");
  utimesSync(sub, 1_000_000, 1_000_000); // Whole seconds, so that a test can set it again
  renameSync(video, `${video}.away`);
  const cleanup = createCleanup(h.context);
  const { id: preview, categories } = cleanup.preview();
  expect(
    categories.find((c) => c.key === "orphaned_subtitles")!.files,
  ).toMatchObject([{ path: sub }]);
  const run = () =>
    h.byHand(() => cleanup.run(preview, ["orphaned_subtitles"]));
  return { video, sub, run };
}

test("an old preview leaves a subtitle that is a video's again, and says so", async () => {
  const { video, sub, run } = await renamedVideo();
  renameSync(`${video}.away`, video);
  expect(run()).toEqual({ deleted: 0, bytes: 0, failed: 1 });
  expect(existsSync(sub)).toBe(true);
});

test("an old preview leaves a file with another size or date than it showed, and says so", async () => {
  const larger = await renamedVideo();
  write(larger.sub, "larger");
  utimesSync(larger.sub, 1_000_000, 1_000_000);
  expect(larger.run()).toEqual({ deleted: 0, bytes: 0, failed: 1 });
  expect(existsSync(larger.sub)).toBe(true);

  const newer = await renamedVideo();
  utimesSync(newer.sub, 1_000_000, 1_000_060);
  expect(newer.run()).toEqual({ deleted: 0, bytes: 0, failed: 1 });
  expect(existsSync(newer.sub)).toBe(true);
});

test("an old preview still deletes what it showed, and does not count what is gone", async () => {
  const same = await renamedVideo();
  expect(same.run()).toEqual({ deleted: 1, bytes: 3, failed: 0 });
  expect(existsSync(same.sub)).toBe(false);

  const gone = await renamedVideo();
  renameSync(gone.sub, `${gone.sub}.away`);
  expect(gone.run()).toEqual({ deleted: 0, bytes: 0, failed: 0 });
});

test("a symlinked video has its subtitles, and a folder with a symlink is not empty", async () => {
  const h = harness();
  const id = h.movie();
  await h.importer.import(
    h.job(id, "Paddington.2014.1080p.BluRay.x264-GRP", { "m.mkv": clip() }),
  );
  const folder = join(h.root, "Paddington (2014) {tmdb-116149}");
  const held = join(folder, files(folder)[0]!);
  const away = join(h.dir, "away");
  mkdirSync(away);
  renameSync(held, join(away, "held.mkv"));
  symlinkSync(join(away, "held.mkv"), held);
  const other = join(folder, "other.mkv");
  symlinkSync(write(join(away, "other.mkv")), other);
  const subs = [held, other].map((v) => write(v.replace(/mkv$/, "en.srt")));
  const orphan = write(join(folder, "gone.en.srt"));
  mkdirSync(join(folder, "linked"));
  symlinkSync(away, join(folder, "linked", "away")); // Not followed
  mkdirSync(join(folder, "empty"));

  const cleanup = createCleanup(h.context);
  const { id: preview, categories } = cleanup.preview();
  expect(
    categories.flatMap((c) => c.files.map((f) => [c.key, f.path])),
  ).toEqual([
    ["orphaned_subtitles", orphan],
    ["empty_folders", join(folder, "empty")],
  ]);
  expect(
    h.byHand(() =>
      cleanup.run(
        preview,
        categories.map((c) => c.key),
      ),
    ),
  ).toEqual({ deleted: 1, bytes: 1, failed: 0 });
  for (const path of [held, other, ...subs, join(folder, "linked", "away")])
    expect(existsSync(path)).toBe(true);
  expect(files(away)).toEqual(["held.mkv", "other.mkv"]);
});
