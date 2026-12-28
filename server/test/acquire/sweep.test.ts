import { expect, test } from "bun:test";
import { createDue } from "../../src/library/due.ts";
import { createSweep } from "../../src/acquire/sweep.ts";
import type { Outcome } from "../../src/acquire/search.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import { startAcquire } from "./rig.ts";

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
