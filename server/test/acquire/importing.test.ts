import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { type AcquireDeps, createAcquire } from "../../src/acquire/acquire.ts";
import type { ImportOutcome } from "../../src/acquire/importing.ts";
import { withTrigger } from "../../src/history/trigger.ts";
import { importLoop } from "../../src/imports/loop.ts";
import { createIndexers } from "../../src/indexers/indexers.ts";
import { createLibrary } from "../../src/library/service.ts";
import { createInstances } from "../../src/plugins/instances.ts";
import { builtins } from "../../src/plugins/registry.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import type { Item } from "../../src/plugins/download-client.ts";
import { fakeTmdb, stopFakes, tmdbKey } from "../metadata/fake.ts";
import { startApp } from "../support.ts";

const running: { stop(): Promise<void> }[] = [];
afterEach(async () => {
  for (const app of running.splice(0)) await app.stop();
  await stopFakes();
});

/** A server with Paddington added, a finished Grab for it, and acquire over a stand-in for the download client. */
async function start() {
  const tmdb = fakeTmdb();
  const app = startApp({
    config: {
      tmdbApiKey: tmdbKey,
      tmdbApiUrl: tmdb.apiBase,
      tmdbImageUrl: tmdb.imageBase,
    },
  });
  running.push(app);
  const call = await app.admin();
  await call("PATCH", "/settings/version-defaults", {
    movie: { hd: "hd-primary" },
  });
  const movie = (
    await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
  ).body;
  const db = app.store.db;
  db.run(
    "INSERT INTO plugin_instances (id, plugin_id, contract, name, enabled, config) VALUES (1, 'sabnzbd', 'download_client.v1', 'c', 1, '{}')",
  );
  db.run(
    `INSERT INTO grabs (id, title_id, version_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_instance_id, client_job_id, state, created_at, updated_at)
     VALUES (1, ?, ?, 'guid', 'Paddington.2014.1080p', 'i', 5, 0, 0, '{"kind":"movie"}', '{}', 1, 'job', 'completed', 0, 0)`,
    [movie.id, movie.versions.hd.id],
  );
  const listed = [
    {
      instanceId: 1,
      item: { clientId: "job", outputPath: "/done/p", canRemove: true } as Item,
    },
  ];
  const removed: string[] = [];
  const state = { at: 1_000_000 };
  const moved = { count: 0 };
  const profiles = createProfiles({
    store: app.store,
    history: app.app.history,
    snapshot: embeddedSnapshot,
  });
  const deps: AcquireDeps = {
    store: app.store,
    history: app.app.history,
    downloads: {
      add: () => Promise.reject(new Error("nothing is grabbed here")),
      list: async () => listed,
      remove: async (_, id) => (removed.push(id), null),
    },
    // No indexer is set up, so the retry after a rejected Import finds nothing.
    indexers: createIndexers({
      instances: createInstances(app.store, builtins()),
      store: app.store,
      history: app.app.history,
    }),
    profiles,
    library: createLibrary({
      store: app.store,
      history: app.app.history,
      profiles,
    }),
    queueMoved: () => void moved.count++,
    now: () => state.at,
  };
  const made = createAcquire(deps);
  // As in the import loop, which gives what is recorded its trigger.
  const acquire = {
    ...made,
    recordImport: (...args: Parameters<typeof made.recordImport>) =>
      withTrigger({ kind: "import", actor: null, via: null }, () =>
        made.recordImport(...args),
      ),
    cancelDownloads: (ids: number[]) =>
      withTrigger({ kind: "import", actor: null, via: null }, () =>
        made.cancelDownloads(ids),
      ),
  };
  const grab = () =>
    db
      .query<
        {
          state: string;
          failure: string | null;
          next_import_at: number | null;
        },
        []
      >("SELECT * FROM grabs WHERE id = 1")
      .get();
  const kinds = () =>
    db
      .query<{ kind: string }, []>("SELECT kind FROM events ORDER BY id")
      .all()
      .map((e) => e.kind);
  return {
    ...app,
    call,
    db,
    movie,
    acquire,
    restart: () => createAcquire(deps),
    moved,
    /** What the queue says of the Grab's running Import. */
    checking: async () =>
      (await call("GET", "/queue")).body.items.map(
        (i: { checking: number | null }) => i.checking,
      ),
    listed,
    removed,
    state,
    grab,
    kinds,
  };
}

describe("the seam to Import", () => {
  test("a finished download is handed over, and again after a restart", async () => {
    const { acquire, movie, grab } = await start();
    const [job] = await acquire.dueImports();
    expect(job).toMatchObject({
      id: 1,
      titleId: movie.id,
      versionId: movie.versions.hd.id,
      parsed: { kind: "movie" },
      outputPath: "/done/p",
      canRemove: true,
    });
    expect(grab()!.state).toBe("importing");
    expect(await acquire.dueImports()).toHaveLength(1);
  });

  test("a stalled Import waits longer each time and says why once", async () => {
    const { acquire, state, grab, kinds } = await start();
    await acquire.dueImports();
    await acquire.recordImport(1, true, {
      status: "stalled",
      reason: "no space",
    });
    expect(grab()!.next_import_at).toBe(state.at + 60_000);
    expect(await acquire.dueImports()).toEqual([]);
    state.at += 61_000;
    await acquire.recordImport(1, true, {
      status: "stalled",
      reason: "no space",
    });
    expect(grab()!.next_import_at).toBe(state.at + 5 * 60_000);
    expect(kinds().filter((k) => k === "import_stalled")).toHaveLength(1);
  });

  test("the queue says how many files a running Import checks, and tells open tabs", async () => {
    const { acquire, checking, moved, db } = await start();
    const counts: unknown[] = [];
    let end: () => ImportOutcome = () => {
      throw new Error("broken");
    };
    const loop = importLoop(
      acquire,
      {
        import: async (_, run) => {
          counts.push(await checking());
          run!.checking!(2);
          counts.push(await checking());
          return end();
        },
      },
      { import: async () => end(), tidy: () => true },
    );
    const pass = () =>
      loop.run({
        signal: new AbortController().signal,
        progress: () => {},
        outcome: () => {},
      });

    // One that throws is tried again by the next pass, and nothing is left of its count.
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    await pass();
    warn.mockRestore();
    expect(counts.splice(0)).toEqual([[null], [2]]);
    expect(await checking()).toEqual([null]);
    expect(moved.count).toBe(2);

    end = () => ({ status: "stalled", reason: "no space" });
    await pass();
    expect(counts.splice(0)).toEqual([[null], [2]]);
    expect(db.query("SELECT import_checking FROM grabs").get()).toEqual({
      import_checking: null,
    });
  });

  test("a restart forgets the count of an Import it cut off", async () => {
    const { acquire, checking, restart } = await start();
    await acquire.dueImports();
    acquire.noteChecking(1, 3);
    expect(await checking()).toEqual([3]);
    restart();
    expect(await checking()).toEqual([null]);
  });

  test("an import ends the Grab and removes its job", async () => {
    const { acquire, db, grab, removed, kinds } = await start();
    db.run("UPDATE search_state SET retry_count = 3, retry_not_before = 9");
    await acquire.recordImport(1, true, {
      status: "imported",
      paths: ["/m/p.mkv"],
      replaced: 0,
    });
    expect(grab()!.state).toBe("imported");
    expect(kinds()).toContain("import");
    expect(removed).toEqual(["job"]);
    expect(
      db.query("SELECT retry_count, retry_not_before FROM search_state").get(),
    ).toEqual({ retry_count: 0, retry_not_before: null });
  });

  test("a rejected Release is blocklisted and starts the cooldown", async () => {
    const { acquire, db, grab, removed, state, kinds } = await start();
    await acquire.recordImport(1, false, {
      status: "rejected",
      reason: "language",
    });
    expect(grab()).toMatchObject({ state: "failed", failure: "language" });
    expect(kinds()).toContain("blocklist");
    expect(removed).toEqual([]);
    expect(
      db.query("SELECT release_name, reason FROM blocklist").all(),
    ).toEqual([
      {
        release_name: "Paddington.2014.1080p",
        reason: "import rejected: language",
      },
    ]);
    expect(
      db.query("SELECT retry_count, retry_not_before FROM search_state").get(),
    ).toEqual({ retry_count: 1, retry_not_before: state.at + 15 * 60_000 });
  });

  test("removing a Version cancels its download", async () => {
    const { acquire, call, db, movie, removed, kinds } = await start();
    await acquire.cancelDownloads([movie.versions.hd.id]);
    expect(removed).toEqual(["job"]);
    expect(db.query("SELECT count(*) AS n FROM grabs").get()).toEqual({ n: 0 });
    expect(kinds()).toContain("grab_canceled");
    expect(
      (await call("DELETE", `/titles/${movie.id}/versions/hd`)).status,
    ).toBe(204);
  });

  test("a download client that cannot be reached stops the removal", async () => {
    const { call, db, movie } = await start();
    // The server's own client is unconfigured SABnzbd, which cannot be reached.
    const answer = await call("DELETE", `/titles/${movie.id}`);
    expect(answer.status).toBe(502);
    expect(db.query("SELECT count(*) AS n FROM titles").get()).toEqual({
      n: 1,
    });
  });
});
