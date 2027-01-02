import { afterEach, describe, expect, test } from "bun:test";
import { createHistory } from "../../src/history/history.ts";
import { createPlays } from "../../src/history/plays.ts";
import { createInstances } from "../../src/plugins/instances.ts";
import type {
  Mark,
  Play,
  PlayHistory,
  Watchlisted,
} from "../../src/plugins/media-server.ts";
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
function setup(
  plays: Play[],
  marks: Mark[] = [],
  watchlist: () => Watchlisted[] | Promise<Watchlisted[]> = () => [],
) {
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
    marks: async () => marks,
    watchlist: async () => watchlist(),
    catalog: () => async (key: string) => {
      asked.push(key);
      if (key.startsWith("ep-"))
        return {
          showKey: "show",
          tmdbId: null,
          tvdbId: 1,
          kind: "episode",
          season: 1,
          episode: Number(key.slice(3)),
        };
      if (key === "show")
        return { showKey: null, tmdbId: 7, tvdbId: 81189, kind: null };
      if (key === "movie")
        return { showKey: null, tmdbId: 438631, tvdbId: null, kind: "movie" };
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

const mark = (itemKey: string, over: Partial<Mark> = {}): Mark => ({
  ref: `mark:p1:${itemKey}`,
  at: 9000,
  profile: "p1",
  profileName: "",
  itemKey,
  completed: true,
  playedSeconds: 0,
  durationSeconds: 2700,
  ...over,
});

describe("marks", () => {
  test("are stored once, for the same Member, and asked for once", async () => {
    const marks = [mark("movie"), mark("ep-4"), mark("gone")];
    const { store, asked, read } = setup([play("s1")], marks);
    expect(await read()).toBe(3);
    const before = asked.length;
    expect(await read()).toBe(0);
    expect(asked.length).toBe(before);
    expect(
      rows(
        store,
        "SELECT kind, tmdb_id, season, episode FROM plays WHERE ref LIKE 'mark:%' ORDER BY ref",
      ),
    ).toEqual([
      { kind: "episode", tmdb_id: 7, season: 1, episode: 4 },
      { kind: "movie", tmdb_id: 438631, season: null, episode: null },
    ]);
    expect(rows(store, "SELECT name FROM members")).toEqual([{ name: "Ann" }]);
  });

  test("that cannot be read leave the plays stored and the server unread", async () => {
    const marks = [mark("movie")];
    const { store, read } = setup([play("s1")], marks);
    Object.defineProperty(marks, Symbol.iterator, {
      value: () => {
        throw new Error("no marks");
      },
    });
    await expect(read()).rejects.toThrow("no marks");
    expect(rows(store, "SELECT ref FROM plays")).toEqual([{ ref: "s1" }]);
    expect(rows(store, "SELECT read_at FROM play_positions")).toEqual([
      { read_at: 0 },
    ]);
  });
});

describe("watchlists", () => {
  test("are kept as last read, and one that cannot be read leaves the server unread", async () => {
    const film: Watchlisted = { kind: "movie", tmdbId: 7, tvdbId: null };
    const show: Watchlisted = { kind: "series", tmdbId: null, tvdbId: 8 };
    let list = () => [film, show];
    const { store, read } = setup([play("s1")], [], () => list());
    const kept = () =>
      rows(store, "SELECT kind, tmdb_id, tvdb_id FROM watchlisted");
    await read();
    expect(kept()).toHaveLength(2);
    list = () => [show];
    await read();
    expect(kept()).toEqual([{ kind: "series", tmdb_id: null, tvdb_id: 8 }]);
    store.db.run("UPDATE play_positions SET read_at = 0");
    list = () => {
      throw new Error("no watchlist");
    };
    await expect(read()).rejects.toThrow("no watchlist");
    expect(kept()).toHaveLength(1);
    expect(rows(store, "SELECT read_at FROM play_positions")).toEqual([
      { read_at: 0 },
    ]);
  });
});

test("a read begun before another does not put its older watchlist over it", async () => {
  const film: Watchlisted = { kind: "movie", tmdbId: 7, tvdbId: null };
  const slow = Promise.withResolvers<Watchlisted[]>();
  const answers = [slow.promise, Promise.resolve([film])];
  const { store, read } = setup([play("s1")], [], () => answers.shift()!);
  const both = [read(), read()];
  await Bun.sleep(20);
  slow.resolve([]);
  await Promise.all(both);
  expect(rows(store, "SELECT tmdb_id FROM watchlisted")).toEqual([
    { tmdb_id: 7 },
  ]);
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
    // Marked as watched is not played.
    const { store, instances, read } = setup(plays, [mark("ep-7")]);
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
    let waiting = 2;
    const kicks: true[] = [];
    const pass = createWatchAhead({
      store,
      history: createHistory(store),
      returns: {
        next: () => [],
        isWaiting: (_, season) => season === waiting,
        bringBack: async () => false,
      },
      on: () => true,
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
    await pass();
    expect(held).toEqual([1]);
    plays.push(play("c", { endedAt: 6000, itemKey: "ep-2", episode: 2 }));
    await read();
    await pass(); // Set to the other server, which these plays are not from
    expect(held).toEqual([1]);
    named = "home";
    await pass(); // Deleted by "all but season 1", which has its own rule
    expect(held).toEqual([1]);
    waiting = 0;
    await pass();
    await pass();
    expect(held).toEqual([1, 2]);
    expect(kicks).toHaveLength(1);
  });
});
