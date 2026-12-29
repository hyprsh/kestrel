import { describe, expect, test } from "bun:test";
import { decide } from "../../src/acquire/decide.ts";
import type { ParsedRelease } from "../../src/release/types.ts";
import { release } from "../fakes.ts";
import { startAcquire } from "./rig.ts";

const gib = 1024 ** 3;

type Rig = Awaited<ReturnType<typeof breakingBad>>;

/** Ends the Grab as an Import that found files of these S01 episodes only, all of them unwanted. */
async function rejected(
  { store, acquire }: Rig,
  held: number[],
  reason = "not_upgrade",
  grab = 1,
) {
  const ids = store.db
    .query<{ id: number; number: number }, []>(
      "SELECT id, number FROM episodes WHERE season = 1",
    )
    .all();
  await acquire.recordImport(grab, false, {
    status: "rejected",
    reason,
    episodes: held.map((number) => ({
      episodeId: number ? ids.find((e) => e.number === number)!.id : null,
      season: number ? 1 : 0,
      number,
      status: "rejected",
      reason: number ? "unmonitored" : "unknown_episode",
      file: `${number}.mkv`,
    })),
  });
  await acquire.stop();
}

async function breakingBad() {
  const rig = await startAcquire();
  const series = await rig.add("series", 1396);
  const tv = (name: string, season: string, episode = "", extra = {}) =>
    release(name, {
      tvdbId: series.tvdb_id,
      season,
      episode,
      categories: [5040],
      size: 4 * gib,
      ...extra,
    });
  return { ...rig, series, tv };
}

describe("a season pack that did not hold what it was grabbed for", () => {
  const pack = "Breaking.Bad.S01.1080p.WEB-DL.H264-GRP";
  const other = "Breaking.Bad.S01.1080p.WEB-DL.H264-OTHER";
  const single = "Breaking.Bad.S01E02.1080p.WEB-DL.H264-GRP";
  const offered = async () => {
    const rig = await breakingBad();
    // The first episode is not asked for, as one already on disk is not.
    rig.store.db.run(
      "UPDATE episodes SET monitored = 0 WHERE season = 1 AND number = 1",
    );
    rig.fake.releases = [
      rig.tv(pack, "1"),
      rig.tv(other, "1", "", { size: 3 * gib }),
    ];
    await rig.acquire.search(rig.series.id, [rig.series.versions.hd.id]);
    expect(rig.added).toEqual([pack]);
    return rig;
  };

  test("no further pack is grabbed for those episodes, and single ones are asked for at once", async () => {
    const rig = await offered();
    rig.fake.releases.push(rig.tv(single, "1", "2"));
    rig.fake.asked.length = 0;
    await rejected(rig, [1]);
    expect(rig.added).toEqual([pack, single]);
    expect(rig.fake.asked.map((q) => q.season)).toContain("1");

    await rig.acquire.search(rig.series.id, [rig.series.versions.hd.id]);
    expect(rig.added).toEqual([pack, single]);
  });

  test.each([
    ["it held the episodes, however it was rejected", [1, 2, 3], "language"],
    ["its files could not be read", [0], "not_upgrade"],
    ["it could not be opened", [], "incomplete_archive"],
  ])("the next pack is grabbed where %s", async (_, held, reason) => {
    const rig = await offered();
    await rejected(rig, held, reason);
    expect(rig.added).toEqual([pack, other]);
  });

  test("an episode that had not aired at the Grab is not held against packs", async () => {
    const rig = await offered();
    rig.store.db.run("UPDATE grabs SET created_at = 0");
    await rejected(rig, [1]);
    expect(rig.added).toEqual([pack, other]);
  });
});

test("next to a pack, a single episode is planned for one the pack does not hold", () => {
  const of = (guid: string, series: object) => ({
    guid,
    indexerId: 1,
    parsed: { series: { season: 1, ...series } } as ParsedRelease,
    classKnown: true,
    verdicts: { hd: { accepted: true, score: 0, rejections: [] } } as never,
    publishedAt: 0,
    size: 1,
    indexerPriority: 1,
  });
  const plans = decide({
    versions: [
      {
        resolution: "hd",
        units: [
          { season: 1, episode: 1, held: null },
          { season: 1, episode: 2, held: null, notInPacks: true },
        ],
      },
    ],
    candidates: [
      of("pack", { fullSeason: true }),
      of("one", { episodes: [1] }),
      of("two", { episodes: [2] }),
    ],
    seasonsFinished: new Set([1]),
  });
  expect(plans.map((p) => p.candidate.guid)).toEqual(["pack", "two"]);
});

describe("a Release found by ID that names the Series only by another name", () => {
  const rejections = async (name: string, alias: string) => {
    const rig = await breakingBad();
    rig.store.db.run(
      "INSERT INTO title_aliases (title_id, alias) VALUES (?, ?)",
      [rig.series.id, alias],
    );
    rig.fake.releases = [rig.tv(name, "1")];
    const { items } = await rig.acquire.releases(rig.series.id, "hd", {
      season: 1,
    });
    return items.map((i) => i.rejections);
  };

  test.each([
    "Dandelion.S01.1080p.NF.WEB-DL.DDP5.1.H.264-GRP",
    "Dandelion.2010.S01.1080p.NF.WEB-DL.H.264-GRP",
  ])(
    "is another show when the name has nothing in common: %s",
    async (name) => {
      expect(await rejections(name, "Dandelion")).toEqual([["alias_only"]]);
    },
  );

  test.each([
    ["Dandelion.2008.S01.1080p.WEB-DL.H264-GRP", "Dandelion"],
    ["Breaking.S01.1080p.WEB-DL.H264-GRP", "Breaking"],
  ])(
    "is taken with the Series' year or a shared word: %s",
    async (name, alias) => {
      expect(await rejections(name, alias)).toEqual([[]]);
    },
  );
});
