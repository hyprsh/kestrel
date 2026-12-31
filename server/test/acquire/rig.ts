import { afterEach } from "bun:test";
import { createAcquire } from "../../src/acquire/acquire.ts";
import { withTrigger } from "../../src/history/trigger.ts";
import { createIndexers } from "../../src/indexers/indexers.ts";
import { createLibrary } from "../../src/library/service.ts";
import { createInstances } from "../../src/plugins/instances.ts";
import { createRegistry, type Plugin } from "../../src/plugins/plugin.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import type { Item } from "../../src/plugins/download-client.ts";
import { fakeIndexer, release } from "../fakes.ts";
import {
  fakeTmdb,
  fakeTvdb,
  stopFakes,
  tmdbKey,
  tvdbKey,
} from "../metadata/fake.ts";
import { startApp } from "../support.ts";

const running: { stop(): Promise<void> }[] = [];
afterEach(async () => {
  for (const app of running.splice(0)) await app.stop();
  await stopFakes();
});

export const bluray = "Paddington.2014.1080p.BluRay.x264-GRP";
export const web = "Paddington.2014.1080p.WEB-DL.DD5.1.H264-GRP";
export const uhd = "Paddington.2014.2160p.WEB-DL.DDP5.1.HEVC-GRP";
export const movieRelease = (name: string, extra = {}) =>
  release(name, { imdbId: "tt1109624", size: 8 * 1024 ** 3, ...extra });

/** A server with the fakes for TMDB, TheTVDB and indexers, and acquire over a download client that only takes notes. */
export async function startAcquire(
  priorities: number[] = [1],
  extra: Pick<
    Parameters<typeof createAcquire>[0],
    "manualDeadline" | "now"
  > = {},
) {
  const tmdb = fakeTmdb();
  const tvdb = fakeTvdb();
  const app = startApp({
    config: {
      tmdbApiKey: tmdbKey,
      tvdbApiKey: tvdbKey,
      tmdbApiUrl: tmdb.apiBase,
      tmdbImageUrl: tmdb.imageBase,
      tvdbApiUrl: tvdb.apiBase,
    },
  });
  running.push(app);
  const call = await app.admin();
  await call("PATCH", "/settings/version-defaults", {
    movie: { hd: "hd-primary" },
    series: { hd: "hd-primary" },
  });

  app.store.db.run(
    "INSERT INTO plugin_instances (id, plugin_id, contract, name, enabled, config) VALUES (1, 'sabnzbd', 'download_client.v1', 'c', 1, '{}')",
  );

  const fakes = priorities.map((_, i) => fakeIndexer(`fake${i}`));
  const history = app.app.history;
  const instances = createInstances(
    app.store,
    createRegistry<Plugin>(fakes.map((f) => f.plugin)),
  );
  for (const [i, priority] of priorities.entries())
    instances.create({
      pluginId: `fake${i}`,
      name: `Indexer ${i}`,
      priority,
      config: { api_key: "k" },
    });
  const profiles = createProfiles({
    store: app.store,
    history,
    snapshot: embeddedSnapshot,
  });
  const added: string[] = [];
  const client_ = { items: [] as Item[], removed: [] as string[], fail: false };
  const switches = { paused: false };
  const made = createAcquire({
    store: app.store,
    history,
    indexers: createIndexers({
      instances,
      store: app.store,
      history,
      sleep: async () => {},
    }),
    downloads: {
      add: async ({ name }) => (
        added.push(name),
        { instanceId: 1, clientId: `job-${added.length}`, category: "movies" }
      ),
      list: async () => client_.items.map((item) => ({ instanceId: 1, item })),
      remove: async (_, id) => {
        if (client_.fail)
          throw new Error("the download client cannot be reached");
        client_.removed.push(id);
        return null;
      },
    },
    profiles,
    library: createLibrary({ store: app.store, history, profiles }),
    grabsPaused: () => switches.paused,
    ...extra,
  });
  const acquire = {
    ...made,
    search: (...args: Parameters<typeof made.search>) =>
      job(() => made.search(...args)),
    grab: (...args: Parameters<typeof made.grab>) =>
      job(() => made.grab(...args)),
    recordImport: (...args: Parameters<typeof made.recordImport>) =>
      job(() => made.recordImport(...args)),
  };
  const add = async (kind: "movie" | "series", tmdbId: number, more = {}) =>
    (await call("POST", "/titles", { kind, tmdb_id: tmdbId, ...more })).body;
  const grabs = () =>
    app.store.db
      .query<
        {
          release_name: string;
          state: string;
          covers_wanted: number;
          is_upgrade: number;
        },
        []
      >("SELECT * FROM grabs ORDER BY id")
      .all();
  const loop = (name: string) =>
    job(() =>
      made.loops
        .find((l) => l.name === name)!
        .run({
          signal: new AbortController().signal,
          progress: () => {},
          outcome: () => {},
        }),
    );
  return {
    ...app,
    call,
    fakes,
    fake: fakes[0]!,
    acquire,
    added,
    switches,
    add,
    grabs,
    client: client_,
    loop,
    job,
  };
}

const job = <T>(run: () => T) =>
  withTrigger({ kind: "job", actor: null, via: "test" }, run);
