import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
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

/** A server whose TMDB and TheTVDB are the fakes, logged in, with Version defaults set. */
async function start() {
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
  const set = await call("PATCH", "/settings/version-defaults", {
    movie: { hd: "hd-primary" },
    series: { hd: "hd-primary" },
  });
  if (set.status !== 200)
    throw new Error(`version defaults: ${JSON.stringify(set.body)}`);
  return { ...app, call, tmdb, tvdb };
}

const paddington = 116149;
const breakingBad = 1396;

describe("lookup", () => {
  test("finds Titles, says what can be added and what is in the Library", async () => {
    const { call } = await start();
    const found = await call("GET", "/lookup?q=paddington");
    expect(found.status).toBe(200);
    expect(found.body.items[0]).toMatchObject({
      kind: "movie",
      tmdb_id: paddington,
      addable: true,
      in_library: null,
      tvdb_id: null,
    });
    expect((await call("GET", "/lookup?q=%20")).status).toBe(422);

    const added = await call("POST", "/titles", {
      kind: "movie",
      tmdb_id: paddington,
    });
    expect(
      (await call("GET", "/lookup?q=paddington&kind=movie")).body.items[0]
        .in_library,
    ).toBe(added.body.id);
  });

  test("one result comes with the Version defaults, and a Series with its seasons", async () => {
    const { call } = await start();
    const movie = await call("GET", `/lookup/movie/${paddington}`);
    expect(movie.body).toMatchObject({
      title: "Paddington",
      certification: "PG",
      certification_country: "US",
      versions: { hd: "hd-primary", uhd: null },
    });
    const overview = await call(
      "GET",
      `/lookup/series/${breakingBad}/overview`,
    );
    expect(overview.body.latest_season).toBe(2);
    expect(
      overview.body.seasons.map((s: { number: number; episodes: number }) => [
        s.number,
        s.episodes,
      ]),
    ).toEqual([
      [0, 1],
      [1, 3],
      [2, 3],
      [3, 1],
    ]);
    expect((await call("GET", "/lookup/movie/999999")).status).toBe(404);
  });
});

describe("a TheTVDB id set by hand", () => {
  const orphan = 9001;
  const link = `/lookup/series/${orphan}/tvdb`;

  test("makes a Series Kestrel cannot find addable", async () => {
    const { call } = await start();
    const found = () => call("GET", "/lookup?q=tmdb:9001&kind=series");
    expect((await found()).body.items[0]).toMatchObject({
      addable: false,
      not_addable_reason: "not_on_tvdb",
    });

    const set = await call("PUT", link, {
      tvdb: "https://thetvdb.com/series/orphan-show",
    });
    expect(set.body).toEqual({ tvdb_id: 300001, name: "Bridge Show" });
    expect((await found()).body.items[0]).toMatchObject({
      addable: true,
      tvdb_id: 300001,
    });
    // TMDB knows no TheTVDB link either way, so the search by that id uses this one.
    expect(
      (await call("GET", "/lookup?q=tvdb:300001")).body.items[0].tmdb_id,
    ).toBe(orphan);
    const added = await call("POST", "/titles", {
      kind: "series",
      tmdb_id: orphan,
    });
    expect(added.body).toMatchObject({ tvdb_id: 300001 });
    const overview = () => call("GET", `/lookup/series/${orphan}/overview`);
    expect((await overview()).body.by_hand).toBe(300001);

    // A wrong id is put right by setting another; one TheTVDB drops later says so again.
    await call("PUT", link, { tvdb: "81189" });
    expect((await overview()).body.by_hand).toBe(81189);
  });

  test("is refused when TheTVDB has no such Series", async () => {
    const { call } = await start();
    for (const tvdb of ["999999", "thetvdb.com/series/nothing", "Paddington"])
      expect((await call("PUT", link, { tvdb })).status).toBe(422);
    expect(
      (await call("GET", "/lookup?q=tmdb:9001")).body.items[0].addable,
    ).toBeFalse();
    expect((await call("PUT", link, { tvdb: "300001" })).status).toBe(200);
  });
});

describe("Movies", () => {
  test("an added Movie is Wanted, due a search, and has its poster", async () => {
    const { call, store, dir } = await start();
    const added = await call("POST", "/titles", {
      kind: "movie",
      tmdb_id: paddington,
    });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({
      title: "Paddington",
      monitored: true,
      series_monitor: null,
      root_folder: join(dir, "media", "movies"),
      versions: { uhd: null },
    });
    expect(added.body.versions.hd).toMatchObject({
      profile_key: "hd-primary",
      state: "wanted",
      long_missing: true,
      file: null,
      coverage: null,
    });
    expect(
      store.db
        .query(
          "SELECT season, fresh, next_missing_at > 0 AS due FROM search_state",
        )
        .all(),
    ).toEqual([{ season: null, fresh: 1, due: 1 }]);
    expect(readdirSync(join(dir, "cache", "posters"))).toContain(
      `movie-${paddington}.jpg`,
    );

    expect(
      (await call("POST", "/titles", { kind: "movie", tmdb_id: paddington }))
        .status,
    ).toBe(409);
    const events = (await call("GET", "/events?kind=title_added")).body.items;
    expect(events).toMatchObject([
      {
        message: 'Added Movie "Paddington" to the Library with 1 Version',
        title_id: added.body.id,
      },
    ]);
  });

  test("a Movie needs a Version, a fitting Profile and a configured Root folder", async () => {
    const { call } = await start();
    const add = (more: object) =>
      call("POST", "/titles", { kind: "movie", tmdb_id: paddington, ...more });
    expect((await add({ versions: {} })).body.errors).toMatchObject([
      { field: "versions" },
    ]);
    // Said before TMDB is asked anything, so it is said when TMDB is down too.
    expect(
      (await add({ versions: {}, tmdb_id: 999999 })).body.errors,
    ).toMatchObject([{ field: "versions" }]);
    expect(
      (await add({ versions: { uhd: "hd-primary" } })).body.errors,
    ).toMatchObject([{ field: "versions.uhd" }]);
    expect((await add({ root_folder: "/nowhere" })).body.errors).toMatchObject([
      { field: "root_folder" },
    ]);
    expect((await add({ seasons: [1] })).body.errors).toMatchObject([
      { field: "seasons" },
    ]);
    expect((await call("GET", "/titles")).body.items).toEqual([]);
  });

  test("the list filters, finds aliases and pages", async () => {
    const { call } = await start();
    await call("POST", "/titles", { kind: "movie", tmdb_id: paddington });
    await call("POST", "/titles", { kind: "series", tmdb_id: breakingBad });
    const list = async (query: string) =>
      (await call("GET", `/titles${query}`)).body;
    expect(
      (await list("")).items.map((t: { title: string }) => t.title),
    ).toEqual(["Breaking Bad", "Paddington"]);
    expect((await list("?kind=movie")).items).toHaveLength(1);
    expect((await list("?q=BREAK")).items).toHaveLength(1);
    expect((await list("?wanted=true")).items).toHaveLength(2);
    const first = await list("?limit=1");
    expect(
      (await list(`?limit=1&cursor=${first.next_cursor}`)).items[0].title,
    ).toBe("Paddington");
    expect((await list("?sort=wanted_since")).items).toHaveLength(2);
  });

  test("monitoring, Versions and removal", async () => {
    const { call, store } = await start();
    const { id } = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: paddington })
    ).body;
    const path = `/titles/${id}`;

    expect(
      (await call("PATCH", path, { monitored: false })).body.versions.hd.state,
    ).toBe("unmonitored");
    store.db.run("UPDATE search_state SET next_missing_at = 1");
    expect(
      (await call("PATCH", path, { monitored: true, metadata_frozen: true }))
        .body,
    ).toMatchObject({ monitored: true, metadata_frozen: true });
    expect(
      store.db
        .query("SELECT next_missing_at > 1 AS due FROM search_state")
        .get(),
    ).toEqual({ due: 1 });
    expect((await call("PATCH", path, { series_monitor: "all" })).status).toBe(
      422,
    );

    const uhd = await call("PUT", `${path}/versions/uhd`, {
      profile_key: "4k-primary",
    });
    expect(uhd.body).toMatchObject({
      profile_key: "4k-primary",
      state: "wanted",
    });
    expect(
      (await call("PUT", `${path}/versions/uhd`, { profile_key: "hd-primary" }))
        .status,
    ).toBe(422);
    expect(
      (await call("PUT", `${path}/versions/hd`, { profile_key: "nope" }))
        .status,
    ).toBe(422);

    expect((await call("DELETE", `${path}/versions/uhd`, {})).status).toBe(204);
    expect((await call("DELETE", `${path}/versions/uhd`, {})).status).toBe(404);
    expect((await call("GET", path)).body.versions.uhd).toBeNull();

    expect((await call("DELETE", path, {})).status).toBe(204);
    expect((await call("GET", path)).status).toBe(404);
    expect(
      store.db.query("SELECT count(*) AS n FROM search_state").get(),
    ).toEqual({ n: 0 });
    const kinds = (await call("GET", "/events")).body.items.map(
      (e: { kind: string }) => e.kind,
    );
    expect(kinds).toEqual(
      expect.arrayContaining([
        "title_added",
        "monitoring",
        "version_added",
        "version_removed",
        "title_removed",
      ]),
    );
  });

  test("a file fills a Movie and a misfit one does not", async () => {
    const { call, store } = await start();
    const { id, versions } = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: paddington })
    ).body;
    store.db.run(
      `INSERT INTO files (version_id, path, size, release_name, imported_at) VALUES (${versions.hd.id}, '/m/p.mkv', 42, 'Paddington.2014.1080p', 1000)`,
    );
    expect((await call("GET", `/titles/${id}`)).body.versions.hd).toMatchObject(
      { state: "filled", file: { size: 42, misfit: false } },
    );
    expect((await call("GET", "/titles")).body.items[0]).toMatchObject({
      size: 42,
      versions: { hd: { state: "filled" } },
    });
    store.db.run("UPDATE files SET misfit = 1");
    expect((await call("GET", `/titles/${id}`)).body.versions.hd.state).toBe(
      "wanted",
    );
  });
});

describe("after a Title is removed", () => {
  test("its id is not given out again, so nothing cached for it shows another Title", async () => {
    const { call } = await start();
    const first = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: paddington })
    ).body.id;
    await call("DELETE", `/titles/${first}`, {});
    expect(
      (await call("POST", "/titles", { kind: "series", tmdb_id: breakingBad }))
        .body.id,
    ).toBeGreaterThan(first);
  });

  test("open tabs are told", async () => {
    const { call, app } = await start();
    const { id } = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: paddington })
    ).body;
    const { key } = (await call("POST", "/api-key", {})).body;
    const stream = await fetch(new URL("/api/v2/stream", app.server.url), {
      headers: { "X-Api-Key": key },
    });
    const reader = stream
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let seen = (await reader.read()).value!;
    await call("DELETE", `/titles/${id}`, {});
    while (!seen.includes('"title"')) seen += (await reader.read()).value;
    await reader.cancel();
  });

  test("deleting episodes scans no table that points at them", async () => {
    const { store } = await start();
    const tables = store.db
      .query<{ name: string }, []>(
        "SELECT m.name FROM sqlite_schema m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f.\"table\" = 'episodes'",
      )
      .all();
    for (const { name } of tables) {
      const plan = store.db
        .query<{ detail: string }, []>(
          `EXPLAIN QUERY PLAN SELECT 1 FROM ${name} WHERE episode_id = 1`,
        )
        .all();
      expect([name, plan[0]!.detail.startsWith("SEARCH")]).toEqual([
        name,
        true,
      ]);
    }
  });
});

describe("Series", () => {
  const cells = (
    items: { season: number; number: number; monitored: boolean }[],
  ) => items.map((e) => `${e.season}x${e.number}${e.monitored ? "" : " off"}`);

  test("an added Series has its episodes, all monitored but Specials, searched per season", async () => {
    const { call, store } = await start();
    const added = await call("POST", "/titles", {
      kind: "series",
      tmdb_id: breakingBad,
    });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({
      tvdb_id: 81189,
      series_monitor: "all",
      monitor_new_seasons: true,
      monitor_specials: false,
    });
    expect(added.body.seasons).toEqual([
      { number: 0, monitored: false, uhd: true },
      { number: 1, monitored: true, uhd: true },
      { number: 2, monitored: true, uhd: true },
      { number: 3, monitored: true, uhd: true },
    ]);
    expect(
      store.db.query("SELECT season FROM search_state ORDER BY season").all(),
    ).toEqual([{ season: 1 }, { season: 2 }, { season: 3 }]);
    const episodes = (await call("GET", `/titles/${added.body.id}/episodes`))
      .body.items;
    expect(cells(episodes)).toEqual([
      "0x1 off",
      "1x1",
      "1x2",
      "1x3",
      "2x1",
      "2x2",
      "2x3",
      "3x1",
    ]);
    expect(episodes[1].versions).toMatchObject({
      hd: { state: "wanted", file: null },
      uhd: null,
    });
    expect(episodes.at(-1).versions.hd.state).toBe("unreleased");
    const [row] = (await call("GET", "/titles")).body.items;
    expect(row.wanted_episodes).toMatchObject({ seasons: [1, 2] });
    expect(row.versions.hd).toMatchObject({
      state: "wanted",
      episodes_have: 0,
    });
  });

  test("the mode and the named seasons decide what an add monitors", async () => {
    const { call } = await start();
    const added = await call("POST", "/titles", {
      kind: "series",
      tmdb_id: breakingBad,
      series_monitor: "future",
      seasons: [1],
    });
    const episodes = (await call("GET", `/titles/${added.body.id}/episodes`))
      .body.items;
    expect(cells(episodes)).toEqual([
      "0x1 off",
      "1x1",
      "1x2",
      "1x3",
      "2x1 off",
      "2x2 off",
      "2x3 off",
      "3x1",
    ]);

    await call("DELETE", `/titles/${added.body.id}`, {});
    expect(
      (
        await call("POST", "/titles", {
          kind: "series",
          tmdb_id: breakingBad,
          seasons: [9],
        })
      ).body.errors,
    ).toMatchObject([{ field: "seasons" }]);
  });

  test("monitoring by mode, season, episode and the Specials switch", async () => {
    const { call } = await start();
    const { id } = (
      await call("POST", "/titles", { kind: "series", tmdb_id: breakingBad })
    ).body;
    const path = `/titles/${id}`;
    const episodes = async () =>
      (await call("GET", `${path}/episodes`)).body.items;

    expect(
      (await call("PATCH", path, { series_monitor: "none" })).body,
    ).toMatchObject({
      monitored: false,
      versions: { hd: { state: "unmonitored" } },
    });
    expect(
      (await call("PATCH", `${path}/seasons/1`, { monitored: true })).status,
    ).toBe(204);
    expect((await call("GET", path)).body).toMatchObject({
      monitored: true,
      series_monitor: "none",
    });
    expect(
      (await call("PATCH", `${path}/seasons/9`, { monitored: true })).status,
    ).toBe(404);

    const all = await episodes();
    expect(
      (
        await call("POST", `${path}/episodes/monitor`, {
          episode_ids: [all[4].id, 999999],
          monitored: true,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call("POST", `${path}/episodes/monitor`, {
          episode_ids: [all[4].id],
          monitored: true,
        })
      ).status,
    ).toBe(204);
    expect((await call("GET", path)).body.seasons[2]).toEqual({
      number: 2,
      monitored: true,
      uhd: true,
    });

    // Turning Specials on applies the mode to season 0 only: what was chosen elsewhere stays.
    await call("PATCH", path, { series_monitor: "all" });
    await call("PATCH", `${path}/seasons/1`, { monitored: false });
    await call("PATCH", path, { monitor_specials: true });
    expect(cells(await episodes()).slice(0, 2)).toEqual(["0x1", "1x1 off"]);
    expect((await call("PATCH", path, { monitored: true })).status).toBe(422);
  });

  test("a file fills its episodes and a Grab in flight shows as downloading", async () => {
    const { call, store } = await start();
    const { id, versions } = (
      await call("POST", "/titles", { kind: "series", tmdb_id: breakingBad })
    ).body;
    const version = versions.hd.id;
    const [, first, second, third] = (
      await call("GET", `/titles/${id}/episodes`)
    ).body.items;
    store.db.run(
      `INSERT INTO files (id, version_id, path, size, release_name, score, imported_at) VALUES (1, ${version}, '/s/e.mkv', 9, 'e', 5, 1000)`,
    );
    for (const e of [second, first])
      store.db.run(
        `INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (1, ${version}, ${e.id})`,
      );
    store.db.run(
      `INSERT INTO grabs (id, title_id, version_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at)
       VALUES (1, ${id}, ${version}, 'g', 'n', 'i', 1, 0, 0, '{}', '{}', 'j', 'downloading', 0, 0)`,
    );
    store.db.run(
      `INSERT INTO grab_episodes (grab_id, episode_id) VALUES (1, ${third.id})`,
    );

    const [, a, , c] = (await call("GET", `/titles/${id}/episodes`)).body.items;
    expect(a.versions.hd).toMatchObject({
      state: "filled",
      score: 5,
      file: { episode_ids: [first.id, second.id] },
    });
    expect(c.versions.hd).toMatchObject({
      state: "downloading",
      long_missing: false,
    });
    expect(
      (await call("GET", `/titles/${id}`)).body.versions.hd.coverage,
    ).toMatchObject({ filled: 2, downloading: 1, size: 9 });
  });

  test("a misfit file leaves its episode Wanted and still shows", async () => {
    const { call, store } = await start();
    const { id, versions } = (
      await call("POST", "/titles", { kind: "series", tmdb_id: breakingBad })
    ).body;
    const [, first] = (await call("GET", `/titles/${id}/episodes`)).body.items;
    store.db.run(
      `INSERT INTO files (id, version_id, path, size, release_name, score, misfit, imported_at) VALUES (1, ${versions.hd.id}, '/s/e.mkv', 9, 'e', 5, 1, 1000)`,
    );
    store.db.run(
      `INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (1, ${versions.hd.id}, ${first.id})`,
    );

    const [, cell] = (await call("GET", `/titles/${id}/episodes`)).body.items;
    expect(cell.versions.hd).toMatchObject({
      state: "wanted",
      score: null,
      file: { path: "/s/e.mkv" },
    });
    expect(
      (await call("GET", `/titles/${id}`)).body.versions.hd.coverage,
    ).toMatchObject({ filled: 0, wanted: 5 });
  });

  test("only a mode that monitors more makes the seasons due a search", async () => {
    const { call, store } = await start();
    const { id } = (
      await call("POST", "/titles", { kind: "series", tmdb_id: breakingBad })
    ).body;
    const due = () =>
      store.db
        .query(
          "SELECT count(*) AS n FROM search_state WHERE next_missing_at > 1",
        )
        .get();
    store.db.run("UPDATE search_state SET next_missing_at = 1");
    await call("PATCH", `/titles/${id}`, { series_monitor: "future" });
    expect(due()).toEqual({ n: 0 });
    await call("PATCH", `/titles/${id}`, { series_monitor: "all" });
    expect(due()).toEqual({ n: 3 });
  });

  test("turning an episode or a season on, in any Version or in 4K, makes its season due a search", async () => {
    const { call, store } = await start();
    const { id } = (
      await call("POST", "/titles", {
        kind: "series",
        tmdb_id: breakingBad,
        versions: { hd: "hd-primary", uhd: "4k-primary" },
      })
    ).body;
    const path = `/titles/${id}`;
    const due = () =>
      store.db
        .query(
          "SELECT DISTINCT season FROM search_state WHERE next_missing_at > 1 ORDER BY season",
        )
        .all();
    const [, first] = (await call("GET", `${path}/episodes`)).body.items;
    await call("PATCH", `${path}/seasons/1`, { uhd: false });
    store.db.run("UPDATE search_state SET next_missing_at = 1");

    await call("POST", `${path}/episodes/monitor`, {
      episode_ids: [first.id],
      uhd: false,
    });
    await call("PATCH", `${path}/seasons/2`, { monitored: false });
    expect(due()).toEqual([]);
    await call("POST", `${path}/episodes/monitor`, {
      episode_ids: [first.id],
      uhd: true,
    });
    expect(due()).toEqual([{ season: 1 }]);
    await call("PATCH", `${path}/seasons/2`, { monitored: true });
    expect(due()).toEqual([{ season: 1 }, { season: 2 }]);
  });

  test("a Movie has no episodes, and both have a poster", async () => {
    const { call, app } = await start();
    const { id } = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: paddington })
    ).body;
    expect((await call("GET", `/titles/${id}/episodes`)).status).toBe(404);
    expect(
      (await call("PATCH", `/titles/${id}/seasons/1`, { monitored: true }))
        .status,
    ).toBe(422);
    const { key } = (await call("POST", "/api-key", {})).body;
    const poster = await fetch(
      new URL(`/api/v2/titles/${id}/poster`, app.server.url),
      { headers: { "X-Api-Key": key } },
    );
    expect([poster.status, poster.headers.get("Content-Type")]).toEqual([
      200,
      "image/jpeg",
    ]);
  });
});
