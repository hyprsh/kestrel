import { describe, expect, test } from "bun:test";
import { withTrigger } from "../../src/history/trigger.ts";
import { fakeIndexer, indexerRig, release } from "../fakes.ts";

function rigWith(gap?: number) {
  const rig = indexerRig();
  const id = rig.add(gap === undefined ? {} : { search_gap_seconds: gap });
  rig.fake.releases = [release("Paddington.2014", { imdbId: "tt1109624" })];
  const gapOf = () => rig.indexers.status(id, 0, 0, (gap ?? 2) * 1000);
  return Object.assign(rig, { id, gapOf });
}

describe("the gap between requests", () => {
  test("is kept from one search to the next, not after a quiet spell", async () => {
    const t = rigWith(2);
    await t.search();
    await t.search();
    expect(t.naps).toEqual([2000]);
    t.clock.advance(60_000);
    await t.search();
    expect(t.naps).toEqual([2000]);
  });

  test.each([
    [10, 5000],
    [2, 1000],
    [1, 1000],
  ])("a manual search waits half of %i s, at least 1 s", async (gap, want) => {
    const t = rigWith(gap);
    await t.search({ manual: true });
    await t.search({ manual: true });
    expect(t.naps).toEqual([want]);
  });

  test("none with 0, 2 s without the setting", async () => {
    const none = rigWith(0);
    await none.search();
    await none.search({ manual: true });
    expect(none.naps).toEqual([]);
    const unset = rigWith();
    await unset.search();
    await unset.search();
    expect(unset.naps).toEqual([2000]);
  });

  test("a sweep waits 10 s without a budget, or longer when the gap is", async () => {
    const t = rigWith(2);
    await t.search({ sweep: true });
    await t.search({ sweep: true });
    expect(t.naps).toEqual([10_000]);
    const wide = rigWith(30);
    await wide.search({ sweep: true });
    await wide.search({ sweep: true });
    expect(wide.naps).toEqual([30_000]);
  });

  test("the feed keeps none", async () => {
    const t = rigWith(5);
    await t.search();
    await t.indexers.rss();
    await t.indexers.rss();
    expect(t.naps).toEqual([]);
  });

  test("concurrent searches queue, and status shows the wait", async () => {
    const t = rigWith(2);
    const release = Promise.withResolvers<void>();
    t.sleep = (ms) => {
      t.naps.push(ms);
      return release.promise;
    };
    const all = [t.search(), t.search(), t.search()];
    await Bun.sleep(1);
    expect(t.naps.sort((a, b) => a - b)).toEqual([2000, 4000]);
    expect(t.gapOf().waitUntil).toBe(t.clock.now + 4000);
    release.resolve();
    await Promise.all(all);
  });

  test("widens while answers are slow and narrows again", async () => {
    const t = rigWith(2);
    const takes = async (ms: number) => {
      t.fake.before = async () => void t.clock.advance(ms);
      await t.search();
      return t.gapOf();
    };
    for (let i = 0; i < 4; i++) await takes(1000);
    expect(t.gapOf()).toMatchObject({ gapMs: 2000, widened: false });
    expect((await takes(4000)).gapMs).toBe(2000); // slow against 1 s, but under 5 s
    for (const want of [4000, 8000, 16_000, 30_000, 30_000])
      expect(await takes(8000)).toMatchObject({ gapMs: want, widened: true });
    for (let i = 0; i < 6; i++) await takes(1000);
    expect(t.gapOf()).toMatchObject({ gapMs: 2000, widened: false });
  });
});

describe("an indexer that ignores the season", () => {
  const episodes = ["1", "2"].flatMap((season) =>
    [1, 2, 3].map((e) =>
      release(`Show.S0${season}E0${e}`, {
        tvdbId: 81189,
        season,
        categories: [5040],
      }),
    ),
  );
  const season = (
    t: ReturnType<typeof rigWith>,
    n: number,
    extra: { episode?: string; manual?: boolean } = {},
  ) =>
    t.indexers.search(
      { media: "tv", tvdbId: 81189, season: String(n), episode: extra.episode },
      { manual: extra.manual },
    );

  test("is asked once for the whole Series after two identical answers", async () => {
    const t = rigWith(0);
    t.fake.releases = episodes;
    t.fake.ignoreSeason = true;
    expect((await season(t, 1)).releases).toHaveLength(6);
    expect(t.indexers.ignoresSeason(t.id)).toBe(false);
    await season(t, 2);
    expect(t.indexers.ignoresSeason(t.id)).toBe(true);

    let before = t.fake.asked.length;
    expect((await season(t, 3)).releases).toHaveLength(6);
    expect(t.fake.asked.slice(before)).toMatchObject([{ season: undefined }]);
    before = t.fake.asked.length;
    await season(t, 4);
    await season(t, 4, { episode: "2" });
    expect(t.fake.asked).toHaveLength(before);
    t.clock.advance(10 * 60_000);
    await season(t, 5);
    expect(t.fake.asked).toHaveLength(before + 1);
    await season(t, 5, { manual: true }); // wants a fresh answer
    expect(t.fake.asked).toHaveLength(before + 2);
  });

  test("one that heeds it is asked per season", async () => {
    const t = rigWith(0);
    t.fake.releases = episodes;
    for (const n of [1, 2, 1]) await season(t, n);
    expect(t.indexers.ignoresSeason(t.id)).toBe(false);
    expect(t.fake.asked.every((q) => q.season)).toBe(true);
  });
});

describe("the Log", () => {
  const sweep = { kind: "sweep" as const, actor: null, via: null };

  test("hears of a pause once, and of its end once", async () => {
    const t = rigWith(0);
    await withTrigger(
      { kind: "person", actor: "navi", via: "search" },
      async () => {
        await t.search();
        t.fake.spent.set("search", 20 * 60_000);
        await t.search();
        t.fake.spent.clear();
        for (let i = 0; i < 5; i++) await t.search();
      },
    );
    expect(t.events()).toMatchObject([
      { kind: "indexer_paused", trigger: { kind: "person", actor: "navi" } },
    ]);
    expect(t.events()[0]!.reason).toContain("10:20 UTC");
    t.clock.advance(21 * 60_000);
    await withTrigger({ kind: "rss", actor: null, via: null }, () =>
      t.search(),
    );
    expect(t.events()[1]).toMatchObject({
      kind: "indexer_recovered",
      trigger: { kind: "rss" },
    });
    expect(t.events()[1]!.reason).toContain("pause ended");
  });

  test("hears of the sweep stop, and of the next day", async () => {
    const t = indexerRig([fakeIndexer()]);
    t.add({ api_requests_per_day: 10, search_gap_seconds: 0 });
    await withTrigger(sweep, async () => {
      for (let i = 0; i < 12; i++) await t.search({ sweep: true });
    });
    expect(t.events()).toMatchObject([
      { kind: "indexer_sweep_stopped", trigger: sweep },
    ]);
    expect(t.events()[0]!.reason).toContain("8 of 10");
    t.clock.advance(24 * 3_600_000);
    withTrigger(sweep, () => t.indexers.canSweep());
    expect(t.events()[1]).toMatchObject({ kind: "indexer_recovered" });
  });

  test("hears of a back-off, and of a changed connection ending it", async () => {
    const t = rigWith(0);
    t.instances.update(t.id, { config: { api_key: "wrong" } });
    await t.search();
    expect(t.events()).toEqual([]);
    await t.search();
    await t.search();
    expect(t.events()).toMatchObject([{ kind: "indexer_backed_off" }]);
    expect(t.events()[0]!.reason).toContain("failure 2 in a row");
    t.instances.update(t.id, { config: { api_key: "k" } });
    await t.search();
    expect(t.events()[1]!.reason).toContain("settings were changed");
  });

  test("hears of slow answers once", async () => {
    const t = rigWith(2);
    const searches = async (n: number, ms: number) => {
      t.fake.before = async () => void t.clock.advance(ms);
      for (let i = 0; i < n; i++) await t.search();
    };
    await searches(3, 0);
    await searches(2, 20_000);
    expect(t.events()).toMatchObject([{ kind: "indexer_slow" }]);
    await searches(8, 1000);
    expect(t.events().map((e) => e.kind)).toEqual([
      "indexer_slow",
      "indexer_recovered",
    ]);
  });
});
