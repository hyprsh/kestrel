import { describe, expect, test } from "bun:test";
import { NoSuchIndexer } from "../../src/indexers/indexers.ts";
import { fakeIndexer, indexerRig, release } from "../fakes.ts";

const paddington = release("Paddington.2014.1080p.BluRay.x264-GRP", {
  imdbId: "tt1109624",
});

function two() {
  const a = fakeIndexer("a");
  const b = fakeIndexer("b");
  const rig = indexerRig([a, b]);
  const idA = rig.add({}, { pluginId: "a", name: "Alpha", priority: 1 });
  const idB = rig.add({}, { pluginId: "b", name: "Beta", priority: 2 });
  return { rig, a, b, idA, idB };
}

const rows = (rig: ReturnType<typeof indexerRig>) =>
  rig.store.db
    .query<
      { indexer_name: string; ok: number; fit: number; releases: number },
      []
    >(
      "SELECT indexer_name, ok, fit, releases FROM indexer_searches ORDER BY indexer_name",
    )
    .all();

describe("search", () => {
  test("asks every enabled indexer and says where each release came from", async () => {
    const { rig, a, b, idA, idB } = two();
    a.releases = [paddington];
    b.releases = [
      release("Paddington.2014.2160p.WEB-DL.x265-OTHER", {
        imdbId: "tt1109624",
      }),
      release("Other.2014", { imdbId: "tt0000001" }),
    ];
    const result = await rig.search();
    expect(result.failures).toEqual([]);
    expect(
      result.releases.map((r) => [
        r.indexerId,
        r.indexerName,
        r.indexerPriority,
        r.byId,
      ]),
    ).toEqual([
      [idA, "Alpha", 1, true],
      [idB, "Beta", 2, true],
    ]);
  });

  test("runs one lane per indexer, side by side", async () => {
    const { rig, a, b } = two();
    let waiting = 0;
    const both = Promise.withResolvers<void>();
    a.before = b.before = () => {
      if (++waiting === 2) both.resolve();
      return both.promise;
    };
    await rig.search();
    expect(waiting).toBe(2);
  });

  test("a failing indexer is reported and the others still answer", async () => {
    const { rig, a, b, idB } = two();
    a.releases = [paddington];
    b.spent.set("search", 90_000);
    const result = await rig.search();
    expect(result.releases).toHaveLength(1);
    expect(result.failures).toEqual([
      {
        indexerId: idB,
        indexerName: "Beta",
        code: "rate_limited",
        message: "limit reached",
        retryAfterMs: 90_000,
        limit: "search",
      },
    ]);
  });

  test("a group asks only its priority, and the feed every indexer", async () => {
    const { rig, a, b } = two();
    expect(rig.indexers.priorities()).toEqual([1, 2]);
    await rig.indexers.searchGroup({ media: "movie", imdbId: "tt1" }, 2);
    expect([a.asked.length, b.asked.length]).toEqual([0, 1]);
    await rig.indexers.rss();
    expect(a.asked.map((q) => [q.mode, q.media])).toEqual([
      ["rss", "movie"],
      ["rss", "tv"],
    ]);
  });

  test("falls back to the titles as text when the ID search finds nothing, and reports a release once", async () => {
    const rig = indexerRig();
    rig.add();
    rig.fake.releases = [release("Paddington.2014.1080p.BluRay.x264-GRP")];
    const result = await rig.indexers.search({
      media: "movie",
      imdbId: "tt1109624",
      titles: ["Paddington", " Paddington ", "Paddington  2014"],
      year: 2014,
    });
    expect(result.releases).toMatchObject([{ byId: false }]);
    expect(rig.fake.asked.map((q) => q.text)).toEqual([
      undefined,
      "Paddington 2014",
      "Paddington 2014 2014",
    ]);
  });

  test("pages through everything", async () => {
    const rig = indexerRig();
    rig.add();
    rig.fake.releases = Array.from({ length: 250 }, (_, i) =>
      release(`Paddington.${i}`, { imdbId: "tt1109624" }),
    );
    expect((await rig.search()).releases).toHaveLength(250);
    expect(rig.fake.asked.map((q) => q.offset)).toEqual([0, 100, 200]);
  });

  test("keeps caps across searches", async () => {
    const rig = indexerRig();
    rig.add();
    for (let i = 0; i < 3; i++) await rig.search();
    expect(rig.fake.capsCalls).toBe(1);
    rig.clock.advance(8 * 24 * 3_600_000);
    await rig.search();
    expect(rig.fake.capsCalls).toBe(2);
  });

  test("records each indexer as checked, but not a rate limit", async () => {
    const { rig, b, idA, idB } = two();
    b.spent.set("search", 1000);
    await rig.search();
    expect(rig.instances.get(idA).lastCheck).toMatchObject({ ok: true });
    expect(rig.instances.get(idB).lastCheck).toBeNull();
  });

  test("a cancelled search says it did not finish and records nothing", async () => {
    const rig = indexerRig();
    rig.add();
    const abort = new AbortController();
    rig.fake.before = async () => {
      abort.abort();
      abort.signal.throwIfAborted();
    };
    const result = await rig.search({ signal: abort.signal });
    expect(result.failures).toMatchObject([
      { code: "unavailable", message: "did not finish in time" },
    ]);
    expect(rows(rig)).toEqual([]);
  });

  test("fetches the NZB from the named indexer", async () => {
    const rig = indexerRig();
    const id = rig.add();
    rig.fake.releases = [paddington];
    expect(
      new TextDecoder().decode(
        await rig.indexers.fetch(id, paddington.downloadUrl),
      ),
    ).toBe("<nzb/>");
    await expect(rig.indexers.fetch(999, "x")).rejects.toBeInstanceOf(
      NoSuchIndexer,
    );
  });
});

describe("the record of searches", () => {
  test("keeps each lane, and marks the ones that fit", async () => {
    const { rig, a, b, idA } = two();
    a.releases = [paddington];
    b.before = async () => {
      throw new Error("boom");
    };
    const result = await rig.search();
    expect(rows(rig)).toEqual([
      { indexer_name: "Alpha", ok: 1, fit: 0, releases: 1 },
      { indexer_name: "Beta", ok: 0, fit: 0, releases: 0 },
    ]);
    rig.indexers.markFit(result.searches, new Set([idA]));
    expect(rows(rig).map((r) => r.fit)).toEqual([1, 0]);
  });

  test("leaves out the feed and lanes that were paused, and prunes old rows", async () => {
    const { rig, b } = two();
    b.spent.set("search", 60_000);
    await rig.indexers.rss();
    expect(rows(rig)).toEqual([]);
    await rig.search();
    expect(rows(rig).map((r) => r.indexer_name)).toEqual(["Alpha"]);
    b.spent.clear();
    rig.clock.advance(200 * 24 * 3_600_000);
    await rig.search();
    expect(rows(rig).map((r) => r.indexer_name)).toEqual(["Alpha", "Beta"]);
  });
});
