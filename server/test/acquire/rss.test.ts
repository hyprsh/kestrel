import { describe, expect, test } from "bun:test";
import { release } from "../fakes.ts";
import { bluray, movieRelease, startAcquire, web } from "./rig.ts";

describe("the RSS sweep", () => {
  test("grabs the best Release of a monitored Title once, by ID or by name", async () => {
    const { fake, loop, add, added, grabs } = await startAcquire();
    await add("movie", 116149);
    fake.releases = [
      movieRelease(web),
      movieRelease(bluray),
      movieRelease("Another.Film.2014.1080p.BluRay.x264-GRP", { imdbId: "" }),
    ];

    await loop("rss");
    await loop("rss");

    expect(added).toEqual([bluray]);
    expect(grabs()).toMatchObject([{ release_name: bluray }]);
  });

  test("takes a monitored episode from the feed", async () => {
    const { fake, loop, add, added } = await startAcquire();
    await add("series", 1396);
    const name = "Breaking.Bad.S01E01.1080p.WEB-DL.H264-GRP";
    fake.releases = [
      release(name, { categories: [5040], size: 4 * 1024 ** 3 }),
    ];

    await loop("rss");

    expect(added).toEqual([name]);
  });

  test("grabs nothing for a Title that is not monitored", async () => {
    const { fake, loop, add, added, call } = await startAcquire();
    const movie = await add("movie", 116149);
    await call("PATCH", `/titles/${movie.id}`, { monitored: false });
    fake.releases = [movieRelease(bluray)];

    await loop("rss");

    expect(added).toEqual([]);
  });
});
