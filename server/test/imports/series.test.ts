import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { clip, files, harness } from "./harness.ts";

const show = "Dark (2020) {tvdb-334824}";
const file = (code: string, quality = "Bluray-1080p") =>
  `${show}/Season 01/Dark (2020) - ${code} - [${quality}][English][EAC3 5.1][h264]-GRP.mkv`;
const episode = (code: string) => `Dark.${code}.1080p.BluRay.x264-GRP`;
const video = () => clip({ minutes: 47 });
const pack = () => ({
  "Dark.S01E01.1080p.BluRay.x264-GRP.mkv": video(),
  "Dark.S01E02.1080p.BluRay.x264-GRP.mkv": video(),
  "Dark.S01E03.1080p.BluRay.x264-GRP.mkv": video(),
});

describe("a Series", () => {
  test("a single episode lands in its season folder", async () => {
    const h = harness();
    const id = h.series();
    const outcome = await h.importer.import(
      h.job(id, episode("S01E01"), { "obfuscated.mkv": video() }),
    );
    expect(outcome).toMatchObject({
      status: "imported",
      episodes: [{ season: 1, number: 1, status: "imported" }],
    });
    expect(files(h.tv)).toEqual([file("S01E01")]);
    expect(h.changed).toEqual([join(h.tv, show)]);
  });

  test("a season pack fills only the monitored episodes that are missing or beaten, and reports each", async () => {
    const h = harness();
    const id = h.series();
    await h.importer.import(h.job(id, episode("S01E01"), { "a.mkv": video() }));
    h.db.run("UPDATE episodes SET monitored = 0 WHERE number = 3");
    const checked: number[] = [];
    const outcome = await h.importer.import(
      h.job(id, "Dark.S01.1080p.BluRay.x264-GRP", pack()),
      { checking: (n) => checked.push(n) },
    );
    expect(outcome.status).toBe("imported");
    expect(
      outcome.episodes!.map((e) => [e.number, e.status, e.reason]).sort(),
    ).toEqual([
      [1, "rejected", "not_upgrade"],
      [2, "imported", undefined],
      [3, "rejected", "unmonitored"],
    ]);
    expect(checked).toEqual([3]);
    expect(files(h.tv)).toEqual([file("S01E01"), file("S01E02")]);
  });

  test.each([
    ["a search", [1, 2], "rejected"],
    ["a Grab by hand of the episode", [0, 1, 2], "imported"],
  ] as const)(
    "a file at its Cutoff is only replaced by a pack grabbed for it: %s",
    async (_, covered, first) => {
      const h = harness();
      const id = h.series();
      await h.importer.import(
        h.job(id, episode("S01E01"), { "a.mkv": video() }),
      );
      h.byHand(() =>
        h.profiles.patch("hd-primary", {
          overlay: {
            upgradeUntil: -100000,
            movie: {},
            series: {},
            movieSize: { min: 0, max: 0 },
            episodeSize: { min: 0, max: 0 },
          },
        }),
      );
      // At the Cutoff, and still below what the pack scores.
      h.db.run("UPDATE files SET score = -100000");
      const outcome = await h.importer.import(
        h.job(id, "Dark.S01.1080p.BluRay.x264-GRP", pack(), {
          episodeIds: covered.map((i) => h.episodeIds(id)[i]!),
        }),
      );
      expect(outcome.episodes!.find((e) => e.number === 1)!.status).toBe(first);
    },
  );

  test("a pack with nothing wanted is rejected as no upgrade", async () => {
    const h = harness();
    const id = h.series();
    h.db.run("UPDATE episodes SET monitored = 0");
    expect(
      await h.importer.import(
        h.job(id, "Dark.S01.1080p.BluRay.x264-GRP", pack()),
      ),
    ).toMatchObject({ status: "rejected", reason: "not_upgrade" });
    expect(files(h.tv)).toEqual([]);
  });

  test("a double episode is one file under a range name, held by both", async () => {
    const h = harness();
    const id = h.series();
    await h.importer.import(
      h.job(id, episode("S01E01E02"), { "a.mkv": video() }),
    );
    expect(files(h.tv)).toEqual([file("S01E01-E02")]);
    expect(h.all("SELECT * FROM file_episodes")).toHaveLength(2);
  });

  test("a daily episode is matched by its air date", async () => {
    const h = harness();
    const id = h.series();
    await h.importer.import(
      h.job(id, "Dark.2020.01.02.1080p.BluRay.x264-GRP", { "a.mkv": video() }),
    );
    expect(files(h.tv)).toEqual([file("S01E02")]);
  });

  test("a file that beats the held one replaces it on disk", async () => {
    const h = harness();
    const id = h.series();
    await h.importer.import(h.job(id, episode("S01E01"), { "a.mkv": video() }));
    h.db.run("UPDATE files SET score = -100000");
    const outcome = await h.importer.import(
      h.job(id, "Dark.S01E01.720p.HDTV.x264-GRP", {
        "a.mkv": clip({ minutes: 47, width: 1280, height: 720 }),
      }),
    );
    expect(outcome).toMatchObject({ status: "imported", replaced: 1 });
    expect(files(h.tv)).toEqual([file("S01E01", "HDTV-720p")]);
  });

  test.each(["partial", "committed"] as const)(
    'a run that died at "%s" is finished by the next one, old file included',
    async (at) => {
      let dies = false;
      const h = harness({
        step: (step) => {
          if (dies && step === at) throw new Error("killed");
        },
      });
      const id = h.series();
      await h.importer.import(
        h.job(id, episode("S01E01"), { "a.mkv": video() }),
      );
      h.db.run("UPDATE files SET score = -100000");
      const job = h.job(id, "Dark.S01E01.720p.HDTV.x264-GRP", {
        "a.mkv": clip({ minutes: 47, width: 1280, height: 720 }),
      });
      dies = true;
      expect(await h.importer.import(job)).toMatchObject({ status: "stalled" });
      dies = false;
      expect(await h.importer.import(job)).toMatchObject({
        status: "imported",
      });
      expect(files(h.tv)).toEqual([file("S01E01", "HDTV-720p")]);
      expect(h.rows()).toHaveLength(1);
    },
  );

  test("an episode TheTVDB does not list yet gets a Placeholder", async () => {
    const h = harness();
    const id = h.series();
    const outcome = await h.importer.import(
      h.job(id, episode("S01E04"), { "a.mkv": video() }),
    );
    expect(outcome).toMatchObject({ status: "imported" });
    expect(
      h.all("SELECT number FROM episodes WHERE placeholder_at IS NOT NULL"),
    ).toEqual([{ number: 4 }]);
    expect(h.events().map((e) => e.kind)).toContain("placeholder");
  });

  test("a missing Root folder stalls it, and archive parts alone are rejected", async () => {
    const h = harness();
    const id = h.series();
    expect(
      await h.importer.import(h.job(id, episode("S01E01"), { "a.rar": "x" })),
    ).toMatchObject({ status: "rejected", reason: "incomplete_archive" });
    h.db.run("UPDATE titles SET root_folder = '/nowhere/tv'");
    expect(
      await h.importer.import(
        h.job(id, episode("S01E01"), { "a.mkv": video() }),
      ),
    ).toMatchObject({ status: "stalled", reason: "root folder unavailable" });
    expect(existsSync("/nowhere/tv")).toBe(false);
  });
});
