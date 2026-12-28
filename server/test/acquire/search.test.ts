import { describe, expect, test } from "bun:test";
import { release } from "../fakes.ts";
import { bluray, movieRelease, startAcquire, uhd, web } from "./rig.ts";

describe("the automatic search", () => {
  test("grabs the best Release once, and nothing while it is on its way", async () => {
    const { fake, acquire, add, added, grabs } = await startAcquire();
    const movie = await add("movie", 116149);
    fake.releases = [
      movieRelease(web),
      movieRelease(bluray),
      movieRelease(uhd),
      movieRelease("Another.Film.2014.1080p.BluRay.x264-GRP", { imdbId: "" }),
    ];

    const first = await acquire.search(movie.id, [movie.versions.hd.id]);
    expect(first.errors).toEqual([]);
    expect(first.grabbed.map((g) => g.releaseName)).toEqual([bluray]);
    expect(added).toEqual([bluray]);
    expect(grabs()).toMatchObject([
      { release_name: bluray, state: "sent", covers_wanted: 1, is_upgrade: 0 },
    ]);

    const again = await acquire.search(movie.id, [movie.versions.hd.id]);
    expect(again).toMatchObject({ asked: false, grabbed: [] });
  });

  test("grabs nothing while Grabs are paused", async () => {
    const { fake, acquire, add, added, switches } = await startAcquire();
    const movie = await add("movie", 116149);
    fake.releases = [movieRelease(bluray)];
    switches.paused = true;
    expect(
      (await acquire.search(movie.id, [movie.versions.hd.id])).entries,
    ).toHaveLength(1);
    expect(added).toEqual([]);
  });

  test("asks the next priority only when the first has nothing to grab", async () => {
    const { fakes, acquire, add, added } = await startAcquire([1, 2]);
    const movie = await add("movie", 116149);
    fakes[0]!.releases = [movieRelease(uhd)];
    fakes[1]!.releases = [movieRelease(web)];
    await acquire.search(movie.id, [movie.versions.hd.id]);
    expect(added).toEqual([web]);

    const other = await startAcquire([1, 2]);
    const same = await other.add("movie", 116149);
    other.fakes[0]!.releases = [movieRelease(bluray)];
    await other.acquire.search(same.id, [same.versions.hd.id]);
    expect(other.fakes[1]!.asked).toEqual([]);
  });

  test("takes the next best Release after an Import is rejected, without asking again", async () => {
    const { fake, acquire, add, added, grabs, store } = await startAcquire();
    const movie = await add("movie", 116149);
    fake.releases = [movieRelease(bluray), movieRelease(web)];
    await acquire.search(movie.id, [movie.versions.hd.id]);
    const asked = fake.asked.length;

    await acquire.recordImport(1, false, {
      status: "rejected",
      reason: "language",
    });
    await acquire.stop();

    expect(added).toEqual([bluray, web]);
    expect(grabs()).toMatchObject([{ state: "failed" }, { state: "sent" }]);
    expect(fake.asked).toHaveLength(asked);
    expect(
      store.db
        .query("SELECT reason FROM events WHERE kind = 'grab' ORDER BY id DESC")
        .get(),
    ).toMatchObject({ reason: expect.stringContaining("rejected") });
  });

  test("takes a season pack for a finished season, and single episodes where there is none", async () => {
    const { fake, acquire, add, added, store } = await startAcquire();
    const series = await add("series", 1396);
    const tv = (name: string, season: string, episode: string) =>
      release(name, {
        tvdbId: series.tvdb_id,
        season,
        episode,
        categories: [5040],
        size: 4 * 1024 ** 3,
      });
    fake.releases = [
      tv("Breaking.Bad.S01.1080p.WEB-DL.H264-GRP", "1", ""),
      tv("Breaking.Bad.S01E01.1080p.WEB-DL.H264-GRP", "1", "1"),
      tv("Breaking.Bad.S02E02.1080p.WEB-DL.H264-GRP", "2", "2"),
    ];

    const out = await acquire.search(series.id, [series.versions.hd.id]);

    expect(out.errors).toEqual([]);
    expect(added.sort()).toEqual([
      "Breaking.Bad.S01.1080p.WEB-DL.H264-GRP",
      "Breaking.Bad.S02E02.1080p.WEB-DL.H264-GRP",
    ]);
    const covered = store.db
      .query<{ season: number; n: number }, []>(
        "SELECT e.season, count(*) AS n FROM grab_episodes ge JOIN episodes e ON e.id = ge.episode_id GROUP BY e.season ORDER BY 1",
      )
      .all();
    expect(covered).toEqual([
      { season: 1, n: 3 },
      { season: 2, n: 1 },
    ]);
  });
});

describe("by hand", () => {
  test("lists every Release with why it is refused, and grabs one despite that when told to", async () => {
    const { fake, acquire, add, added } = await startAcquire();
    const movie = await add("movie", 116149);
    const telesync = "Paddington.2014.1080p.TELESYNC.x264-GRP";
    fake.releases = [
      movieRelease(telesync),
      movieRelease(bluray),
      movieRelease(uhd),
    ];

    const { items } = await acquire.releases(movie.id, "hd");
    expect(items[0]).toMatchObject({
      entry: { release: { title: bluray } },
      fits: "this_version",
      rejections: [],
    });
    expect(
      Object.fromEntries(
        items.slice(1).map((i) => [i.entry.release.title, i.fits]),
      ),
    ).toEqual({ [uhd]: "other_version", [telesync]: "this_version" });
    const id = (name: string) =>
      items.find((i) => i.entry.release.title === name)!.entry.id;

    await expect(acquire.grab(movie.id, "hd", id(telesync))).rejects.toThrow(
      "release rejected",
    );
    await expect(acquire.grab(movie.id, "hd", id(uhd), true)).rejects.toThrow(
      "other_resolution",
    );
    await acquire.grab(movie.id, "hd", id(telesync), true);
    await expect(
      acquire.grab(movie.id, "hd", id(telesync), true),
    ).rejects.toThrow("already grabbed");
    expect(added).toEqual([telesync]);
    await expect(acquire.grab(movie.id, "hd", "nothing")).rejects.toThrow(
      "no longer in the search results",
    );
  });

  test("an episode left out of UHD is turned on by grabbing it, and no unlisted one is added for UHD", async () => {
    const { fake, acquire, add, store, call } = await startAcquire();
    const series = await add("series", 1396, {
      versions: { uhd: "4k-primary" },
    });
    store.db.run("UPDATE episodes SET uhd = 0");
    store.db.run("UPDATE titles SET uhd_new_episodes = 0");
    const tv = (name: string, season: string, episode: string) =>
      release(name, {
        tvdbId: series.tvdb_id,
        season,
        episode,
        categories: [5040],
        size: 8 * 1024 ** 3,
      });
    fake.releases = [
      tv("Breaking.Bad.S01E01.2160p.WEB-DL.DDP5.1.HEVC-GRP", "1", "1"),
      tv("Breaking.Bad.S02E04.2160p.WEB-DL.DDP5.1.HEVC-GRP", "2", "4"),
    ];
    const { items } = await acquire.releases(series.id, "uhd", { season: 1 });

    await acquire.grab(
      series.id,
      "uhd",
      items.find((i) => i.entry.release.title.includes("S01E01"))!.entry.id,
      true,
    );
    const on = () =>
      store.db.query("SELECT season, number FROM episodes WHERE uhd = 1").all();
    expect(on()).toEqual([{ season: 1, number: 1 }]);

    await acquire.search(series.id, [
      (await call("GET", `/titles/${series.id}`)).body.versions.uhd.id,
    ]);
    expect(
      store.db
        .query(
          "SELECT count(*) AS n FROM episodes WHERE placeholder_at IS NOT NULL",
        )
        .get(),
    ).toEqual({ n: 0 });
  });
});

test("an episode a running Grab covers is not Wanted for the steps of a failed one", async () => {
  const { add, fake, acquire, store } = await startAcquire();
  const series = await add("series", 1396);
  const version = series.versions.hd.id;
  fake.releases = [
    release("Breaking.Bad.S01E01.1080p.WEB-DL.H264-GRP", {
      tvdbId: series.tvdb_id,
      season: "1",
      episode: "1",
      categories: [5040],
      size: 4 * 1024 ** 3,
    }),
  ];
  await acquire.search(series.id, [version]);
  const { id } = store.db
    .query<{ id: number }, []>("SELECT id FROM grabs")
    .get()!;
  expect(acquire.stillWanted(series.id, version, id)).toBeFalse();
  store.db.run("UPDATE grabs SET state = 'failed'");
  expect(acquire.stillWanted(series.id, version, id)).toBeTrue();
});
