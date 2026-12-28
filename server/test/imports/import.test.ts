import { describe, expect, test } from "bun:test";
import { existsSync, rmSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { stallReasons } from "../../src/imports/import.ts";
import { NotInstalled } from "../../src/probe/probe.ts";
import { clip, files, harness, write } from "./harness.ts";

const hd = "Paddington.2014.1080p.BluRay.x264-GRP";
const better = "Paddington.2014.1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1-GRP";
const worse = "Paddington.2014.720p.HDTV.x264-GRP";
const folder = "Paddington (2014) {tmdb-116149}";
const named = `${folder} - [Bluray-1080p][English][EAC3 5.1][h264]-GRP`;
const contents = {
  "movie.mkv": clip(),
  "sample/movie-sample.mkv": clip({ pad: 500 }),
  "movie.en.srt": "subs",
  "movie.es.srt": "subs",
  "info.nfo": "x",
};

describe("a Movie", () => {
  test("only the main video and the wanted subtitles are placed, under the fixed scheme", async () => {
    const h = harness();
    const id = h.movie();
    const counted: number[] = [];
    const job = h.job(id, hd, contents);
    const outcome = await h.importer.import(job, {
      checking: (n) => counted.push(n),
    });
    expect(outcome).toMatchObject({ status: "imported", replaced: 0 });
    expect(files(h.root)).toEqual([
      `${folder}/${named}.eng.srt`,
      `${folder}/${named}.mkv`,
    ]);
    expect(counted).toEqual([1]);
    expect(h.changed).toEqual([join(h.root, folder)]);
    expect(h.rows()).toMatchObject([
      {
        path: join(h.root, folder, `${named}.mkv`),
        misfit: 0,
        grab_id: job.id,
      },
    ]);
    expect(existsSync(join(job.outputPath, "movie.mkv"))).toBe(false);
  });

  test("a download the client still needs is hardlinked, not moved", async () => {
    const h = harness();
    const job = h.job(h.movie(), hd, contents, { canRemove: false });
    await h.importer.import(job);
    expect(statSync(join(job.outputPath, "movie.mkv")).nlink).toBe(2);
  });

  test.each<[string, string, Record<string, string>]>([
    ["resolution", hd, { "m.mkv": clip({ width: 3840, height: 2160 }) }],
    ["language", hd, { "m.mkv": clip({ languages: ["fra"] }) }],
    ["invalid", hd, { "m.mkv": clip({ minutes: 20 }) }],
    ["invalid", hd, { "m.mkv": clip({ video: false }) }],
    ["invalid", hd, { "m.mkv": "not a video" }],
    ["incomplete_archive", hd, { "m.rar": "x", "m.r01": "x" }],
  ])(
    "an unfit download is rejected as %s and places nothing",
    async (reason, release, content) => {
      const h = harness();
      expect(
        await h.importer.import(h.job(h.movie(), release, content)),
      ).toMatchObject({ status: "rejected", reason });
      expect(files(h.root)).toEqual([]);
      expect(h.changed).toEqual([]);
    },
  );

  test("only a better file replaces the one there, with its subtitles", async () => {
    const h = harness();
    const id = h.movie();
    await h.importer.import(h.job(id, hd, contents));
    const before = files(h.root);
    expect(
      await h.importer.import(
        h.job(id, worse, { "m.mkv": clip({ width: 1280, height: 720 }) }),
      ),
    ).toMatchObject({ status: "rejected", reason: "not_upgrade" });
    expect(files(h.root)).toEqual(before);
    h.db.run("UPDATE files SET score = -100000");
    expect(
      await h.importer.import(h.job(id, better, { "m.mkv": clip() })),
    ).toMatchObject({ status: "imported", replaced: 1 });
    expect(files(h.root)).toEqual([expect.stringContaining("Remux-1080p")]);
    expect(h.rows()).toHaveLength(1);
  });

  test.each(["partial", "committed"] as const)(
    'a run that died at "%s" is finished by the next one',
    async (at) => {
      let dies = true;
      const h = harness({
        step: (step) => {
          if (dies && step === at) throw new Error("killed");
        },
      });
      const job = h.job(h.movie(), hd, contents);
      expect(await h.importer.import(job)).toMatchObject({ status: "stalled" });
      dies = false;
      expect(await h.importer.import(job)).toMatchObject({
        status: "imported",
      });
      expect(files(h.root)).toEqual([
        `${folder}/${named}.eng.srt`,
        `${folder}/${named}.mkv`,
      ]);
      expect(h.rows()).toHaveLength(1);
    },
  );

  test("an untracked file at the target is never overwritten", async () => {
    const h = harness();
    const target = write(join(h.root, folder, `${named}.mkv`), "theirs");
    expect(
      await h.importer.import(h.job(h.movie(), hd, contents)),
    ).toMatchObject({ status: "stalled", reason: stallReasons.pathOccupied });
    expect(await Bun.file(target).text()).toBe("theirs");
  });

  test("what is in the way of the Import stalls it, to be tried again", async () => {
    const h = harness({
      prober: async () => {
        throw new NotInstalled();
      },
    });
    const id = h.movie();
    expect(await h.importer.import(h.job(id, hd, contents))).toMatchObject({
      status: "stalled",
      reason: stallReasons.noFfprobe,
    });
    expect(
      await h.importer.import(h.job(id, hd, { "info.nfo": "x" })),
    ).toMatchObject({ status: "stalled", reason: stallReasons.noVideo });
    const gone = h.job(id, hd, contents);
    rmSync(gone.outputPath, { recursive: true });
    expect(await h.importer.import(gone)).toMatchObject({
      status: "stalled",
      reason: "download folder not found",
    });
    rmSync(h.root, { recursive: true });
    expect(await h.importer.import(h.job(id, hd, contents))).toMatchObject({
      status: "stalled",
      reason: stallReasons.rootFolder,
    });
  });

  test("a copy across filesystems is a warning until an Import is not copied", async () => {
    let across = true;
    const h = harness({
      link: async (from, to) => {
        if (across)
          throw Object.assign(new Error("cross-device"), { code: "EXDEV" });
        await Bun.write(to, Bun.file(from));
      },
    });
    const id = h.movie();
    const job = h.job(id, hd, contents);
    expect(await h.importer.import(job)).toMatchObject({ status: "imported" });
    expect(files(h.root).map((f) => basename(f))).toContain(`${named}.mkv`);
    expect([...h.issues.keys()]).toEqual([`exdev:${h.root}`]);
    across = false;
    h.db.run("UPDATE files SET score = -100000");
    await h.importer.import(h.job(id, better, { "m.mkv": clip() }));
    expect(h.issues.size).toBe(0);
  });
});
