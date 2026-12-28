import { afterEach, describe, expect, test } from "bun:test";
import { createInstances } from "../../src/plugins/instances.ts";
import type { PlayHistory } from "../../src/plugins/media-server.ts";
import { createRegistry, type Plugin } from "../../src/plugins/plugin.ts";
import { createWatchAhead } from "../../src/requests/watch-ahead.ts";
import { testStore } from "../fakes.ts";
import { createHistory } from "../../src/history/history.ts";

const stores: { close(): void }[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

describe("watch-ahead", () => {
  test("two episodes of the newest season played add the next one", async () => {
    const store = testStore();
    stores.push(store);
    const read: number[] = [];
    const plays = [1, 2].map((episode) => ({
      viewedAt: 5000 + episode,
      showKey: "show",
      season: 1,
      episode,
    }));
    const server: PlayHistory = {
      manifest: {
        id: "fake",
        contract: "media_server.v1",
        name: "Fake",
        fields: [],
      },
      test: async () => {},
      refresh: async () => {},
      plays: async (_: unknown, since: number) => {
        read.push(since);
        return {
          items: plays.filter((p) => p.viewedAt > since),
          through: 5002,
        };
      },
      showGuids: async () => ["imdb://tt1", "tvdb://81189"],
    } as unknown as PlayHistory;
    const instances = createInstances(store, createRegistry<Plugin>([server]));
    instances.create({ pluginId: "fake", name: "home", config: {} });
    store.db.run(
      "INSERT INTO titles (id, kind, tvdb_id, title, original_title, primary_title, root_folder, added_at, refreshed_at) VALUES (1, 'series', 81189, 't', 't', 't', '/tv', 0, 0)",
    );
    for (const season of [1, 2, 3])
      store.db.run(
        `INSERT INTO seasons (title_id, number, monitored) VALUES (1, ${season}, ${season === 1 ? 1 : 0})`,
      );

    const held = [1];
    const kicks: true[] = [];
    const pass = createWatchAhead({
      store,
      history: createHistory(store),
      instances,
      instance: () => "home",
      kickSearch: () => kicks.push(true),
      requests: {
        watchAheads: () => [
          { id: 7, titleId: 1, createdAt: 1000, seasons: [...held] },
        ],
        addSeason: (_: number, __: number, season: number) =>
          void held.push(season),
      } as never,
    });
    store.db.run(
      "INSERT INTO requests (id, source, source_request_id, requester_id, requester_name, outcome, created_at) VALUES (7, 's', '1', 'u', 'n', 'accepted', 1000)",
    );
    await pass();
    await pass();
    expect(held).toEqual([1, 2]);
    expect(kicks).toHaveLength(1);
    // The second read starts where the first ended.
    expect(read).toEqual([1000, 5002]);
  });
});
