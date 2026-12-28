import { describe, expect, test } from "bun:test";
import { movieRelease, startAcquire } from "./rig.ts";

// Made French here: under hd-primary (English), a French-only Release is offered and not grabbed.
const french = "Paddington.2014.FRENCH.1080p.BluRay.x264-GRP";

async function offered() {
  const rig = await startAcquire();
  const movie = await rig.add("movie", 116149);
  rig.store.db.run("UPDATE titles SET original_language = 'fr'");
  rig.fake.releases = [movieRelease(french)];
  await rig.acquire.search(movie.id, [movie.versions.hd.id]);
  return { ...rig, movie, version: movie.versions.hd.id as number };
}

describe("Original Offers", () => {
  test("keeps a Release in the Original Language only, and grabs it when accepted", async () => {
    const { acquire, added, version, call, movie, job } = await offered();
    expect(added).toEqual([]);
    expect(acquire.offers.list()).toMatchObject([
      {
        versionId: version,
        hasPoster: true,
        dismissed: false,
        releases: [{ row: { release_name: french } }],
      },
    ]);
    expect(
      (await call("GET", `/titles/${movie.id}`)).body.versions.hd.last_search,
    ).toMatchObject({ releases: 1, outcome: "nothing_fit", upgrade: false });

    expect(await job(() => acquire.offers.accept(version))).toMatchObject({
      failed: 0,
    });
    expect(added).toEqual([french]);
    expect(acquire.offers.list()).toEqual([]);
  });

  test("stays dismissed", async () => {
    const { acquire, version, movie } = await offered();
    expect(acquire.offers.dismiss(version)).toBe(true);
    await acquire.search(movie.id, [version]);
    expect(acquire.offers.list()).toMatchObject([{ dismissed: true }]);
  });
});
