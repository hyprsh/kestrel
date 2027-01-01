import { afterEach, describe, expect, test } from "bun:test";
import { withTrigger } from "../../src/history/trigger.ts";
import { unlistedOf } from "../../src/library/rules.ts";
import { createLibrary } from "../../src/library/service.ts";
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

const paddington = 116149;
const breakingBad = 1396;

/** A server over the fakes with Paddington and Breaking Bad added. */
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
  await call("PATCH", "/settings/version-defaults", {
    movie: { hd: "hd-primary" },
    series: { hd: "hd-primary" },
  });
  const movie = (
    await call("POST", "/titles", { kind: "movie", tmdb_id: paddington })
  ).body.id as number;
  const series = (
    await call("POST", "/titles", { kind: "series", tmdb_id: breakingBad })
  ).body.id as number;
  const db = app.store.db;
  const episodes = () =>
    db
      .query<
        {
          id: number;
          season: number;
          number: number;
          name: string;
          monitored: number;
          uhd: number;
          placeholder_at: number | null;
        },
        [number]
      >("SELECT * FROM episodes WHERE title_id = ? ORDER BY season, number")
      .all(series);
  const episode = (season: number, number: number) =>
    episodes().find((e) => e.season === season && e.number === number)!;
  const pass = () => app.app.jobs.pass("refresh");
  const refreshed = () =>
    db
      .query<{ title_id: number }, []>(
        "SELECT title_id FROM events WHERE kind = 'title_refreshed' ORDER BY title_id",
      )
      .all()
      .map((e) => e.title_id);
  /** Asks for a refresh and waits until it has happened. */
  async function refresh(id: number) {
    const before = refreshed().length;
    expect((await call("POST", `/titles/${id}/refresh`)).status).toBe(202);
    for (let i = 0; i < 200 && refreshed().length === before; i++)
      await Bun.sleep(5);
    expect(refreshed()).toHaveLength(before + 1);
  }
  /** A file in the HD Version holding these episodes. */
  function file(titleId: number, episodeIds: number[] = []) {
    const version = db
      .query<{ id: number }, [number]>(
        "SELECT id FROM versions WHERE title_id = ?",
      )
      .get(titleId)!.id;
    const id = Number(
      db
        .query(
          "INSERT INTO files (version_id, path, size, release_name, imported_at) VALUES (?, ?, 1, 'x', 0)",
        )
        .run(version, `f${Math.random()}`).lastInsertRowid,
    );
    for (const e of episodeIds)
      db.query(
        "INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (?, ?, ?)",
      ).run(id, version, e);
    return id;
  }
  return {
    ...app,
    call,
    db,
    movie,
    series,
    episodes,
    episode,
    pass,
    refresh,
    refreshed,
    file,
    tmdb,
    tvdb,
  };
}

describe("refresh", () => {
  test("brings a Title up to date with the providers", async () => {
    const { db, movie, series, episode, episodes, refresh } = await start();
    const before = episodes().length;
    db.run(
      "UPDATE titles SET title = 'Old', overview = 'old' WHERE id IN (?, ?)",
      [movie, series],
    );
    db.run("DELETE FROM title_release_dates");
    db.run("DELETE FROM episodes WHERE title_id = ? AND season = 3", [series]);
    db.run("DELETE FROM seasons WHERE title_id = ? AND number = 3", [series]);
    db.run("DELETE FROM search_state WHERE season = 3");
    db.run(
      "UPDATE episodes SET name = 'TBA' WHERE title_id = ? AND season = 1 AND number = 1",
      [series],
    );
    await refresh(movie);
    await refresh(series);
    expect(
      db.query("SELECT DISTINCT title FROM titles ORDER BY title").all(),
    ).toEqual([{ title: "Breaking Bad" }, { title: "Paddington" }]);
    expect(
      db
        .query(
          "SELECT count(*) > 0 AS dated FROM title_release_dates WHERE title_id = ?",
        )
        .get(movie),
    ).toEqual({ dated: 1 });
    expect(episodes()).toHaveLength(before);
    expect(episode(1, 1).name).toBe("Pilot");
    // The season that came back follows the mode and is due a search.
    expect(
      db
        .query(
          "SELECT monitored FROM seasons WHERE title_id = ? AND number = 3",
        )
        .get(series),
    ).toEqual({ monitored: 1 });
    expect(
      db.query("SELECT count(*) AS n FROM search_state WHERE season = 3").get(),
    ).toEqual({ n: 1 });
  });

  test("episodes that swapped places swap back, keeping their ids and what was monitored", async () => {
    const { db, series, episode, refresh } = await start();
    const [first, second] = [episode(1, 1), episode(1, 2)];
    db.run("UPDATE episodes SET number = 99 WHERE id = ?", [first.id]);
    db.run("UPDATE episodes SET number = 1, monitored = 0 WHERE id = ?", [
      second.id,
    ]);
    db.run("UPDATE episodes SET number = 2 WHERE id = ?", [first.id]);
    await refresh(series);
    expect(episode(1, 1).id).toBe(first.id);
    expect(episode(1, 2)).toMatchObject({ id: second.id, monitored: 0 });
  });

  test("a listed episode takes the place and the file of one TheTVDB does not list", async () => {
    const { db, series, episode, refresh, file } = await start();
    // S01E03 has moved here from somewhere else, and an unlisted episode holds its place.
    const moved = episode(1, 3);
    db.run("UPDATE episodes SET number = 50 WHERE id = ?", [moved.id]);
    db.run(
      "INSERT INTO episodes (title_id, season, number, placeholder_at) VALUES (?, 1, 3, 0)",
      [series],
    );
    const placeholder = episode(1, 3);
    file(series, [placeholder.id]);
    await refresh(series);
    expect(episode(1, 3).id).toBe(moved.id);
    expect(db.query("SELECT episode_id FROM file_episodes").all()).toEqual([
      { episode_id: moved.id },
    ]);
  });

  test("a Placeholder Episode stays while it holds a file, is listed by TheTVDB or is not yet stray", async () => {
    const { db, series, episode, episodes, refresh, file, call } =
      await start();
    // One TheTVDB lists by now is adopted; of the two it does not, only the one with a file stays.
    db.run(
      "UPDATE episodes SET tvdb_id = NULL, placeholder_at = 1 WHERE title_id = ? AND season = 1 AND number = 2",
      [series],
    );
    const adopted = episode(1, 2).id;
    expect(
      (await call("GET", `/titles/${series}/episodes`)).body.items.filter(
        (e: { placeholder: boolean }) => e.placeholder,
      ),
    ).toHaveLength(1);
    db.run(
      "INSERT INTO episodes (title_id, season, number, placeholder_at) VALUES (?, 1, 4, 1), (?, 1, 5, 1)",
      [series, series],
    );
    file(series, [episode(1, 4).id]);
    await refresh(series);
    expect(episode(1, 2)).toMatchObject({ id: adopted, placeholder_at: null });
    expect(
      episodes()
        .filter((e) => e.season === 1)
        .map((e) => e.number),
    ).toEqual([1, 2, 3, 4]);
  });

  test("with new seasons off, a season found by a refresh stays unmonitored as it fills up", async () => {
    const { db, series, episode, refresh } = await start();
    db.run("UPDATE titles SET monitor_new_seasons = 0 WHERE id = ?", [series]);
    // As the refresh that first saw season 2 left it, before TheTVDB listed its last episode.
    db.run(
      "DELETE FROM episodes WHERE title_id = ? AND season = 2 AND number = 3",
      [series],
    );
    db.run(
      "UPDATE episodes SET monitored = 0 WHERE title_id = ? AND season = 2",
      [series],
    );
    db.run(
      "UPDATE seasons SET monitored = 0 WHERE title_id = ? AND number = 2",
      [series],
    );
    await refresh(series);
    expect(episode(2, 3).monitored).toBe(0);
  });

  test("a new episode is wanted in UHD as the Series says", async () => {
    const { db, series, episode, refresh, app, store } = await start();
    db.run("UPDATE titles SET uhd_new_episodes = 0 WHERE id = ?", [series]);
    db.run(
      "DELETE FROM episodes WHERE title_id = ? AND season = 2 AND number = 3",
      [series],
    );
    await refresh(series);
    createLibrary({
      store,
      history: app.history,
      profiles: {} as never,
    }).addPlaceholders(series, [{ season: 1, number: 4 }]);
    expect([episode(2, 3), episode(1, 4)]).toMatchObject([
      { monitored: 1, uhd: 0 },
      { monitored: 1, uhd: 0 },
    ]);
    expect(episode(2, 2)).toMatchObject({ uhd: 1 });
  });

  test("a season dropped from a Version stays so, its new episodes too, and no other season is", async () => {
    const { db, series, episode, refresh, app, store } = await start();
    withTrigger({ kind: "person", actor: "admin", via: "test" }, () =>
      createLibrary({
        store,
        history: app.history,
        profiles: {} as never,
      }).dropCopy(series, 2, "uhd"),
    );
    db.run(
      "DELETE FROM episodes WHERE title_id = ? AND number = 3 AND season > 0",
      [series],
    );
    await refresh(series);
    expect([episode(2, 1), episode(2, 3), episode(1, 3)]).toMatchObject([
      { monitored: 1, uhd: 1, dropped: "uhd" },
      { monitored: 1, uhd: 1, dropped: "uhd" },
      { dropped: null },
    ]);
  });

  test("an episode that moves into a season dropped from a Version is left out too", async () => {
    const { db, series, episode, refresh } = await start();
    const { id } = episode(2, 3);
    db.run(
      "UPDATE episodes SET season = 1, number = 9, dropped = NULL WHERE id = ?",
      [id],
    );
    db.run(
      "UPDATE seasons SET dropped = 'uhd' WHERE title_id = ? AND number = 2",
      [series],
    );
    await refresh(series);
    expect(episode(2, 3)).toMatchObject({ id, dropped: "uhd" });
    // One dropped in HD keeps that: 4K is what it has.
    db.run(
      "UPDATE episodes SET season = 1, number = 9, dropped = 'hd' WHERE id = ?",
      [id],
    );
    await refresh(series);
    expect(episode(2, 3)).toMatchObject({ id, dropped: "hd" });
  });

  test("a Placeholder Episode that a Grab is fetching stays", async () => {
    const { app, store, series, db, episode, refresh } = await start();
    createLibrary({
      store,
      history: app.history,
      profiles: {} as never,
    }).addPlaceholders(series, [{ season: 1, number: 4 }]);
    db.run(
      `INSERT INTO grabs (id, title_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at)
       VALUES (1, ?, 'g', 'r', 'i', 1, 0, 0, '{}', '{}', 'j', 'downloading', 0, 0)`,
      [series],
    );
    db.run("INSERT INTO grab_episodes (grab_id, episode_id) VALUES (1, ?)", [
      episode(1, 4).id,
    ]);
    await refresh(series);
    expect(episode(1, 4).placeholder_at).not.toBeNull();
  });

  test("a refresh asked for by hand is reported even when it could write nothing", async () => {
    const { db, call, series, refresh } = await start();
    db.run("UPDATE titles SET tmdb_id = 999999 WHERE id = ?", [series]);
    await refresh(series);
    const [event] = (
      await call("GET", `/events?routine=true&kind=title_refreshed`)
    ).body.items;
    expect(event.message).toContain("no longer has");
  });

  test("the changes feed is asked for at most 14 days", async () => {
    const { pass, tmdb } = await start();
    await pass();
    const asked = new URL(
      tmdb.requests.find((r) => r.startsWith("/3/movie/changes"))!,
      "http://x",
    ).searchParams;
    expect(
      (Date.parse(asked.get("end_date")!) -
        Date.parse(asked.get("start_date")!)) /
        86_400_000,
    ).toBeLessThanOrEqual(14);
  });

  test("a frozen Title and one gone upstream keep what is stored", async () => {
    const { db, call, movie, series, refreshed, pass } = await start();
    await call("PATCH", `/titles/${movie}`, { metadata_frozen: true });
    db.run("UPDATE titles SET title = 'Kept', refreshed_at = 0");
    db.run("UPDATE titles SET tmdb_id = 999999 WHERE id = ?", [series]);
    await pass();
    expect(db.query("SELECT DISTINCT title FROM titles").all()).toEqual([
      { title: "Kept" },
    ]);
    expect(refreshed()).toEqual([]);
    expect((await call("POST", "/titles/999999/refresh")).status).toBe(404);
  });

  test("the daily pass refreshes what is stale or reported changed, once a day", async () => {
    const { db, series, pass, refreshed, tmdb } = await start();
    db.run("UPDATE titles SET refreshed_at = 0 WHERE id = ?", [series]);
    await pass();
    expect(refreshed()).toContain(series);
    const asked = tmdb.requests.length;
    await pass();
    expect(tmdb.requests).toHaveLength(asked);
  });
});

describe("Placeholder Episodes qualify", () => {
  const series = {
    mode: "all" as const,
    specials: false,
    seasons: [{ number: 1, monitored: true }],
  };
  const episodes = [1, 2].map((number) => ({
    season: 1,
    number,
    placeholder: false,
  }));
  const of = (numbers: number[], season = 1, about = series) =>
    unlistedOf(about, episodes, season, numbers, 0);

  test("just past the last listed episode of a monitored season", () => {
    expect(of([2, 3, 4])).toEqual({ numbers: [3, 4], why: "qualifies" });
    expect(of([5])).toEqual({ numbers: [5], why: "not_listed" });
    expect(
      of([3], 1, { ...series, seasons: [{ number: 1, monitored: false }] }).why,
    ).toBe("not_listed");
    expect(of([3], 1, { ...series, mode: "none" as never }).why).toBe(
      "not_listed",
    );
    expect(of([1], 2).why).toBe("season_not_listed");
    expect(of([1])).toEqual({ numbers: [], why: "qualifies" });
  });
});

describe("Upcoming", () => {
  test("lists the episodes and Movie dates of the window with where each Version stands", async () => {
    const { call, db, series, movie, episode, file } = await start();
    file(series, [episode(1, 2).id]);
    const agenda = (
      await call("GET", "/upcoming?from=2008-01-20&to=2008-02-10")
    ).body;
    expect(
      agenda.items.map(
        (e: {
          date: string;
          episode: { number: number };
          versions: { hd: { state: string } };
        }) => [e.date, e.episode.number, e.versions.hd.state],
      ),
    ).toEqual([
      ["2008-01-20", 1, "wanted"],
      ["2008-01-27", 2, "filled"],
      ["2008-02-10", 3, "wanted"],
    ]);
    expect(agenda.items[0]).toMatchObject({
      kind: "series",
      released: true,
      release: null,
      episode: { markers: ["series_premiere"] },
    });
    expect(agenda.items[2].episode.markers).toEqual(["season_finale"]);

    const released = (
      await call("GET", "/upcoming?from=2014-11-01&to=2015-03-01")
    ).body.items;
    expect(released.length).toBeGreaterThan(0);
    expect(released[0]).toMatchObject({
      title_id: movie,
      kind: "movie",
      episode: null,
    });

    // Unmonitored ones only when asked for.
    db.run("UPDATE episodes SET monitored = 0");
    expect(
      (await call("GET", "/upcoming?from=2008-01-20&to=2008-01-20")).body.items,
    ).toEqual([]);
    expect(
      (
        await call(
          "GET",
          "/upcoming?from=2008-01-20&to=2008-01-20&unmonitored=true",
        )
      ).body.items,
    ).toMatchObject([{ monitored: false }]);
    expect((await call("GET", "/upcoming?from=2008-02-30")).status).toBe(422);
    expect(
      (await call("GET", "/upcoming?from=2008-02-02&to=2008-02-01")).status,
    ).toBe(422);
    expect((await call("GET", "/upcoming")).body.items).toEqual([]);
  });

  test("lists what has no date yet", async () => {
    const { call, db, movie, series } = await start();
    db.run("DELETE FROM title_release_dates WHERE title_id = ?", [movie]);
    db.run(
      "UPDATE episodes SET air_date = NULL WHERE title_id = ? AND season = 3",
      [series],
    );
    expect((await call("GET", "/upcoming")).body.undated).toMatchObject([
      { title: "Breaking Bad", reason: "no_air_date", episodes: 2 },
      {
        title: "Paddington",
        reason: "no_release_date",
        episodes: null,
        versions: { hd: { state: "unreleased" } },
      },
    ]);
  });

  test("an announced Series whose only monitored episodes were chosen by hand is listed", async () => {
    const { call, db, series } = await start();
    db.run(
      "UPDATE titles SET tvdb_status = 'upcoming', series_monitor = 'none' WHERE id = ?",
      [series],
    );
    db.run("DELETE FROM episodes WHERE title_id = ? AND air_date IS NULL", [
      series,
    ]);
    expect((await call("GET", "/upcoming")).body.undated).toMatchObject([
      { title_id: series, reason: "announced" },
    ]);
  });

  test("recently added counts the files of one Grab as one Import", async () => {
    const { call, db, series, episode, file } = await start();
    const files = [
      file(series, [episode(1, 1).id]),
      file(series, [episode(1, 2).id]),
    ];
    db.run(
      `INSERT INTO grabs (id, title_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, is_upgrade, client_job_id, state, created_at, updated_at)
       VALUES (1, ?, 'g', 'pack', 'i', 1, 0, 10, '{}', '{}', 1, 'j', 'imported', 0, 0)`,
      [series],
    );
    db.run(
      "UPDATE files SET grab_id = 1, score = 10, replaced_score = 4, imported_at = ? WHERE id IN (?, ?)",
      [Date.now(), ...files],
    );
    expect((await call("GET", "/recent")).body).toMatchObject({
      total: 1,
      items: [
        {
          title_id: series,
          files: 2,
          is_upgrade: true,
          score_delta: 6,
          resolution: "hd",
        },
      ],
    });
  });
});
