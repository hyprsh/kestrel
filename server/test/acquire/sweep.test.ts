import { describe, expect, test } from "bun:test";
import { createDue } from "../../src/library/due.ts";
import { createSweep } from "../../src/acquire/sweep.ts";
import type { Outcome } from "../../src/acquire/search.ts";
import type { NewEvent } from "../../src/history/history.ts";
import { withTrigger } from "../../src/history/trigger.ts";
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
  covered: [],
  heldBack: [],
  errors: [],
});

const free = {
  canSweep: () => true,
  enabledCount: () => 1,
  sweepBlock: () => ({ budget: false, all: false, names: [] }),
};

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
    indexers: free,
    history: { record: () => {} },
    grabsPaused: () => false,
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
    indexers: free,
    history: { record: () => {} },
    grabsPaused: () => false,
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
    indexers: free,
    history: { record: () => {} },
    grabsPaused: () => false,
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
    indexers: free,
    history: { record: () => {} },
    grabsPaused: () => false,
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

test("a Version its Grab covers is not also said to be searched, when the other one is", async () => {
  const { add, acquire, app, loop, store, call, fake } = await startAcquire();
  const series = await add("series", 1396);
  await call("PUT", `/titles/${series.id}/versions/uhd`, {
    profile_key: "4k-primary",
  });
  await loop("search");
  fake.releases = [];
  store.db.run(
    `INSERT INTO grabs (id, title_id, version_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at)
     VALUES (900, ?, ?, 'g', 'r', 'i', 1, 1, 1, '{}', '{}', 'j', 'downloading', 1, 1)`,
    [series.id, acquire.versionOf(series.id, "hd")!.versionId],
  );
  store.db.run(
    "INSERT INTO grab_episodes (grab_id, episode_id) SELECT 900, id FROM episodes WHERE title_id = ?",
    [series.id],
  );
  store.db.run("DELETE FROM events");
  store.db.run("UPDATE search_state SET next_missing_at = 1");
  await loop("search");
  expect(app.history.list({ routine: true }).map((e) => e.message)).toEqual([
    "1 due search did not run, as a Grab is already on its way: Breaking Bad",
    "Searched in 4K: nothing to grab",
  ]);
});

test("an Upgrade search is logged for the Version it was for, not for one at its Cutoff", async () => {
  const log: number[] = [];
  const due = (versionId: number) => ({ versionId, titleId: 1, fresh: false });
  const sweep = createSweep({
    schedule: {
      missing: () => [],
      upgrades: () => [due(1), due(2)],
      searchedMissing: () => {},
      searchedUpgrade: () => {},
    },
    search: async () => ({
      ...outcome(1, 0),
      asked: true,
      searched: [1, 2],
      wanted: [{ resolution: "uhd", units: [] }],
    }),
    indexers: free,
    history: { record: () => {} },
    grabsPaused: () => false,
    logSearch: ({ versionId }) => log.push(versionId),
    describe: () => ({ title_id: 1, title: "x", has_poster: false }),
    resolutionOf: (id) => (id === 1 ? "hd" : "uhd"),
    changed: () => {},
    now: () => 0,
  });
  await sweep.run();
  expect(log).toEqual([2]);
});

test("the search on add says when every indexer is paused", async () => {
  const { add, app, loop, fake } = await startAcquire();
  await add("movie", 116149);
  fake.spent.set("search", 60 * 60_000);
  await loop("search");
  const last = () => app.history.list({ routine: true, limit: 1 })[0]!;
  // That one was asked, and failed.
  expect(last().kind).toBe("search");
  await add("series", 1396);
  await loop("search");
  expect(
    app.history
      .list({ routine: true })
      .filter((e) => e.kind === "search" || e.kind === "search_skipped")
      .map((e) => [e.kind, e.message])[0],
  ).toEqual([
    "search_skipped",
    "1 due search did not run, as every indexer is paused, backing off or out of budget: Breaking Bad",
  ]);
});

test.each([
  [
    true,
    [
      "1 due search did not run, as every indexer",
      "1 due search did not run, as a Grab",
    ],
    [],
  ],
  // One at 80 % of its budget is asked all the same, so its failure is a search's.
  [false, ["1 due search did not run, as a Grab"], [2]],
])(
  "a new Title's failed search, with every indexer refusing: %p",
  async (all, skipped, searched) => {
    const log: string[] = [];
    const said: number[] = [];
    const due = (versionId: number) => ({ versionId, titleId: 1, fresh: true });
    const sweep = createSweep({
      schedule: {
        missing: () => [due(1), due(2)],
        upgrades: () => [],
        searchedMissing: () => {},
        searchedUpgrade: () => {},
      },
      search: async () => ({
        ...outcome(1, 0),
        asked: true,
        searched: [1, 2],
        covered: [1],
        entries: [],
        wanted: [{ resolution: "uhd", units: [] }],
      }),
      indexers: {
        canSweep: () => false,
        enabledCount: () => 2,
        sweepBlock: () => ({ budget: false, all, names: [] }),
      },
      history: { record: (e) => log.push(e.message) },
      grabsPaused: () => false,
      logSearch: ({ versionId }) => said.push(versionId),
      describe: () => ({ title_id: 1, title: "x", has_poster: false }),
      resolutionOf: (id) => (id === 1 ? "hd" : "uhd"),
      changed: () => {},
      now: () => 0,
    });
    await sweep.run();
    expect(log.map((m) => m.split(" ").slice(0, 8).join(" "))).toEqual(
      skipped.map((m) => m.split(" ").slice(0, 8).join(" ")),
    );
    expect(said).toEqual(searched);
  },
);

describe("searches that did not run", () => {
  const hour = 60 * 60_000;
  const budget = {
    sweepBlock: () => ({
      budget: true,
      all: false,
      names: ["Indexer 0 (80 % of budget)"],
    }),
    enabledCount: () => 1,
  };

  /** A sweep over what `state` says is due, and what it writes to the Log. */
  function rig(ids: number[]) {
    const state = {
      at: 0,
      due: ids,
      upgrades: [] as number[],
      paused: false,
      /** How many more Titles may be searched before the budget is spent. */
      left: Infinity,
      out: (id: number): Outcome => outcome(id, 0),
    };
    const log: NewEvent[] = [];
    const due = (id: number) => ({ versionId: id, titleId: id, fresh: false });
    const sweep = createSweep({
      schedule: {
        missing: () => state.due.map(due),
        upgrades: () => state.upgrades.map(due),
        searchedMissing: (id) =>
          (state.due = state.due.filter((d) => d !== id)),
        searchedUpgrade: () => {},
      },
      search: async (_, [id]) => {
        state.left--;
        return state.out(id!);
      },
      indexers: { ...budget, canSweep: () => state.left > 0 },
      logSearch: () => {},
      history: { record: (event) => log.push(event) },
      grabsPaused: () => state.paused,
      describe: (id) => ({
        title_id: id,
        title: `Title ${id}`,
        has_poster: false,
      }),
      resolutionOf: () => "hd",
      changed: () => {},
      now: () => state.at,
    });
    const pass = async (after = 0) => {
      state.at += after;
      log.length = 0;
      await sweep.run();
      return log.map((e) => e.message);
    };
    return { state, log, pass };
  }

  test("one entry names the reason, the count and the first Titles", async () => {
    const { state, log, pass } = rig([1, 2, 3, 4, 5]);
    state.left = 1;
    expect(await pass()).toEqual([
      "4 due searches did not run, as every indexer has used 80 % of its daily search budget: Title 2, Title 3, Title 4 and 1 more",
    ]);
    expect(log[0]).toMatchObject({
      kind: "search_skipped",
      data: {
        why: "budget",
        searches: 4,
        count: 4,
        indexers: ["Indexer 0 (80 % of budget)"],
      },
    });
    expect(log[0]!.data!.titles).toHaveLength(4);
  });

  test("a reason that lasts is told once a day, also while a search gets through now and then", async () => {
    const { state, pass } = rig([1, 2, 3, 4, 5]);
    state.left = 0;
    expect(await pass()).toHaveLength(1);
    expect(await pass(hour)).toEqual([]);
    state.left = 1;
    expect(await pass(hour)).toEqual([]);
    // Two were searched since the first entry.
    expect((await pass(23 * hour))[0]).toStartWith("4 due searches did not");
    // Everything was searched: the next stop is a new one.
    state.left = Infinity;
    expect(await pass(hour)).toEqual([]);
    state.left = 0;
    state.due = [7];
    expect(await pass(hour)).toEqual([
      "1 due search did not run, as every indexer has used 80 % of its daily search budget: Title 7",
    ]);
  });

  test("an Upgrade pass held back counts the few it would have searched", async () => {
    const { state, pass } = rig([]);
    state.upgrades = [1, 2, 3, 4, 5, 6, 7];
    state.left = 0;
    expect((await pass())[0]).toStartWith("5 due searches did not run");
  });

  test("while Grabs are paused, what could not be sent is told once a day, and anew after a resume", async () => {
    const { state, pass } = rig([1]);
    state.paused = true;
    state.out = (id) => ({ ...outcome(id, 0), heldBack: [id] });
    expect(await pass()).toEqual([
      "1 due search sent nothing, as Grabs are paused: Title 1",
    ]);
    state.due = [2];
    expect(await pass(hour)).toEqual([]);
    state.due = [3];
    // Those since the last entry are in the next.
    expect(await pass(24 * hour)).toEqual([
      "2 due searches sent nothing, as Grabs are paused: Title 2, Title 3",
    ]);
    state.paused = false;
    state.out = (id) => outcome(id, 0);
    await pass(hour);
    state.paused = true;
    state.out = (id) => ({ ...outcome(id, 0), heldBack: [id] });
    state.due = [4];
    expect(await pass(hour)).toHaveLength(1);
  });

  test("a Version waiting for its Grab is told once", async () => {
    const { state, pass } = rig([1]);
    // As for a Movie: not searched, so it stays due.
    state.out = () => ({ ...outcome(1, 0), searched: [], covered: [1] });
    expect(await pass()).toEqual([
      "1 due search did not run, as a Grab is already on its way: Title 1",
    ]);
    expect(await pass(48 * hour)).toEqual([]);
    state.due = [];
    await pass(hour);
    state.due = [1];
    expect(await pass(hour)).toHaveLength(1);
  });

  test("the real search says which Versions a Grab covers, and which were held back", async () => {
    const { add, fake, loop, store, switches, app } = await startAcquire();
    const skipped = () =>
      app.history
        .list({ routine: true, kinds: ["search_skipped"] })
        .map((e) => e.message);
    await add("movie", 116149);
    const again = () =>
      store.db.run("UPDATE search_state SET next_missing_at = 0");
    fake.releases = [movieRelease(web)];
    switches.paused = true;
    await loop("search");
    expect(skipped()).toEqual([
      "1 due search sent nothing, as Grabs are paused: Paddington",
    ]);
    switches.paused = false;
    again();
    await loop("search");
    again();
    await loop("search");
    await loop("search");
    expect(skipped()).toHaveLength(2);
    expect(skipped()[0]).toEndWith("already on its way: Paddington");
  });
});

test("a search someone asked for names them, and one that was due anyway does not", async () => {
  const { add, acquire, app, loop, store, fake } = await startAcquire();
  await add("movie", 116149);
  await add("series", 1396);
  await loop("search");
  const version = (kind: string) =>
    store.db
      .query<{ id: number }, [string]>(
        "SELECT v.id FROM versions v JOIN titles t ON t.id = v.title_id WHERE t.kind = ?",
      )
      .get(kind)!.id;
  store.db.run(
    "UPDATE search_state SET next_missing_at = 1 WHERE version_id = ?",
    [version("series")],
  );
  const by = (actor: string) =>
    withTrigger({ kind: "person", actor, via: "searchAllWanted" }, () =>
      acquire.searchWanted(),
    );
  by("Navi");
  // Asked for already, so the second ask changes nothing.
  by("Ellie");
  fake.releases = [movieRelease(web)];
  await loop("search");
  const last = (versionId: number, kind = "search") =>
    app.history
      .list({ routine: true, kinds: [kind] })
      .find((e) => e.versionId === versionId)!;
  expect(last(version("movie"))).toMatchObject({
    trigger: { kind: "person", actor: "Navi", via: "searchAllWanted" },
    reason: "asked for: Search All Wanted",
  });
  expect(last(version("movie"), "grab").trigger.actor).toBe("Navi");
  expect(last(version("series"))).toMatchObject({
    trigger: { actor: null },
    reason: "due: its next search time came",
  });
  // The one after that is the schedule's again.
  store.db.run("DELETE FROM grabs");
  store.db.run("UPDATE search_state SET next_missing_at = 1");
  await loop("search");
  expect(last(version("movie")).trigger.actor).toBeNull();
});
