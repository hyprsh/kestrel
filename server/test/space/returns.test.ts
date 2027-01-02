import { afterEach, describe, expect, test } from "bun:test";
import { renameSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { createInstances } from "../../src/plugins/instances.ts";
import { createRegistry, type Plugin } from "../../src/plugins/plugin.ts";
import { createWatchAhead } from "../../src/requests/watch-ahead.ts";
import { createReturns } from "../../src/space/returns.ts";
import { createSpace } from "../../src/space/space.ts";
import { createTrash } from "../../src/space/trash.ts";
import { harness, write } from "../imports/harness.ts";

const day = 24 * 60 * 60 * 1000;
const closing: { close(): void }[] = [];
afterEach(() => {
  for (const store of closing.splice(0)) store.close();
});

/**
 * An adopted Series: 4 seasons of 3 episodes on the disk in HD, none of them monitored since its mode is "future".
 * Watch-ahead is on.
 */
function setup() {
  const h = harness();
  closing.push(h.store);
  let now = Date.UTC(2030, 0, 1);
  const server = {
    manifest: {
      id: "silo",
      contract: "media_server.v1",
      name: "Silo",
      version: "1",
      fields: [],
    },
    test: async () => ({ message: "" }),
    refresh: async () => {},
    plays: async () => ({ items: [], through: 0 }),
  } as unknown as Plugin;
  const instances = createInstances(h.store, createRegistry<Plugin>([server]));
  const silo = instances.create({ pluginId: "silo", name: "home", config: {} });
  h.db.run(
    "INSERT INTO members (id, name, created_at) VALUES (1, 'Ann', 0); INSERT INTO member_identities (id, member_id, source, account_key, profile_key, name) VALUES (1, 1, 'silo', 'u', 'p', 'Ann')",
  );
  const tmdb = {
    originalTitle: "Dark",
    translations: [],
    aliases: [],
    overview: "",
    posterPath: null,
    genres: [],
    imdbId: null,
    originalLanguage: "en",
    rating: { average: 0, votes: 0 },
    tmdbId: 70523,
    title: "Dark",
    year: 2020,
    runtime: 45,
    tvdbId: 334824,
    ratings: [],
    network: null,
    country: null,
  } as never;
  const listed = [1, 2, 3, 4].flatMap((season) =>
    [1, 2, 3].map((number) => ({
      id: season * 100 + number,
      season,
      number,
      name: `Part ${number}`,
      primaryName: null,
      overview: "",
      aired: `202${season}-01-0${number}`,
    })),
  );
  const tvdb = (episodes = listed) =>
    ({
      id: 334824,
      name: "Dark",
      aliases: [],
      originalLanguage: "eng",
      status: "ended",
      network: null,
      airTime: null,
      airTimezone: null,
      episodes,
    }) as never;
  const id = h.byHand(() =>
    h.library.addSeries({
      tmdb,
      tvdb: tvdb(),
      monitor: "future",
      versions: { hd: "hd-primary" },
      rootFolder: h.tv,
    }),
  );
  const episodeId = (season: number, number: number) =>
    h.one<{ id: number }>(
      "SELECT id FROM episodes WHERE title_id = ? AND season = ? AND number = ?",
      id,
      season,
      number,
    ).id;
  const file = (
    season: number,
    number: number,
    versionId = h.versionOf(id),
  ) => {
    const path = join(h.tv, "Dark", `s${season}e${number}-${versionId}.mkv`);
    write(path, "video");
    const old = new Date(now - 900 * day);
    utimesSync(path, old, old);
    const { id: fileId } = h.one<{ id: number }>(
      "INSERT INTO files (version_id, path, size, release_name, probe, imported_at) VALUES (?, ?, 5, 'r', '{}', 0) RETURNING id",
      versionId,
      path,
    );
    h.db
      .query(
        "INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (?, ?, ?)",
      )
      .run(fileId, versionId, episodeId(season, number));
    return path;
  };
  const paths = new Map(
    listed.map((e) => [`${e.season}x${e.number}`, file(e.season, e.number)]),
  );
  let refs = 0;
  const play = (season: number, episode: number, ref = "s") =>
    h.db
      .query(
        `INSERT INTO plays (source, instance_id, ref, identity_id, kind, item_key, tvdb_id, season, episode, ended_at, completed)
         VALUES ('silo', ?, ?, 1, 'episode', 'k', 334824, ?, ?, ?, 1)`,
      )
      .run(silo.id, `${ref}${++refs}`, season, episode, now);
  const wait = (days: number) => {
    now += days * day;
    h.db
      .query(
        "INSERT OR REPLACE INTO play_positions (instance_id, through, read_at) VALUES (?, 0, ?)",
      )
      .run(silo.id, now);
  };
  // Somebody saw season 1 long ago.
  now -= 500 * day;
  for (const n of [1, 2, 3]) play(1, n);
  wait(500);

  let on = true;
  const clock = () => now;
  const trash = createTrash({
    store: h.store,
    context: h.context,
    library: h.library,
    now: clock,
  });
  const space = createSpace({
    store: h.store,
    library: h.library,
    trash,
    imports: h.context,
    instances,
    readPlays: async () => {},
    watchAheadInstance: () => "home",
    watchAhead: () => on,
    now: clock,
  });
  const requests = {
    watchAheads: () =>
      h
        .all<{ id: number; seasons: string }>(
          "SELECT r.id, json_group_array(s.season) AS seasons FROM requests r JOIN request_seasons s ON s.request_id = r.id GROUP BY r.id",
        )
        .map((r) => ({
          id: r.id,
          titleId: id,
          createdAt: 0,
          seasons: JSON.parse(r.seasons),
        })),
    addSeason: (request: number, _: number, season: number) => {
      h.library.monitorSeason(id, season, { monitored: true });
      h.db
        .query("INSERT INTO request_seasons (request_id, season) VALUES (?, ?)")
        .run(request, season);
    },
  } as never;
  const pass = createWatchAhead({
    store: h.store,
    history: h.history,
    requests,
    returns: createReturns({
      store: h.store,
      context: h.context,
      library: h.library,
      trash,
      now: clock,
    }),
    instance: () => "home",
    on: () => on,
    kickSearch: () => {},
  });
  const remove = (seasons: number[], allButFirst = true) =>
    h.byHand(() =>
      space.delete(
        seasons.map((season) => ({ titleId: id, season })),
        allButFirst,
      ),
    );
  return {
    ...h,
    id,
    paths,
    file,
    episodeId,
    play,
    wait,
    trash,
    space,
    pass: () => h.byHand(pass),
    remove,
    /** A Watch-ahead Request from before all plays, which holds season 1. */
    request: () =>
      h.db.run(
        `INSERT INTO requests (id, source, source_request_id, requester_id, requester_name, title_id, outcome, watch_ahead, created_at) VALUES (7, 's', '1', 'u', 'n', ${id}, 'accepted', 1, 0);
         INSERT INTO request_seasons (request_id, season) VALUES (7, 1)`,
      ),
    refresh: (more: typeof listed = []) =>
      h.library.refreshSeries(id, tmdb, tvdb([...listed, ...more])),
    extra: (season: number, number: number) => ({
      ...listed[0]!,
      id: season * 100 + number,
      season,
      number,
    }),
    switchOff: () => (on = false),
    switchOn: () => (on = true),
    afterFirst: () =>
      space
        .overview()
        .proposals.filter((p) => p.afterFirst)
        .map((p) => p.season)
        .sort(),
    waiting: () =>
      h
        .all<{ season: number }>(
          "SELECT season FROM season_returns ORDER BY season",
        )
        .map((r) => r.season),
    /** The seasons with a file, and those with a monitored episode. */
    there: () =>
      h
        .all<{ season: number }>(
          "SELECT DISTINCT e.season FROM file_episodes f JOIN episodes e ON e.id = f.episode_id ORDER BY 1",
        )
        .map((r) => r.season),
    monitored: () =>
      h
        .all<{ season: number }>(
          "SELECT DISTINCT season FROM episodes WHERE monitored = 1 ORDER BY 1",
        )
        .map((r) => r.season),
    emptyTrash: () =>
      h.byHand(() =>
        trash.deleteNow(trash.list().entries.map((entry) => entry.id)),
      ),
  };
}

describe("all but season 1", () => {
  test("names the later seasons while all of season 1 is on the disk", async () => {
    const h = setup();
    expect(h.afterFirst()).toEqual([2, 3, 4]);
    rmSync(h.paths.get("1x2")!);
    expect(h.afterFirst()).toEqual([]);
    // Looked at again when it is deleted.
    const { deleted, failed } = await h.remove([2]);
    expect(deleted).toBe(0);
    expect(failed[0]!.reason).toContain("season 1");
    expect(h.there()).toEqual([1, 2, 3, 4]);
  });

  test("leaves the later seasons when season 1 is to go as well", async () => {
    const h = setup();
    const { failed } = await h.remove([2, 1]);
    expect(failed).toHaveLength(2);
    expect(h.there()).toEqual([1, 2, 3, 4]);
  });

  test("an adopted Series gets its seasons back one at a time, monitored by nobody before", async () => {
    const h = setup();
    expect(h.monitored()).toEqual([]);
    expect(await h.remove([2, 3, 4])).toMatchObject({ deleted: 3, failed: [] });
    h.emptyTrash();
    expect(h.waiting()).toEqual([2, 3, 4]);
    // Plays from before do not count, nor one alone, nor a mark.
    h.wait(1);
    await h.pass();
    h.play(1, 1);
    h.play(1, 1);
    h.play(1, 2, "mark:");
    await h.pass();
    expect(h.monitored()).toEqual([]);
    h.play(1, 2);
    h.refresh();
    h.db.run("UPDATE search_state SET next_missing_at = 0");
    const started = Date.now() - 1;
    await h.pass();
    await h.pass();
    expect(h.monitored()).toEqual([2]);
    expect(h.waiting()).toEqual([3, 4]);
    const due = h.all<{ season: number }>(
      "SELECT season FROM search_state WHERE next_missing_at > ? ORDER BY season",
      started,
    );
    expect(due).toEqual([{ season: 2 }]);
    // A refresh leaves it monitored and the others waiting; an episode of one that waits is not wanted.
    h.refresh([h.extra(3, 4)]);
    expect(h.monitored()).toEqual([2]);
    h.wait(1);
    h.play(2, 1);
    h.play(2, 2);
    await h.pass();
    expect(h.monitored()).toEqual([2, 3]);
    expect(
      h.one<{ monitored: number }>(
        "SELECT monitored FROM episodes WHERE id = ?",
        h.episodeId(3, 4),
      ).monitored,
    ).toBe(0);
    expect(h.waiting()).toEqual([4]);
  });

  test("a season still in the trash is put back, and the next one follows it", async () => {
    const h = setup();
    await h.remove([2, 3, 4]);
    h.wait(1);
    h.play(1, 1);
    h.play(1, 2);
    await h.pass();
    // As it was: on the disk and not monitored.
    expect(h.there()).toEqual([1, 2]);
    expect(h.monitored()).toEqual([]);
    expect(h.waiting()).toEqual([3, 4]);
    await h.pass();
    expect(h.there()).toEqual([1, 2]);
    h.wait(1);
    h.play(2, 1);
    h.play(2, 3);
    await h.pass();
    expect(h.there()).toEqual([1, 2, 3]);
    expect(h.waiting()).toEqual([4]);
  });

  test("what somebody took out of the trash is fetched again", async () => {
    const h = setup();
    await h.remove([2]);
    const { root_folder, name } = h.one<{ root_folder: string; name: string }>(
      "SELECT e.root_folder, e.id || '/' || f.name AS name FROM trash_entries e JOIN trash_files f ON f.entry_id = e.id WHERE f.path LIKE '%s2e2%'",
    );
    rmSync(join(root_folder, ".kestrel-trash", name));
    h.wait(1);
    h.play(1, 1);
    h.play(1, 2);
    await h.pass();
    expect(
      h.all<{ id: number }>("SELECT id FROM episodes WHERE monitored = 1"),
    ).toEqual([{ id: h.episodeId(2, 2) }]);
  });

  test("comes back in the Versions it was in, and with the episodes it had", async () => {
    const h = setup();
    h.byHand(() => h.library.putVersion(h.id, "uhd", "4k-primary"));
    const uhd = h.one<{ id: number }>(
      "SELECT id FROM versions WHERE resolution = 'uhd'",
    ).id;
    h.db.run("UPDATE episodes SET uhd = 1");
    // Season 2: one episode in HD, one only in 4K, one not there at all.
    h.db.run(
      "DELETE FROM files WHERE path LIKE '%s2e2%' OR path LIKE '%s2e3%'",
    );
    h.file(2, 2, uhd);
    await h.remove([2]);
    h.emptyTrash();
    h.wait(1);
    h.play(1, 1);
    h.play(1, 2);
    await h.pass();
    expect(
      h.all(
        "SELECT number, monitored, uhd, dropped FROM episodes WHERE season = 2 ORDER BY number",
      ),
    ).toEqual([
      { number: 1, monitored: 1, uhd: 0, dropped: null },
      { number: 2, monitored: 1, uhd: 1, dropped: "hd" },
      { number: 3, monitored: 0, uhd: 1, dropped: null },
    ]);
  });

  test("ends for a season once it is undone or monitored, and for all with another mode or without the Title", async () => {
    const h = setup();
    await h.remove([2, 3, 4]);
    const entry = h.trash.list().entries.find((e) => e.season === 2)!;
    await h.byHand(() => h.trash.undo(entry.id));
    expect(h.waiting()).toEqual([3, 4]);
    h.byHand(() =>
      h.library.monitorEpisodes(h.id, [h.episodeId(3, 1)], { monitored: true }),
    );
    expect(h.waiting()).toEqual([4]);
    h.byHand(() => h.library.patch(h.id, { series_monitor: "future" }));
    expect(h.waiting()).toEqual([]);

    const other = setup();
    await other.remove([2]);
    expect(other.waiting()).toEqual([2]);
    other.db.query("DELETE FROM titles WHERE id = ?").run(other.id);
    expect(other.waiting()).toEqual([]);
  });

  test("nothing comes back without the choice, or when it was made with Watch-ahead off", async () => {
    const h = setup();
    await h.remove([2], false);
    h.switchOff();
    await h.remove([3]);
    expect(h.waiting()).toEqual([]);
    h.switchOn();
    await h.remove([4]);
    expect(h.waiting()).toEqual([4]);
    h.switchOff();
    h.wait(1);
    h.play(1, 1);
    h.play(1, 2);
    await h.pass();
    expect(h.waiting()).toEqual([4]);
    h.switchOn();
    await h.pass();
    expect(h.there()).toEqual([1, 4]);
  });

  test("a Request neither brings a season back by old plays nor monitors more of it", async () => {
    const h = setup();
    h.db.run("DELETE FROM files WHERE path LIKE '%s2e3%'");
    h.request();
    await h.remove([2, 3, 4]);
    h.emptyTrash();
    h.wait(1);
    h.switchOff();
    await h.pass();
    h.switchOn();
    await h.pass();
    expect(h.waiting()).toEqual([2, 3, 4]);
    h.play(1, 1);
    h.play(1, 2);
    await h.pass();
    await h.pass();
    expect(h.waiting()).toEqual([3, 4]);
    expect(
      h.all<{ id: number }>("SELECT id FROM episodes WHERE monitored = 1"),
    ).toEqual([{ id: h.episodeId(2, 1) }, { id: h.episodeId(2, 2) }]);
  });

  test("a run that died after putting a season back still fetches what was missing", async () => {
    const h = setup();
    h.db.run(
      "UPDATE episodes SET monitored = 1 WHERE season = 2 AND number = 1",
    );
    await h.remove([2]);
    const { root_folder, name } = h.one<{ root_folder: string; name: string }>(
      "SELECT e.root_folder, e.id || '/' || f.name AS name FROM trash_entries e JOIN trash_files f ON f.entry_id = e.id WHERE f.path LIKE '%s2e2%'",
    );
    rmSync(join(root_folder, ".kestrel-trash", name));
    h.wait(1);
    h.play(1, 1);
    h.play(1, 2);
    const entry = h.trash.list().entries[0]!.id;
    h.db.run("UPDATE season_returns SET started = 1");
    await h.byHand(() => h.trash.undo(entry));
    expect(h.waiting()).toEqual([2]);
    await h.pass();
    expect(h.waiting()).toEqual([]);
    expect(
      h.all<{ id: number }>("SELECT id FROM episodes WHERE monitored = 1"),
    ).toEqual([{ id: h.episodeId(2, 1) }, { id: h.episodeId(2, 2) }]);
  });

  test("each gap waits for the season before it", async () => {
    const h = setup();
    await h.remove([2, 4]);
    h.wait(1);
    for (const season of [1, 3]) for (const n of [1, 2]) h.play(season, n);
    await h.pass();
    expect(h.waiting()).toEqual([4]);
    await h.pass();
    expect(h.waiting()).toEqual([]);

    const other = setup();
    await other.remove([2, 4]);
    other.wait(1);
    for (const n of [1, 2]) other.play(3, n);
    await other.pass();
    expect(other.waiting()).toEqual([2]);
  });

  test("leaves a later season when season 1 goes at the same time", async () => {
    const h = setup();
    const [, later] = await Promise.all([h.remove([1], false), h.remove([2])]);
    expect(later.deleted).toBe(0);
    expect(h.there()).toEqual([2, 3, 4]);
  });

  test("waits until a deletion cut short is finished", async () => {
    const h = setup();
    await h.remove([2]);
    h.db.run("UPDATE trash_entries SET state = 'moving'");
    h.wait(1);
    h.play(1, 1);
    h.play(1, 2);
    await h.pass();
    expect(h.waiting()).toEqual([2]);
    await h.byHand(h.trash.run);
    await h.pass();
    expect(h.waiting()).toEqual([]);
    expect(h.there()).toEqual([1, 2, 3, 4]);
  });

  test("leaves in the trash what was deleted without the choice", async () => {
    const h = setup();
    await h.remove([2], false);
    const again = h.file(2, 1);
    await h.remove([2]);
    h.wait(1);
    h.play(1, 1);
    h.play(1, 2);
    await h.pass();
    expect(
      h.all<{ path: string }>("SELECT path FROM files WHERE path LIKE '%s2e%'"),
    ).toEqual([{ path: again }]);
    expect(h.trash.list().entries.map((e) => e.files)).toEqual([3]);
  });

  test("still comes back when a second deletion moved nothing", async () => {
    const h = setup();
    await h.remove([2]);
    const again = h.file(2, 1);
    await h.remove([2]);
    // As if that run had died before its file moved.
    const { id, root_folder, name } = h.one<{
      id: string;
      root_folder: string;
      name: string;
    }>(
      "SELECT e.id, e.root_folder, f.name FROM trash_entries e JOIN trash_files f ON f.entry_id = e.id ORDER BY e.rowid DESC LIMIT 1",
    );
    renameSync(join(root_folder, ".kestrel-trash", id, name), again);
    h.db
      .query("UPDATE trash_entries SET state = 'moving' WHERE id = ?")
      .run(id);
    await h.byHand(h.trash.run);
    expect(h.trash.list().entries.map((e) => e.files)).toEqual([3]);
    expect(h.waiting()).toEqual([2]);
  });
});
