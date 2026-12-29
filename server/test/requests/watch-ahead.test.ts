import { afterEach, describe, expect, test } from "bun:test";
import { createHistory } from "../../src/history/history.ts";
import { createPlays } from "../../src/history/plays.ts";
import { createInstances } from "../../src/plugins/instances.ts";
import type { Play, PlayHistory } from "../../src/plugins/media-server.ts";
import { createRegistry, type Plugin } from "../../src/plugins/plugin.ts";
import { createWatchAhead } from "../../src/requests/watch-ahead.ts";
import { testStore } from "../fakes.ts";

const stores: { close(): void }[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

const play = (ref: string, over: Partial<Play> = {}): Play => ({
  ref,
  endedAt: 5000,
  account: "u1",
  profile: "p1",
  profileName: "Ann",
  kind: "episode",
  itemKey: "ep-1",
  season: 1,
  episode: 1,
  completed: true,
  playedSeconds: 2700,
  durationSeconds: 2700,
  fileKey: "f1",
  resolution: "1080p",
  ...over,
});

/** A store with one fake media server whose history is `plays`, and whose catalog knows a show and a movie. */
function setup(plays: Play[]) {
  const store = testStore();
  stores.push(store);
  const since: number[] = [];
  const asked: string[] = [];
  const server = {
    manifest: {
      id: "fake",
      contract: "media_server.v1",
      name: "Fake",
      version: "1",
      fields: [],
    },
    test: async () => ({ message: "" }),
    refresh: async () => {},
    plays: async (_: unknown, from: number) => {
      since.push(from);
      return {
        items: plays.filter((p) => p.endedAt >= from),
        through: Math.max(0, ...plays.map((p) => p.endedAt)),
      };
    },
    catalog: () => async (key: string) => {
      asked.push(key);
      if (key.startsWith("ep-"))
        return { showKey: "show", tmdbId: null, tvdbId: 1 };
      if (key === "show") return { showKey: null, tmdbId: 7, tvdbId: 81189 };
      if (key === "movie")
        return { showKey: null, tmdbId: 438631, tvdbId: null };
      return null;
    },
  } as unknown as PlayHistory;
  const instances = createInstances(store, createRegistry<Plugin>([server]));
  instances.create({ pluginId: "fake", name: "home", config: {} });
  return {
    store,
    instances,
    since,
    asked,
    read: createPlays({ store, instances }),
  };
}

const rows = (store: ReturnType<typeof testStore>, sql: string) =>
  store.db.query(sql).all();

describe("play history", () => {
  test("keeps every play under its show's or movie's ids, with who played it", async () => {
    const plays = [
      play("s1", { endedAt: 100, completed: false, playedSeconds: 60 }),
      play("s2", {
        endedAt: 200,
        kind: "movie",
        itemKey: "movie",
        season: null,
        episode: null,
        profile: "p2",
        profileName: "Ben",
        resolution: "2160p",
      }),
      play("s3", { endedAt: 300, itemKey: "gone" }),
    ];
    const { store, read, since, asked } = setup(plays);
    expect(await read()).toBe(3);
    expect(
      rows(
        store,
        "SELECT ref, kind, tmdb_id, tvdb_id, completed, resolution, m.name FROM plays p JOIN member_identities i ON i.id = p.identity_id JOIN members m ON m.id = i.member_id ORDER BY ref",
      ),
    ).toEqual([
      {
        ref: "s1",
        kind: "episode",
        tmdb_id: 7,
        tvdb_id: 81189,
        completed: 0,
        resolution: "1080p",
        name: "Ann",
      },
      {
        ref: "s2",
        kind: "movie",
        tmdb_id: 438631,
        tvdb_id: null,
        completed: 1,
        resolution: "2160p",
        name: "Ben",
      },
      {
        ref: "s3",
        kind: "episode",
        tmdb_id: null,
        tvdb_id: null,
        completed: 1,
        resolution: "1080p",
        name: "Ann",
      },
    ]);
    // Read again: from the newest play on, and nothing is counted or asked twice.
    asked.length = 0;
    expect(await read()).toBe(0);
    // It goes back a minute over the last read, to the start here.
    expect(since).toEqual([0, 0]);
    expect(asked).toEqual(["gone"]);
  });

  test("a viewing named again gains and never loses, and a renamed profile stays one Member", async () => {
    const plays = [play("s1", { completed: false, resolution: "1080p" })];
    const { store, read } = setup(plays);
    await read();
    plays[0] = play("s1", { resolution: null, profileName: "Annie" });
    await read();
    plays[0] = play("s1", { completed: false, profileName: "Annie" });
    await read();
    expect(rows(store, "SELECT completed, resolution FROM plays")).toEqual([
      { completed: 1, resolution: "1080p" },
    ]);
    expect(rows(store, "SELECT name FROM members")).toEqual([{ name: "Ann" }]);
    expect(rows(store, "SELECT name FROM member_identities")).toEqual([
      { name: "Annie" },
    ]);
  });
});

describe("watch-ahead", () => {
  test("two episodes of the newest season played add the next one", async () => {
    const plays = [
      // Before the Request, unfinished, and the same episode twice: none of these makes two.
      play("old", { endedAt: 500, episode: 9 }),
      play("half", { endedAt: 4000, episode: 8, completed: false }),
      play("a", { endedAt: 5001 }),
      play("b", { endedAt: 5002, profile: "p2" }),
    ];
    const { store, instances, read } = setup(plays);
    store.db.run(
      "INSERT INTO titles (id, kind, tvdb_id, title, original_title, primary_title, root_folder, added_at, refreshed_at) VALUES (1, 'series', 81189, 't', 't', 't', '/tv', 0, 0)",
    );
    for (const season of [1, 2, 3])
      store.db.run(
        `INSERT INTO seasons (title_id, number, monitored) VALUES (1, ${season}, ${season === 1 ? 1 : 0})`,
      );
    let named = "other";
    instances.create({ pluginId: "fake", name: "other", config: {} });
    store.db.run(
      "UPDATE plugin_instances SET enabled = 0 WHERE name = 'other'",
    );
    const held = [1];
    const kicks: true[] = [];
    const pass = createWatchAhead({
      store,
      history: createHistory(store),
      instance: () => named,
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
      "INSERT INTO requests (id, source, source_request_id, requester_id, requester_name, outcome, watch_ahead, created_at) VALUES (7, 's', '1', 'u', 'n', 'accepted', 1, 1000)",
    );
    await read();
    pass();
    expect(held).toEqual([1]);
    plays.push(play("c", { endedAt: 6000, itemKey: "ep-2", episode: 2 }));
    await read();
    pass(); // Set to the other server, which these plays are not from
    expect(held).toEqual([1]);
    named = "home";
    pass();
    pass();
    expect(held).toEqual([1, 2]);
    expect(kicks).toHaveLength(1);
  });
});
