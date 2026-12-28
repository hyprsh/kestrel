import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createCleanup } from "../../src/imports/cleanup.ts";
import { place } from "../../src/imports/files.ts";
import { clip, files, harness, write } from "./harness.ts";

const movie = "Paddington.2014.1080p.BluRay.x264-GRP";
const episode = (code: string) => `Dark.${code}.1080p.BluRay.x264-GRP`;
const video = () => clip({ minutes: 47 });

test("a Profile that changes while an Import runs still judges the new file", async () => {
  let during = () => {};
  const h = harness({
    link: async (from, to) => {
      during();
      await Bun.write(to, Bun.file(from));
    },
  });
  const id = h.movie();
  during = () => h.db.run("UPDATE versions SET profile_key = 'hd-original'");
  // hd-original wants the Original Language, which the English audio is not.
  h.db.run("UPDATE titles SET original_language = 'de'");
  await h.importer.import(h.job(id, movie, { "m.mkv": clip() }));
  expect(h.rows()[0]!.misfit).toBe(1);
});

test("a copy across filesystems takes the mode the umask gives, not the download’s", async () => {
  const h = harness();
  const from = write(join(h.dir, "from"));
  chmodSync(from, 0o600);
  await place(from, join(h.dir, "to"), async () => {
    throw Object.assign(new Error("x"), { code: "EXDEV" });
  });
  expect(statSync(join(h.dir, "to")).mode & 0o777).toBe(
    0o666 & ~process.umask(),
  );
});

test("a subtitle that cannot be deleted stops nothing", async () => {
  const h = harness();
  const id = h.series(2);
  await h.importer.import(
    h.job(id, "Dark.S01.1080p.BluRay.x264-GRP", {
      "Dark.S01E01.mkv": video(),
      "Dark.S01E02.mkv": video(),
    }),
  );
  // A folder where a subtitle would be cannot be removed as a file.
  for (const row of h.rows()) mkdirSync(row.path.replace(/mkv$/, "en.srt"));
  const deleted = await h.byHand(() =>
    h.organiser.deleteFiles(id, h.versionOf(id), {}, false),
  );
  expect(deleted.files).toHaveLength(2);
  expect(h.rows()).toEqual([]);
});

test.skipIf(process.getuid?.() === 0)(
  "a folder Clean up cannot read is passed over",
  async () => {
    const h = harness();
    const id = h.movie();
    await h.importer.import(h.job(id, movie, { "m.mkv": clip() }));
    const folder = join(h.root, "Paddington (2014) {tmdb-116149}");
    write(join(folder, "info.nfo"));
    mkdirSync(join(folder, "locked"), { mode: 0 });
    const found = createCleanup(h.context).preview();
    chmodSync(join(folder, "locked"), 0o700);
    expect(found.categories.flatMap((c) => c.files.map((f) => f.path))).toEqual(
      [join(folder, "info.nfo")],
    );
  },
);

test("a double episode replaced for one of them keeps one row, so no later Import deletes its file", async () => {
  const h = harness();
  const id = h.series();
  await h.importer.import(
    h.job(id, episode("S01E01E02"), { "a.mkv": video() }),
  );
  h.db.run("UPDATE episodes SET monitored = 0 WHERE number = 2");
  h.db.run("UPDATE files SET score = -100000");
  await h.importer.import(
    h.job(id, episode("S01E01E02"), { "a.mkv": video() }),
  );
  expect(h.rows()).toHaveLength(1);
  expect(h.all("SELECT * FROM file_episodes")).toHaveLength(2);
  expect(files(h.tv)).toHaveLength(1);
});

test("a Series Import run again after its files were taken is still imported", async () => {
  const h = harness();
  const id = h.series();
  const job = h.job(id, "Dark.S01.1080p.BluRay.x264-GRP", {
    "Dark.S01E01.mkv": video(),
    "Dark.S01E03.mkv": video(),
  });
  h.db.run("UPDATE episodes SET monitored = 0 WHERE number = 3");
  await h.importer.import(job);
  expect(await h.importer.import(job)).toMatchObject({ status: "imported" });
  const single = h.job(id, episode("S01E02"), { "a.mkv": video() });
  await h.importer.import(single);
  expect(await h.importer.import(single)).toMatchObject({ status: "imported" });
  expect(existsSync(h.rows()[0]!.path)).toBe(true);
});
