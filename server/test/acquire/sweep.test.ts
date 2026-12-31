import { describe, expect, test } from "bun:test";
import { createDue } from "../../src/library/due.ts";
import { createSweep } from "../../src/acquire/sweep.ts";
import type { Outcome } from "../../src/acquire/search.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import { release } from "../fakes.ts";
import { movieRelease, startAcquire, uhd, web } from "./rig.ts";

const outcome = (versionId: number, grabbed: number): Outcome => ({
  searched: [versionId],
  asked: false,
  queried: true,
  grabbed: Array.from(
    { length: grabbed },
    () => ({ versionId }) as Outcome["grabbed"][number],
  ),
  failures: [],
  entries: Array.from({ length: 3 }, () => ({}) as Outcome["entries"][number]),
  wanted: [],
  errors: [],
});

test("the status follows a pass through what is due, then the Upgrades, and keeps how it went", async () => {
  const due = (versionId: number, episodes = 0) => ({
    versionId,
    titleId: versionId,
    fresh: false,
    episodes,
  });
  let at = 1_000;
  let changes = 0;
  const seen: ReturnType<ReturnType<typeof createSweep>["status"]>[] = [];
  const sweep = createSweep({
    schedule: {
      missing: () => [due(1), due(2, 4)],
      upgrades: () => [due(3)],
      searchedMissing: () => {},
      searchedUpgrade: () => {},
    },
    search: async (_, [versionId]) => {
      seen.push(sweep.status());
      at += 1_000;
      return outcome(versionId!, versionId === 1 ? 1 : 0);
    },
    indexers: { canSweep: () => true, enabledCount: () => 1 },
    logSearch: () => {},
    describe: (titleId) => ({
      title_id: titleId,
      title: `Title ${titleId}`,
      has_poster: false,
    }),
    resolutionOf: () => "hd",
    changed: () => changes++,
    now: () => at,
  });
  await sweep.run();

  expect(
    seen.map((s) => [
      s.due,
      s.pass!.done,
      s.pass!.total,
      s.pass!.upgradesDone,
      s.pass!.upgradesTotal,
      s.pass!.current!.title,
    ]),
  ).toEqual([
    [{ versions: 2, episodes: 4, upgrades: 0 }, 0, 2, 0, 0, "Title 1"],
    [{ versions: 1, episodes: 4, upgrades: 0 }, 1, 2, 0, 0, "Title 2"],
    [{ versions: 0, episodes: 0, upgrades: 1 }, 2, 2, 0, 1, "Title 3"],
  ]);
  const after = sweep.status();
  expect(after.pass).toBeNull();
  expect(after.due).toEqual({ versions: 0, episodes: 0, upgrades: 0 });
  expect(after.last).toEqual({
    finishedAt: 4_000,
    searched: 2,
    grabbed: 1,
    releasesSeen: 9,
    upgrades: 1,
    durationMs: 3_000,
  });
  expect(changes).toBeGreaterThan(3);
});

test("a Title whose search throws is not counted as waiting", async () => {
  const sweep = createSweep({
    schedule: {
      missing: () => [{ versionId: 1, titleId: 1, fresh: false }],
      upgrades: () => [],
      searchedMissing: () => {},
      searchedUpgrade: () => {},
    },
    search: async () => {
      throw new Error("broken");
    },
    indexers: { canSweep: () => true, enabledCount: () => 1 },
    logSearch: () => {},
    describe: (titleId) => ({
      title_id: titleId,
      title: "x",
      has_poster: false,
    }),
    resolutionOf: () => "hd",
    changed: () => {},
    now: () => 0,
  });
  await sweep.run();
  expect(sweep.status().due.versions).toBe(0);
});

test("a due Version counts all it wants, not only the season that came due", async () => {
  const { add, store, app } = await startAcquire();
  await add("series", 1396);
  const profiles = createProfiles({
    store,
    history: app.history,
    snapshot: embeddedSnapshot,
  });
  const due = createDue({ store, profiles });
  const [all] = due.missing();
  expect(all!.seasons!.length).toBeGreaterThan(1);
  store.db.run("UPDATE search_state SET next_missing_at = ? WHERE season = ?", [
    Date.now() + 1e9,
    all!.seasons![0]!,
  ]);
  const [some] = due.missing();
  expect([some!.episodes, some!.seasons]).toEqual([
    all!.episodes,
    all!.seasons,
  ]);
});

describe("the search running now", () => {
  /** Every state the indexer was asked in, as `current` was then. */
  async function rig(priorities?: number[]) {
    const it = await startAcquire(priorities);
    const current = () => it.acquire.sweepStatus().pass!.current!;
    const states: unknown[] = [];
    it.fakes.at(-1)!.before = async () => {
      // Past the answers of the other indexers, which are instant.
      await Bun.sleep(20);
      const { season, episode, episodes, releases } = current();
      states.push([season, episode, episodes, releases]);
    };
    const tv = (name: string, season: string) =>
      release(`Breaking.Bad.${name}.720p.HDTV.x264-GRP`, {
        tvdbId: 81189,
        season,
        categories: [5040],
        size: 1024 ** 3,
      });
    /** Leaves only these episodes, "1:2", Wanted. */
    const only = (wanted: string[]) =>
      it.store.db.run(
        "UPDATE episodes SET monitored = (season || ':' || number) IN (SELECT value FROM json_each(?))",
        [JSON.stringify(wanted)],
      );
    return { ...it, states, tv, only };
  }

  test("names a Movie's no episodes and counts what each indexer answered, once", async () => {
    const { fakes, add, loop, states, acquire, switches } = await rig([1, 1]);
    await add("movie", 116149);
    switches.paused = true;
    fakes[0]!.releases = [movieRelease(uhd), movieRelease(web)];
    fakes[1]!.releases = [movieRelease(uhd)];
    await loop("search");
    // The first indexer has answered while the second is still being asked.
    expect(states).toEqual([[null, null, 0, 2]]);
    expect(acquire.sweepStatus().last!.releasesSeen).toBe(3);
  });

  test("does not grab what is blocklisted while another indexer still answers", async () => {
    const { fakes, add, added, loop, store } = await rig([1, 1]);
    await add("movie", 116149);
    fakes[0]!.releases = [movieRelease(web)];
    const note = fakes[1]!.before;
    fakes[1]!.before = async () => {
      await note();
      store.db.run(
        "INSERT INTO blocklist (release_name, guid, published_at, size, reason, created_at) VALUES (?, 'x', 0, 0, 'r', 0)",
        [web],
      );
    };
    await loop("search");
    expect(added).toEqual([]);
  });

  test("names the one episode, and the season of several", async () => {
    const one = await rig();
    await one.add("series", 1396);
    one.only(["2:2"]);
    await one.loop("search");
    expect(one.states[0]).toEqual([2, 2, 1, 0]);

    const season = await rig();
    await season.add("series", 1396);
    season.only(["2:1", "2:2"]);
    await season.loop("search");
    expect(season.states[0]).toEqual([2, null, 2, 0]);
  });

  test("counts the episodes of several seasons, and grows season by season without counting a Release again", async () => {
    const { fake, add, loop, states, tv, only, acquire, switches } =
      await rig();
    await add("series", 1396, {
      versions: { hd: "hd-primary", uhd: "4k-primary" },
    });
    only(["1:1", "2:1", "2:2"]);
    switches.paused = true;
    // The whole Series, then its two seasons.
    const answers = [
      [tv("S01E01", "1")],
      [tv("S01E01", "1")],
      [tv("S02E01", "2"), tv("S02E02", "2")],
    ];
    const note = fake.before;
    fake.before = async () => {
      await note();
      fake.releases = answers[states.length - 1]!;
    };
    await loop("search");
    expect(states).toEqual([
      [null, null, 3, 0],
      [null, null, 3, 1],
      [null, null, 3, 1],
    ]);
    expect(acquire.sweepStatus().last!.releasesSeen).toBe(3);
  });

  test("an Upgrade search names the episodes it wants better files for", async () => {
    const { add, loop, states, store, only } = await rig();
    const series = await add("series", 1396);
    only(["2:1", "2:2"]);
    const version = series.versions.hd.id;
    store.db.run(
      "INSERT INTO files (id, version_id, path, size, release_name, score, imported_at) VALUES (1, ?, '/e.mkv', 1, 'e', 5, 1)",
      [version],
    );
    store.db.run(
      "INSERT INTO file_episodes (file_id, version_id, episode_id) SELECT 1, ?, id FROM episodes WHERE monitored = 1",
      [version],
    );
    await loop("search");
    expect(states[0]).toEqual([2, null, 2, 0]);
  });
});

test("the pass's Releases include the running search's, and none twice once it has ended", async () => {
  const seen: [string, number, number | undefined][] = [];
  const look = (when: string) => {
    const { releasesSeen, current } = sweep.status().pass!;
    seen.push([when, releasesSeen, current?.releases]);
  };
  const sweep = createSweep({
    schedule: {
      missing: () =>
        [1, 2, 3].map((id) => ({ versionId: id, titleId: id, fresh: false })),
      upgrades: () => [],
      // Between a search ending and the next one starting.
      searchedMissing: (id) => look(`after ${id}`),
      searchedUpgrade: () => {},
    },
    search: async (_, [id], options) => {
      look(`start ${id}`);
      options!.progress!({ wanted: [], releases: 2 });
      look(`during ${id}`);
      if (id === 2) throw new Error("broken");
      // The outcome holds 3: the last one was not reported on the way.
      return outcome(id!, 0);
    },
    indexers: { canSweep: () => true, enabledCount: () => 1 },
    logSearch: () => {},
    describe: (titleId) => ({
      title_id: titleId,
      title: "x",
      has_poster: false,
    }),
    resolutionOf: () => "hd",
    changed: () => {},
    now: () => 0,
  });
  await sweep.run();
  expect(seen).toEqual([
    ["start 1", 0, 0],
    ["during 1", 2, 2],
    ["after 1", 3, 3],
    ["start 2", 3, 0],
    ["during 2", 5, 2],
    ["after 2", 5, 2],
    ["start 3", 5, 0],
    ["during 3", 7, 2],
    ["after 3", 8, 3],
  ]);
  expect(sweep.status().last!.releasesSeen).toBe(8);
});

test("a burst of answers is one hint", async () => {
  let changes = 0;
  const hints: number[] = [];
  const sweep = createSweep({
    schedule: {
      missing: () => [{ versionId: 1, titleId: 1, fresh: false }],
      upgrades: () => [],
      searchedMissing: () => {},
      searchedUpgrade: () => {},
    },
    search: async (_, __, options) => {
      const before = changes;
      for (let releases = 0; releases < 50; releases++)
        options!.progress!({ wanted: [], releases });
      hints.push(changes - before);
      await Bun.sleep(700);
      hints.push(changes - before);
      return outcome(1, 0);
    },
    indexers: { canSweep: () => true, enabledCount: () => 1 },
    logSearch: () => {},
    describe: (titleId) => ({
      title_id: titleId,
      title: "x",
      has_poster: false,
    }),
    resolutionOf: () => "hd",
    changed: () => changes++,
    now: () => 0,
  });
  await sweep.run();
  expect(hints).toEqual([0, 1]);
});
