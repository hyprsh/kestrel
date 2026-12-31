// The manual search: its deadline, what it answers again without the indexers, and searching for chosen episodes.
import { describe, expect, test } from "bun:test";
import { reuseMs } from "../../src/acquire/search.ts";
import { release } from "../fakes.ts";
import { bluray, movieRelease, startAcquire, web } from "./rig.ts";

type Rig = Awaited<ReturnType<typeof startAcquire>>;
type Found = Awaited<ReturnType<Rig["acquire"]["releases"]>>;

const names = ({ items }: Found) => items.map((i) => i.entry.release.title);

const tv = (name: string, season: string) =>
  release(name, {
    tvdbId: 81189,
    season,
    categories: [5040],
    size: 4 * 1024 ** 3,
  });
const episode = (code: string) => `Breaking.Bad.${code}.1080p.WEB-DL.H264-GRP`;

describe("the deadline", () => {
  /** Two indexers, the second of which is still silent when the deadline comes. */
  async function cutOff() {
    let deadline = new AbortController();
    const others = Promise.withResolvers<void>();
    const rig = await startAcquire([1, 1], {
      manualDeadline: () => (deadline = new AbortController()).signal,
    });
    const silent = rig.fakes[1]!;
    silent.before = async () => {
      await others.promise;
      deadline.abort();
      deadline.signal.throwIfAborted();
    };
    return { ...rig, silent, comes: others.resolve };
  }

  test("answers with what came in and names the indexer that did not finish, without holding it against it", async () => {
    const { acquire, add, fake, silent, store, comes } = await cutOff();
    fake.before = async () => void setTimeout(comes);
    const movie = await add("movie", 116149);
    fake.releases = [movieRelease(bluray)];
    const found = await acquire.releases(movie.id, "hd");
    expect(names(found)).toEqual([bluray]);
    expect(found.failures).toMatchObject([
      { indexerName: "Indexer 1", message: "did not finish in time" },
    ]);
    expect(found.indexersAsked).toBe(2);
    expect(
      store.db.query("SELECT indexer_name, ok FROM indexer_searches").all(),
    ).toEqual([{ indexer_name: "Indexer 0", ok: 1 }]);
    expect(
      store.db
        .query("SELECT kind FROM events WHERE kind LIKE 'indexer_%'")
        .all(),
    ).toEqual([]);

    // Twice in a row would back off an indexer that failed; this one is asked every time, and nothing is reused.
    for (const times of [2, 3]) {
      await acquire.releases(movie.id, "hd");
      expect([fake.asked.length, silent.asked.length]).toEqual([times, times]);
    }
  });

  test("lets the others go through every season, and asks an unfinished one no more", async () => {
    const { acquire, add, fake, silent, comes } = await cutOff();
    const series = await add("series", 1396);
    const each = [1, 2].map((n) => tv(episode(`S0${n}E01`), `${n}`));
    fake.releases = each;
    fake.before = async () => {
      if (fake.asked.at(-1)!.season === "2") setTimeout(comes);
    };
    const found = await acquire.releases(series.id, "hd");
    expect(names(found).sort()).toEqual(each.map((r) => r.title));
    expect([fake.asked.length, silent.asked.length]).toEqual([3, 1]);
    expect(found.failures.map((f) => f.indexerName)).toEqual(["Indexer 1"]);
  });
});

test("only the indexers a request went to are counted", async () => {
  const { acquire, add, fakes } = await startAcquire([1, 1]);
  const movie = await add("movie", 116149);
  fakes[1]!.spent.set("search", 60_000);
  expect((await acquire.releases(movie.id, "hd")).indexersAsked).toBe(2);
  const found = await acquire.releases(movie.id, "hd");
  expect(found.indexersAsked).toBe(1);
  expect(found.failures).toMatchObject([{ indexerName: "Indexer 1" }]);
});

describe("the same search again", () => {
  async function searched() {
    const clock = { now: Date.now() };
    const rig = await startAcquire([1], { now: () => clock.now });
    const movie = await rig.add("movie", 116149);
    rig.fake.releases = [movieRelease(bluray), movieRelease(web)];
    const search = (fresh = false) =>
      rig.acquire.releases(movie.id, "hd", {}, { fresh });
    const first = await search();
    return { ...rig, clock, movie, search, first };
  }

  test("is answered from what was found, until a moment has passed or it is asked for afresh", async () => {
    const { search, first, fake, clock } = await searched();
    clock.now += reuseMs - 1;
    const again = await search();
    expect(names(again)).toEqual(names(first));
    expect(again).toMatchObject({
      searchedAt: first.searchedAt,
      indexersAsked: 1,
    });
    expect(fake.asked).toHaveLength(1);
    clock.now += 1;
    await search();
    expect(fake.asked).toHaveLength(2);
    await search(true);
    expect(fake.asked).toHaveLength(3);
  });

  test("shows a Release blocklisted meanwhile as such, and can grab what it lists", async () => {
    const { search, first, fake, acquire, movie, added, job } =
      await searched();
    const id = (found: Found, name: string) =>
      found.items.find((i) => i.entry.release.title === name)!.entry.id;
    job(() =>
      acquire.blockRelease(movie.versions.hd.id, id(first, bluray), "test"),
    );
    const again = await search();
    expect(
      Object.fromEntries(
        again.items.map((i) => [i.entry.release.title, i.rejections]),
      ),
    ).toEqual({ [web]: [], [bluray]: ["blocklisted"] });
    await acquire.grab(movie.id, "hd", id(again, web));
    expect(added).toEqual([web]);
    expect(fake.asked).toHaveLength(1);
  });

  test("is scored by the Profile the Version has now, and knows a Version added since", async () => {
    const { search, fake, acquire, movie, call } = await searched();
    const sd = "Paddington.2014.480p.WEB-DL.H264-GRP";
    fake.releases = [movieRelease(sd)];
    expect((await search(true)).items[0]!.rejections).not.toEqual([]);
    await call("PUT", `/titles/${movie.id}/versions/hd`, {
      profile_key: "any-primary",
    });
    await call("PUT", `/titles/${movie.id}/versions/uhd`, {
      profile_key: "4k-primary",
    });
    expect((await search()).items[0]!.rejections).toEqual([]);
    const other = await acquire.releases(movie.id, "uhd");
    expect(names(other)).toEqual([sd]);
    expect(other.items[0]!.fits).toBe("other_version");
    expect(fake.asked).toHaveLength(2);
  });

  test("asks when an indexer was added or changed", async () => {
    const { search, fake, store } = await searched();
    store.db.run("UPDATE plugin_instances SET priority = 9 WHERE id > 1");
    await search();
    expect(fake.asked).toHaveLength(2);
  });
});

describe("chosen episodes", () => {
  test("lists what holds one of them, packs included, from one request for their season", async () => {
    const { acquire, add, fake, store } = await startAcquire();
    const series = await add("series", 1396);
    const idOf = (season: number, number: number) =>
      store.db
        .query<{ id: number }, [number, number]>(
          "SELECT id FROM episodes WHERE season = ? AND number = ?",
        )
        .get(season, number)!.id;
    fake.releases = [
      tv(episode("S01"), "1"),
      tv(episode("S01E01"), "1"),
      tv(episode("S01E02"), "1"),
      tv(episode("S01E03"), "1"),
      tv(episode("S02E01"), "2"),
    ];
    const search = (...episodeIds: number[]) =>
      acquire.releases(series.id, "hd", { episodeIds });
    expect(names(await search(idOf(1, 1), idOf(1, 3))).sort()).toEqual([
      episode("S01"),
      episode("S01E01"),
      episode("S01E03"),
    ]);
    expect(fake.asked.map((q) => [q.season, q.episode])).toEqual([
      ["1", undefined],
    ]);
    // Others of the season, and the season itself, are in the answer already.
    expect(names(await search(idOf(1, 2), idOf(1, 3))).sort()).toEqual([
      episode("S01"),
      episode("S01E02"),
      episode("S01E03"),
    ]);
    expect(
      names(await acquire.releases(series.id, "hd", { season: 1 })),
    ).toHaveLength(4);
    expect(fake.asked).toHaveLength(1);
    // Two seasons are one request each.
    expect(names(await search(idOf(1, 1), idOf(2, 1))).sort()).toEqual([
      episode("S01"),
      episode("S01E01"),
      episode("S02E01"),
    ]);
  });

  test("leaves out a pack of only later seasons", async () => {
    const { acquire, add, fake } = await startAcquire();
    const series = await add("series", 1396);
    const from = (seasons: string) =>
      `Breaking.Bad.${seasons}.1080p.WEB-DL.H264-GRP`;
    fake.releases = [tv(from("S01-S03"), "1"), tv(from("S02-S04"), "1")];
    const found = await acquire.releases(series.id, "hd", { season: 1 });
    expect(names(found)).toEqual([from("S01-S03")]);
  });

  test("leaves out what RSS matched to other episodes", async () => {
    const { acquire, add, fake, loop, switches } = await startAcquire();
    const series = await add("series", 1396);
    switches.paused = true;
    fake.releases = [tv(episode("S01E01"), "1"), tv(episode("S02E01"), "2")];
    await loop("rss");
    fake.releases = [];
    const found = await acquire.releases(series.id, "hd", { season: 1 });
    expect(names(found)).toEqual([episode("S01E01")]);
  });

  test("shows a Release only RSS found as blocklisted once it is", async () => {
    const { acquire, add, fake, loop, switches, job } = await startAcquire();
    const series = await add("series", 1396);
    switches.paused = true;
    fake.releases = [tv(episode("S01E01"), "1")];
    await loop("rss");
    fake.releases = [];
    const search = () => acquire.releases(series.id, "hd", { season: 1 });
    const [found] = (await search()).items;
    job(() =>
      acquire.blockRelease(series.versions.hd.id, found!.entry.id, "test"),
    );
    expect((await search()).items[0]!.rejections).toEqual(["blocklisted"]);
  });

  test("asks an indexer that ignores the season afresh for episodes of two seasons", async () => {
    const { acquire, add, fake, store } = await startAcquire();
    const series = await add("series", 1396);
    fake.ignoreSeason = true;
    fake.releases = ["S01E01", "S01E02", "S02E01"].map((c) =>
      tv(episode(c), "1"),
    );
    // The first search finds out that it does, the second has the whole Series kept for a while.
    for (const _ of [1, 2])
      await acquire.releases(series.id, "hd", {}, { fresh: true });
    const before = fake.asked.length;
    const episodeIds = store.db
      .query<{ id: number }, []>(
        "SELECT id FROM episodes WHERE number = 1 AND season IN (1, 2)",
      )
      .all()
      .map((e) => e.id);
    await acquire.releases(series.id, "hd", { episodeIds }, { fresh: true });
    expect(fake.asked.length).toBeGreaterThan(before);
  });
});
