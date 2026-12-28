import { describe, expect, test } from "bun:test";
import type { Item } from "../../src/plugins/download-client.ts";
import { bluray, movieRelease, startAcquire, web } from "./rig.ts";

const item = (
  clientId: string,
  phase: Item["phase"],
  more: Partial<Item> = {},
): Item => ({
  clientId,
  name: "",
  category: "movies",
  phase,
  failure: null,
  bytesTotal: 100,
  bytesLeft: 50,
  etaMs: 0,
  bytesPerSecond: 0,
  outputPath: "",
  canRemove: true,
  message: "",
  ...more,
});

async function grabbed() {
  const rig = await startAcquire();
  const movie = await rig.add("movie", 116149);
  rig.fake.releases = [movieRelease(bluray), movieRelease(web)];
  await rig.loop("search");
  const state = () =>
    rig.store.db
      .query<
        { release_name: string; state: string; failure: string | null },
        []
      >("SELECT release_name, state, failure FROM grabs ORDER BY id")
      .all();
  const blocklist = () =>
    rig.store.db
      .query<{ release_name: string }, []>("SELECT release_name FROM blocklist")
      .all();
  const search = () =>
    rig.store.db
      .query<
        { next_missing_at: number; fresh: number; retry_count: number },
        []
      >("SELECT * FROM search_state")
      .get()!;
  return { ...rig, movie, state, blocklist, search };
}

describe("the sweep", () => {
  test("searches a new Version at once and moves its next search out", async () => {
    const { added, loop, search, fake } = await grabbed();
    expect(added).toEqual([bluray]);
    expect(search().fresh).toBe(0);
    expect(search().next_missing_at).toBeGreaterThan(Date.now());
    const asked = fake.asked.length;
    await loop("search");
    expect(fake.asked).toHaveLength(asked);
  });
});

describe("following downloads", () => {
  test("moves a Grab along as the client works on it", async () => {
    const { acquire, client, loop, state } = await grabbed();
    client.items = [item("job-1", "downloading")];
    await loop("downloads");
    expect(state()).toMatchObject([{ state: "downloading" }]);
    expect(acquire.active()).toMatchObject([
      { live: { phase: "downloading", bytesLeft: 50 }, stuck: null },
    ]);
    client.items = [item("job-1", "completed")];
    await loop("downloads");
    expect(state()).toMatchObject([{ state: "completed" }]);
    expect(acquire.active()).toMatchObject([{ live: { phase: "importing" } }]);
  });

  test("a failed download is blocklisted and the next best Release grabbed", async () => {
    const { acquire, client, loop, state, blocklist, added } = await grabbed();
    client.items = [
      item("job-1", "failed", {
        failure: "failed",
        message: "missing articles",
      }),
    ];
    await loop("downloads");
    await acquire.stop();
    expect(state()).toMatchObject([
      { state: "failed", failure: "download_failed" },
      { release_name: web, state: "sent" },
    ]);
    expect(blocklist()).toEqual([{ release_name: bluray }]);
    expect(client.removed).toEqual(["job-1"]);
    expect(added).toEqual([bluray, web]);
  });

  test("a failure of the client's own is not held against the Release", async () => {
    const { acquire, client, loop, blocklist } = await grabbed();
    client.items = [
      item("job-1", "failed", { failure: "other", message: "disk full" }),
    ];
    await loop("downloads");
    await acquire.stop();
    expect(blocklist()).toEqual([]);
  });

  test("a job the client no longer has at startup is lost at once", async () => {
    const { acquire, loop, state, client } = await grabbed();
    await loop("downloads");
    await acquire.stop();
    expect(state()[0]).toMatchObject({ state: "failed", failure: "lost" });
    expect(client.removed).toEqual([]);
  });

  test("a canceled Grab goes, and with blocklist the next best one is taken", async () => {
    const { acquire, state, blocklist, client, job } = await grabbed();
    expect(await job(() => acquire.cancel(1, true))).toBe(true);
    await acquire.stop();
    expect(state()).toMatchObject([{ release_name: web }]);
    expect(blocklist()).toEqual([{ release_name: bluray }]);
    expect(client.removed).toEqual(["job-1"]);
    expect(await job(() => acquire.cancel(99, false))).toBe(false);
  });
});
