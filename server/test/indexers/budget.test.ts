import { describe, expect, spyOn, test } from "bun:test";
import { fakeIndexer, indexerRig, release } from "../fakes.ts";

const minute = 60_000;
const paddington = release("Paddington.2014.1080p.BluRay.x264-GRP", {
  imdbId: "tt1109624",
});

function rigWith(config: Record<string, unknown> = {}) {
  const fake = fakeIndexer();
  fake.releases = [paddington];
  const rig = indexerRig([fake]);
  const id = rig.add({ search_gap_seconds: 0, ...config });
  return {
    ...rig,
    rig,
    id,
    fetch: () => rig.indexers.fetch(id, paddington.downloadUrl),
    found: async () => (await rig.search()).releases.length,
  };
}

const midnight = (now: number) =>
  (Math.floor(now / 86_400_000) + 1) * 86_400_000;

describe("pauses", () => {
  test("searches and the feed go out while the configured limit pauses Grabs", async () => {
    const t = rigWith({ grabs_per_day: 1 });
    await t.fetch();
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(true);
    expect(await t.found()).toBe(1);
    expect((await t.rig.indexers.rss()).failures).toEqual([]);
  });

  test("a spent search budget pauses searches and the feed until retry-after, not Grabs", async () => {
    const t = rigWith();
    t.fake.spent.set("search", 20 * minute);
    expect((await t.rig.search()).failures).toMatchObject([
      { limit: "search" },
    ]);
    t.fake.spent.clear(); // the indexer is fine again, but Kestrel keeps its word
    expect(await t.found()).toBe(0);
    expect((await t.rig.indexers.rss()).failures).toHaveLength(1);
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(false);
    await t.fetch();
    t.clock.advance(19 * minute);
    expect(await t.found()).toBe(0);
    t.clock.advance(2 * minute);
    expect(await t.found()).toBe(1);
  });

  test("a spent download budget pauses Grabs only, for an hour by default", async () => {
    const t = rigWith();
    t.fake.spent.set("grab", 0);
    await expect(t.fetch()).rejects.toMatchObject({ limit: "grab" });
    await Bun.sleep(0);
    t.fake.spent.clear();
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(true);
    await expect(t.fetch()).rejects.toMatchObject({ code: "rate_limited" });
    expect(await t.found()).toBe(1);
    t.clock.advance(59 * minute);
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(true);
    t.clock.advance(2 * minute);
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(false);
    await t.fetch();
  });

  test("a bare rate limit pauses both", async () => {
    const t = rigWith();
    t.fake.spent.set("", 5 * minute);
    expect((await t.rig.search()).failures).toMatchObject([
      { code: "rate_limited" },
    ]);
    t.fake.spent.clear();
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(true);
    expect(await t.found()).toBe(0);
    t.clock.advance(6 * minute);
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(false);
    expect(await t.found()).toBe(1);
  });

  test("a reported spent download quota pauses Grabs until there is room", async () => {
    const t = rigWith();
    t.fake.limits = { apiCurrent: 3, apiMax: 100, grabCurrent: 5, grabMax: 5 };
    await t.rig.search();
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(true);
    t.fake.limits = { apiCurrent: 4, apiMax: 100, grabCurrent: 1, grabMax: 5 };
    await t.rig.search();
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(false);
  });
});

describe("the daily search budget", () => {
  test("sweeps stop at 80 % while the feed and manual searches run", async () => {
    const t = rigWith({ api_requests_per_day: 10 });
    for (let i = 0; i < 8; i++)
      expect((await t.rig.search({ sweep: true })).failures).toEqual([]);
    expect((await t.rig.search({ sweep: true })).failures).toHaveLength(1);
    expect(t.rig.indexers.canSweep()).toBe(false);
    expect(t.rig.indexers.sweepBlock()).toEqual({
      budget: true,
      all: false,
      names: ["Geek (80 % of budget)"],
    });
    expect(t.rig.indexers.status(t.id, 10, 0, 0).sweepsStopped).toBe(true);
    expect((await t.rig.indexers.rss()).releases.length).toBeGreaterThan(0);
    expect(await t.found()).toBe(1);
    t.clock.advance(24 * 60 * minute);
    expect((await t.rig.search({ sweep: true })).failures).toEqual([]);
    expect(t.rig.indexers.canSweep()).toBe(true);
    expect(t.rig.indexers.status(t.id, 10, 0, 0).sweepsStopped).toBe(false);
  });

  test("what the indexer reports beats the configured one", async () => {
    const t = rigWith({ api_requests_per_day: 1000 });
    t.fake.limits = { apiCurrent: 80, apiMax: 100, grabCurrent: 0, grabMax: 0 };
    await t.rig.search();
    expect((await t.rig.search({ sweep: true })).failures).toHaveLength(1);
  });

  test("status reports pauses and the budget", async () => {
    const t = rigWith({ api_requests_per_day: 100 });
    await t.rig.search();
    t.fake.spent.set("search", 10 * minute);
    await t.rig.search();
    expect(t.rig.indexers.status(t.id, 100, 0, 0)).toMatchObject({
      searchUsed: 2,
      searchMax: 100,
      searchPausedUntil: t.clock.now + 10 * minute,
      grabsPausedUntil: 0,
    });
  });
});

describe("back-off", () => {
  test("grows with each failure in a row, and a changed config lifts it", async () => {
    const t = rigWith();
    t.instances.update(t.id, { config: { api_key: "wrong" } });
    expect((await t.rig.search()).failures).toMatchObject([{ code: "auth" }]);
    expect(t.rig.indexers.status(t.id, 0, 0, 0).backoffUntil).toBe(0); // the first failure retries at once
    await t.rig.search();
    expect(t.rig.indexers.status(t.id, 0, 0, 0).backoffUntil).toBe(
      t.clock.now + minute,
    );
    const asked = t.fake.asked.length;
    expect((await t.rig.search()).failures).toMatchObject([{ code: "auth" }]);
    expect(t.fake.asked).toHaveLength(asked);
    t.instances.update(t.id, { config: { api_key: "k" } });
    expect(await t.found()).toBe(1);
  });
});

describe("Grabs per day", () => {
  test("refuses the next fetch without asking the plugin, until UTC midnight", async () => {
    const t = rigWith({ grabs_per_day: 2 });
    await t.fetch();
    await t.fetch();
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(true);
    t.fake.spent.set("grab", 60 * minute); // would pause for an hour if asked
    await expect(t.fetch()).rejects.toMatchObject({
      limit: "grab",
      retryAfterMs: midnight(t.clock.now) - t.clock.now,
    });
    await Bun.sleep(0);
    t.fake.spent.clear();
    t.clock.advance(midnight(t.clock.now) - t.clock.now);
    await t.fetch();
  });

  test("a fetch that fails does not count", async () => {
    const t = rigWith({ grabs_per_day: 1 });
    await expect(
      t.rig.indexers.fetch(t.id, "http://indexer.example/nope"),
    ).rejects.toMatchObject({ code: "not_found" });
    await Bun.sleep(0);
    expect(t.rig.indexers.status(t.id, 0, 1, 0).grabUsed).toBe(0);
    await t.fetch();
  });

  test("the count survives a restart, and status shows it", async () => {
    const t = rigWith({ grabs_per_day: 2 });
    await t.fetch();
    expect(t.rig.indexers.status(t.id, 0, 2, 0)).toMatchObject({
      grabUsed: 1,
      grabMax: 2,
      grabsPaused: false,
      grabsPausedUntil: 0,
    });
    await t.fetch();
    t.rig.restart();
    expect(t.rig.indexers.status(t.id, 100, 2, 0)).toMatchObject({
      grabUsed: 2,
      grabMax: 2,
      grabsPaused: true,
      grabsPausedUntil: midnight(t.clock.now),
      searchMax: 100,
    });
    await expect(t.fetch()).rejects.toMatchObject({ limit: "grab" });
  });

  test("a changed limit applies at once against the count of today", async () => {
    const t = rigWith({ grabs_per_day: 1 });
    await t.fetch();
    await expect(t.fetch()).rejects.toMatchObject({ limit: "grab" });
    await Bun.sleep(0);
    t.instances.update(t.id, { config: { grabs_per_day: 2 } });
    expect(t.rig.indexers.grabsPaused(t.id)).toBe(false);
    await t.fetch();
    await expect(t.fetch()).rejects.toMatchObject({ limit: "grab" });
  });

  test("a quota the indexer reports decides instead", async () => {
    const t = rigWith({ grabs_per_day: 1 });
    t.fake.limits = { apiCurrent: 0, apiMax: 0, grabCurrent: 3, grabMax: 10 };
    await t.rig.search();
    for (let i = 0; i < 3; i++) await t.fetch();
    expect(t.rig.indexers.status(t.id, 0, 1, 0)).toMatchObject({
      grabUsed: 3,
      grabMax: 10,
      grabsPaused: false,
    });
    t.fake.limits = { apiCurrent: 0, apiMax: 0, grabCurrent: 10, grabMax: 10 };
    await t.rig.search();
    await expect(t.fetch()).rejects.toMatchObject({ limit: "grab" });
  });

  test("only one of many fetches takes the last slot", async () => {
    const t = rigWith({ grabs_per_day: 3 });
    await t.fetch();
    await t.fetch();
    const done = await Promise.allSettled(
      Array.from({ length: 8 }, () => t.fetch()),
    );
    expect(done.filter((d) => d.status === "fulfilled")).toHaveLength(1);
  });
});

test("a database that cannot count lets the Grab go ahead", async () => {
  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const t = rigWith();
  t.rig.store.db.run("DROP TABLE indexer_grab_counts");
  expect(await t.fetch()).toBeDefined();
  expect(warned).toHaveBeenCalled();
  warned.mockRestore();
});
