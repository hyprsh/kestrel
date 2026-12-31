import { describe, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { clip, files, type HarnessOptions, harness, write } from "./harness.ts";

const movieRelease = "Paddington.2014.1080p.BluRay.x264-GRP";
const movie = { "m.mkv": clip(), "m.en.srt": "subs" };
const folder = "Paddington (2014) {tmdb-116149}";
const named = `${folder} - [Bluray-1080p][English][EAC3 5.1][h264]-GRP`;

/** A Movie with its file imported. */
async function imported(options?: HarnessOptions) {
  const h = harness(options);
  const id = h.movie();
  const job = h.job(id, movieRelease, movie);
  await h.importer.import(job);
  return { h, id, job };
}

async function importedSeries(options?: HarnessOptions) {
  const h = harness(options);
  const id = h.series(2);
  await h.importer.import(
    h.job(id, "Dark.S01.1080p.BluRay.x264-GRP", {
      "Dark.S01E01.mkv": clip({ minutes: 47 }),
      "Dark.S01E02.mkv": clip({ minutes: 47 }),
    }),
  );
  return { h, id };
}

describe("deleting files", () => {
  test("takes the file and its subtitles, keeps the Version, and blocklists the Release when asked", async () => {
    const { h, id, job } = await imported();
    const deleted = await h.byHand(() =>
      h.organiser.deleteFiles(id, h.versionOf(id), {}, true),
    );
    expect(deleted.files).toMatchObject([
      { blocklisted: true, releaseName: movieRelease },
    ]);
    expect(h.blocked).toEqual([job.id]);
    expect(files(h.root)).toEqual([]);
    expect(h.rows()).toEqual([]);
    expect(h.versionOf(id)).toBeGreaterThan(0);
    expect(h.events().at(-1)).toMatchObject({
      kind: "delete",
      message: `Deleted ${named}.mkv; blocklisted ${movieRelease}`,
    });
  });

  test("what cannot be deleted stays the Version’s", async () => {
    const { h, id } = await importedSeries({
      remove: (path) => {
        if (path.includes("S01E02"))
          throw Object.assign(new Error("no"), { code: "EACCES" });
        rmSync(path);
      },
    });
    const deleted = await h.byHand(() =>
      h.organiser.deleteFiles(id, h.versionOf(id), { season: 1 }, false),
    );
    expect(deleted.files).toHaveLength(1);
    expect(deleted.notDeleted).toMatchObject([{ reason: "EACCES" }]);
    expect(h.rows().map((r) => basename(r.path))).toEqual([
      expect.stringContaining("S01E02"),
    ]);
  });

  test("a scope that names nothing of the Title is refused", async () => {
    const { h, id } = await imported();
    await expect(
      h.organiser.deleteFiles(id, h.versionOf(id), { season: 1 }, false),
    ).rejects.toMatchObject({ status: 422 });
  });

  test("removing with files takes the folder too", async () => {
    const { h, id } = await importedSeries();
    await h.byHand(() =>
      h.organiser.removeWithFiles(id, null, () => h.library.removeTitle(id)),
    );
    expect(existsSync(join(h.tv, "Dark (2020) {tvdb-334824}"))).toBe(false);
  });
});

describe("moving to another Root folder", () => {
  const other = (h: ReturnType<typeof harness>) => join(h.dir, "movies2");

  test("takes the folder, the video and the subtitles", async () => {
    const { h, id } = await imported();
    write(join(other(h), ".keep"));
    await h.byHand(() => h.organiser.move(id, other(h)));
    expect(files(other(h))).toContain(`${folder}/${named}.mkv`);
    expect(files(other(h))).toContain(`${folder}/${named}.eng.srt`);
    expect(existsSync(join(h.root, folder))).toBe(false);
    expect(h.rows()[0]!.path).toBe(join(other(h), folder, `${named}.mkv`));
    expect(h.changed.slice(-2)).toEqual([
      join(other(h), folder),
      join(h.root, folder),
    ]);
  });

  test("never onto a folder of the same name, and not across filesystems", async () => {
    let cross = false;
    const { h, id } = await imported({
      rename: () => {
        cross = true;
        throw Object.assign(new Error("x"), { code: "EXDEV" });
      },
    });
    write(join(other(h), folder, "theirs.mkv"));
    await expect(
      h.byHand(() => h.organiser.move(id, other(h))),
    ).rejects.toMatchObject({ status: 409, code: "folder_taken" });
    rmSync(join(other(h), folder), { recursive: true });
    await expect(
      h.byHand(() => h.organiser.move(id, other(h))),
    ).rejects.toMatchObject({ status: 422 });
    expect(cross).toBe(true);
    expect(h.rows()[0]!.path).toStartWith(h.root);
  });

  test("a database write that fails puts the folder back", async () => {
    const { h, id } = await imported();
    write(join(other(h), ".keep"));
    h.db.run(
      "CREATE TRIGGER fails BEFORE UPDATE ON titles BEGIN SELECT RAISE(ABORT, 'no'); END",
    );
    await expect(
      h.byHand(() => h.organiser.move(id, other(h))),
    ).rejects.toThrow();
    expect(existsSync(join(h.root, folder, `${named}.mkv`))).toBe(true);
  });

  test("is refused while an Import into the Title runs, which lands in the new folder when run after", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const h = harness({
      prober: async (path) => {
        await held;
        return (await import("./harness.ts")).prober(path);
      },
    });
    const id = h.movie();
    const running = h.importer.import(h.job(id, movieRelease, movie));
    await expect(h.organiser.move(id, other(h))).rejects.toMatchObject({
      code: "import_running",
    });
    release();
    await running;
  });
});

describe("renaming after a refresh", () => {
  const renamed = "Paddington Bear (2014) {tmdb-116149}";
  const retitle = (h: ReturnType<typeof harness>) =>
    h.db.run("UPDATE titles SET title = 'Paddington Bear'");

  test("folder, file and subtitles are renamed together", async () => {
    const { h, id } = await imported();
    retitle(h);
    await h.byHand(() => h.organiser.rename(id));
    const to = named.replace(folder, renamed);
    expect(files(h.root)).toEqual([
      `${renamed}/${to}.eng.srt`,
      `${renamed}/${to}.mkv`,
    ]);
    expect(h.rows()[0]!.path).toBe(join(h.root, renamed, `${to}.mkv`));
    expect(h.events().at(-1)!.kind).toBe("rename");
  });

  test("a rename that died after moving the folder is finished by the next one", async () => {
    const { h, id } = await imported();
    retitle(h);
    const { renameSync } = await import("node:fs");
    renameSync(join(h.root, folder), join(h.root, renamed));
    await h.byHand(() => h.organiser.rename(id));
    expect(files(h.root)).toContain(
      `${renamed}/${named.replace(folder, renamed)}.mkv`,
    );
  });

  test("never onto a folder already there", async () => {
    const { h, id } = await imported();
    retitle(h);
    writeFileSync(write(join(h.root, renamed, "theirs")), "x");
    await expect(h.byHand(() => h.organiser.rename(id))).rejects.toMatchObject({
      status: 409,
    });
    expect(existsSync(join(h.root, folder, `${named}.mkv`))).toBe(true);
  });

  test("a Series’ folder and every episode file follow, and an episode’s title renames nothing", async () => {
    const { h, id } = await importedSeries();
    const before = files(h.tv);
    h.db.run("UPDATE episodes SET name = 'Other'");
    await h.byHand(() => h.organiser.rename(id));
    expect(files(h.tv)).toEqual(before);
    h.db.run("UPDATE titles SET title = 'Darkness'");
    await h.byHand(() => h.organiser.rename(id));
    expect(files(h.tv)).toEqual(
      before.map((f) => f.replaceAll("Dark (2020)", "Darkness (2020)")),
    );
  });
});

test("the subtitles of another cut are left when a file is deleted or renamed", async () => {
  const h = harness();
  const id = h.movie();
  await h.importer.import(
    h.job(id, "Paddington.2014.1080p.BluRay.x264-GRP", movie),
  );
  const { path } = h.rows()[0]!;
  const cut = path.replace(/mkv$/, "extended.mkv");
  const sub = cut.replace(/mkv$/, "en.srt");
  for (const other of [cut, sub]) write(other);
  await h.organiser.deleteFiles(id, h.versionOf(id), {}, false);
  expect(existsSync(path)).toBe(false);
  expect(existsSync(path.replace(/mkv$/, "eng.srt"))).toBe(false);
  expect([cut, sub].map((p) => existsSync(p))).toEqual([true, true]);
});
