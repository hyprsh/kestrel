import { describe, expect, test } from "bun:test";
import { searchTitles } from "../../src/acquire/names.ts";
import { release } from "../fakes.ts";
import { bluray, movieRelease, startAcquire, web } from "./rig.ts";

const item = () => ({
  clientId: "job-1",
  name: "",
  category: "",
  phase: "downloading" as const,
  failure: null,
  outputPath: "",
  canRemove: true,
  bytesTotal: 10,
  bytesLeft: 5,
  etaMs: 0,
  bytesPerSecond: 0,
  message: "",
});

describe("what a Release names", () => {
  test("a Series with its year in the name is matched by name", async () => {
    const { fake, loop, add, added } = await startAcquire();
    await add("series", 1396);
    const name = "Breaking.Bad.2008.S01E01.1080p.WEB-DL.H264-GRP";
    fake.releases = [
      release(name, { categories: [5040], size: 4 * 1024 ** 3 }),
    ];

    await loop("rss");

    expect(added).toEqual([name]);
  });

  test("only Latin letters lose their marks in a text search", () => {
    expect(searchTitles("Amélie")).toEqual(["Amélie", "Amelie"]);
    expect(searchTitles("ゴジラ", "기생충")).toEqual(["ゴジラ", "기생충"]);
  });
});

describe("canceling", () => {
  test("a cancel that blocklists asks the indexers when the last search has nothing else", async () => {
    const { fake, acquire, add, added, job } = await startAcquire();
    const movie = await add("movie", 116149);
    fake.releases = [movieRelease(web)];
    await acquire.search(movie.id, [movie.versions.hd.id]);
    fake.releases = [movieRelease(web), movieRelease(bluray)];

    await job(() => acquire.cancel(1, true));
    for (let i = 0; i < 100 && added.length < 2; i++) await Bun.sleep(10);
    await acquire.stop();

    expect(added).toEqual([web, bluray]);
  });

  test("a cancel the download client cannot take blocklists nothing", async () => {
    const { fake, acquire, add, job, client, store } = await startAcquire();
    const movie = await add("movie", 116149);
    fake.releases = [movieRelease(web)];
    await acquire.search(movie.id, [movie.versions.hd.id]);
    client.fail = true;

    await expect(job(() => acquire.cancel(1, true))).rejects.toThrow();

    expect(store.db.query("SELECT count(*) AS n FROM blocklist").get()).toEqual(
      { n: 0 },
    );
  });
});

describe("stuck downloads", () => {
  test("a paused job shows in Needs attention at once", async () => {
    const { fake, acquire, add, client, loop } = await startAcquire();
    const movie = await add("movie", 116149);
    fake.releases = [movieRelease(web)];
    await acquire.search(movie.id, [movie.versions.hd.id]);
    client.items = [{ ...item(), phase: "paused" }];

    await loop("downloads");

    expect(acquire.active()).toMatchObject([{ stuck: { reason: "paused" } }]);
  });
});
