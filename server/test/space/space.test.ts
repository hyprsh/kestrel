import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  linkSync,
  renameSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
import { join } from "node:path";
import { createInstances } from "../../src/plugins/instances.ts";
import { createRegistry, type Plugin } from "../../src/plugins/plugin.ts";
import { createSpace } from "../../src/space/space.ts";
import { createTrash } from "../../src/space/trash.ts";
import { harness, write } from "../imports/harness.ts";

const day = 24 * 60 * 60 * 1000;
const now = Date.UTC(2030, 0, 1);
const ago = (days: number) => now - days * day;

const closing: { close(): void }[] = [];
afterEach(() => {
  for (const store of closing.splice(0)) store.close();
});

/** A library over real files, with a Silo whose history was just read. */
function setup() {
  const h = harness();
  closing.push(h.store);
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
  const read = (at: number) =>
    h.db
      .query(
        "INSERT OR REPLACE INTO play_positions (instance_id, through, read_at) VALUES (?, 0, ?)",
      )
      .run(silo.id, at);
  read(now);
  let reading = () => {};
  const onRead = (then: () => void) => (reading = then);
  const watchlisted = (kind: string, ids: { tmdb?: number; tvdb?: number }) =>
    h.db
      .query("INSERT INTO watchlisted VALUES (?, ?, ?, ?)")
      .run(silo.id, kind, ids.tmdb ?? null, ids.tvdb ?? null);
  const failReads = () => {
    reading = () => {
      throw new Error("Silo is down");
    };
  };
  const trash = createTrash({
    store: h.store,
    context: h.context,
    library: h.library,
    now: () => now,
  });
  const space = createSpace({
    store: h.store,
    library: h.library,
    trash,
    imports: h.context,
    instances,
    readPlays: async () => reading(),
    watchAheadInstance: () => null,
    now: () => now,
  });
  h.db.run(
    "INSERT INTO members (id, name, created_at) VALUES (1, 'Ann', 0); INSERT INTO member_identities (id, member_id, source, account_key, profile_key, name) VALUES (1, 1, 'silo', 'u', 'p', 'Ann')",
  );
  let refs = 0;
  const played = (
    ids: { tmdb?: number; tvdb?: number },
    days: number,
    episode?: number,
    completed = true,
  ) =>
    h.db
      .query(
        `INSERT INTO plays (source, instance_id, ref, identity_id, kind, item_key, tmdb_id, tvdb_id, season, episode, ended_at, completed)
         VALUES ('silo', ?, ?, 1, ?, 'k', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        silo.id,
        `s${++refs}`,
        episode === undefined ? "movie" : "episode",
        ids.tmdb ?? null,
        ids.tvdb ?? null,
        episode === undefined ? null : 1,
        episode ?? null,
        ago(days),
        completed,
      );
  const file = (
    titleId: number,
    path: string,
    days: number,
    episodeId?: number,
  ) => {
    write(path, "video");
    utimesSync(path, new Date(ago(days)), new Date(ago(days)));
    const { id } = h.one<{ id: number }>(
      "INSERT INTO files (version_id, path, size, release_name, imported_at) VALUES (?, ?, 5, 'r', ?) RETURNING id",
      h.versionOf(titleId),
      path,
      ago(days),
    );
    if (episodeId)
      h.db
        .query(
          "INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (?, ?, ?)",
        )
        .run(id, h.versionOf(titleId), episodeId);
    return path;
  };
  const movie = (tmdbId: number, days: number) => {
    const id = h.movie(`Movie ${tmdbId}`, tmdbId) as unknown as number;
    const path = file(id, join(h.root, `${tmdbId}`, "film.mkv"), days);
    return { id, path };
  };
  const suggested = () =>
    space.overview().proposals.map((p) => [p.titleId, p.season, p.watched]);
  return {
    ...h,
    space,
    played,
    file,
    movie,
    suggested,
    read,
    failReads,
    onRead,
    watchlisted,
  };
}

describe("free up space", () => {
  test("what has gone unwatched longest comes first, never watched or not", () => {
    const h = setup();
    const unplayed = h.movie(1, 100);
    const old = h.movie(2, 500);
    h.played({ tmdb: 2 }, 400);
    h.movie(3, 500);
    h.played({ tmdb: 3 }, 400);
    h.played({ tmdb: 3 }, 20, undefined, false); // Started lately
    // Adopted just now, but the file itself is two years old.
    const adopted = h.movie(4, 0);
    utimesSync(adopted.path, new Date(ago(700)), new Date(ago(700)));
    expect(h.suggested()).toEqual([
      [adopted.id, null, "never"],
      [old.id, null, "all"],
      [unplayed.id, null, "never"],
    ]);
  });

  test("a download is left alone for 30 days, however it got here", () => {
    const h = setup();
    h.played({ tmdb: 99 }, 100);
    h.movie(1, 5); // Downloaded before the Adoption
    const adopted = h.movie(3, 0);
    utimesSync(adopted.path, new Date(ago(40)), new Date(ago(40)));
    const grabbed = h.movie(2, 40);
    h.db.run("UPDATE files SET imported_at = ? WHERE path = ?", [
      ago(5),
      grabbed.path,
    ]);
    h.db.run(
      "INSERT INTO grabs (id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at) VALUES (9, 'g', 'n', 'i', 1, 0, 0, '{}', '{}', 'j', 'imported', 0, 0)",
    );
    h.db.query("UPDATE files SET grab_id = 9 WHERE path = ?").run(grabbed.path);
    expect(h.suggested()).toEqual([[adopted.id, null, "never"]]);
  });

  test("a season counts every play in it, and a series being watched is left alone", async () => {
    const h = setup();
    const id = (await h.series(3)) as unknown as number;
    for (const [i, episode] of h.episodeIds(id).entries())
      h.file(id, join(h.tv, "Dark", `e${i + 1}.mkv`), 900, episode);
    h.played({ tvdb: 334824 }, 400, 14); // Numbered differently by the server
    expect(h.suggested()).toEqual([[id, 1, "partly"]]);
    h.db.run("UPDATE plays SET season = 2, ended_at = ?", [ago(2)]);
    expect(h.suggested()).toEqual([]);
  });

  test("nothing is listed before there is any history", () => {
    const h = setup();
    h.movie(1, 800);
    expect(h.suggested()).toEqual([]);
    h.played({ tmdb: 99 }, 1);
    expect(h.suggested()).toHaveLength(1);
  });

  test("kept, requested, downloading and stale history leave things alone", () => {
    const h = setup();
    const movies = [1, 2, 3, 4, 5].map((id) => h.movie(id, 800));
    h.played({ tmdb: 99 }, 800);
    expect(h.suggested()).toHaveLength(5);
    h.space.setKeep(movies[0]!.id, true);
    h.db
      .query(
        "INSERT INTO requests (source, source_request_id, requester_id, requester_name, title_id, outcome, created_at) VALUES ('silo', '1', 'u', 'n', ?, 'accepted', ?)",
      )
      .run(movies[1]!.id, ago(100));
    h.db
      .query(
        "INSERT INTO grabs (title_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at) VALUES (?, 'g', 'n', 'i', 1, 0, 0, '{}', '{}', 'j', 'downloading', 0, 0)",
      )
      .run(movies[3]!.id);
    expect(
      h
        .suggested()
        .map((p) => p[0])
        .sort(),
    ).toEqual([movies[2]!.id, movies[4]!.id].sort());
    expect(h.space.overview().kept.map((t) => t.title_id)).toEqual([
      movies[0]!.id,
    ]);
    h.read(ago(2));
    expect(h.space.overview()).toMatchObject({
      state: "reading",
      proposals: [],
    });
  });

  test("what is on a watchlist is not suggested, nor deleted once it is on one", async () => {
    const h = setup();
    const [listed, other, late] = [1, 2, 3].map((id) => h.movie(id, 800));
    const show = h.series(1, "Show");
    const { id: episode } = h.one<{ id: number }>(
      "SELECT id FROM episodes WHERE title_id = ? AND season = 1",
      show,
    );
    h.file(show, join(h.root, "Show", "e1.mkv"), 800, episode);
    h.played({ tmdb: 99 }, 800);
    expect(h.suggested()).toHaveLength(4);
    h.watchlisted("movie", { tmdb: 1 });
    // TMDB numbers movies and shows apart: this is not Movie 2.
    h.watchlisted("series", { tmdb: 2 });
    expect(h.suggested().map((p) => p[0])).toEqual(
      expect.arrayContaining([other!.id, late!.id, show]),
    );
    expect(h.suggested()).toHaveLength(3);
    h.watchlisted("series", { tvdb: 334824 });
    expect(h.suggested()).toHaveLength(2);

    // Put on a watchlist after the list was made: the read before the delete finds it.
    h.onRead(() => h.watchlisted("movie", { tmdb: 3 }));
    expect(
      await h.byHand(() =>
        h.space.delete([{ titleId: late!.id, season: null }]),
      ),
    ).toMatchObject({
      deleted: 0,
      failed: [{ title: "Movie 3", reason: "it is no longer suggested" }],
    });
    expect([listed, late].map((m) => existsSync(m!.path))).toEqual([
      true,
      true,
    ]);
  });

  test("a season is listed once it is over, and a half-watched one only after a year", async () => {
    const h = setup();
    const id = (await h.series(3)) as unknown as number;
    const paths = h
      .episodeIds(id)
      .map((episode, i) =>
        h.file(id, join(h.tv, "Dark", `e${i + 1}.mkv`), 900, episode),
      );
    h.played({ tmdb: 99 }, 900);
    expect(h.suggested()).toEqual([[id, 1, "never"]]);
    h.played({ tvdb: 334824 }, 200, 1);
    h.played({ tvdb: 334824 }, 200, 2, false);
    expect(h.suggested()).toEqual([]);
    h.db.run("UPDATE plays SET ended_at = ? WHERE kind = 'episode'", [
      ago(400),
    ]);
    expect(h.suggested()).toEqual([[id, 1, "partly"]]);
    h.played({ tvdb: 334824 }, 400, 2);
    h.played({ tvdb: 334824 }, 40, 3);
    expect(h.suggested()).toEqual([[id, 1, "all"]]);
    h.db.run("UPDATE episodes SET air_date = '2031-01-01' WHERE number = 3");
    expect(h.suggested()).toEqual([]);
    h.db.run("UPDATE episodes SET air_date = '2020-01-03' WHERE number = 3");

    const result = await h.byHand(() =>
      h.space.delete([{ titleId: id, season: 1 }]),
    );
    expect(result).toEqual({ deleted: 1, bytes: 15, failed: [] });
    expect(paths.map((p) => existsSync(p))).toEqual([false, false, false]);
    expect(h.all("SELECT DISTINCT monitored FROM episodes")).toEqual([
      { monitored: 0 },
    ]);
    expect(h.all("SELECT * FROM files")).toEqual([]);
    expect(h.space.overview().trash.entries).toMatchObject([
      { title: "Dark", season: 1, files: 3, size: 15, reachable: true },
    ]);
  });

  test("deleting takes only what is still suggested, and unmonitors it", async () => {
    const h = setup();
    const gone = h.movie(1, 800);
    const watched = h.movie(2, 800);
    const other = h.movie(3, 800);
    h.played({ tmdb: 99 }, 800);
    linkSync(gone.path, join(h.dir, "elsewhere.mkv"));
    // Linked from elsewhere, so deleting it gives nothing back.
    expect(
      h.space.overview().proposals.find((p) => p.titleId === gone.id)!.size,
    ).toBe(0);
    h.played({ tmdb: 2 }, 1); // Watched since the list was made
    const result = await h.byHand(() =>
      h.space.delete([
        { titleId: gone.id, season: null },
        { titleId: watched.id, season: null },
      ]),
    );
    expect(result).toEqual({
      deleted: 1,
      bytes: 0,
      failed: [{ title: "Movie 2", reason: "it is no longer suggested" }],
    });
    expect([gone, watched, other].map((m) => existsSync(m.path))).toEqual([
      false,
      true,
      true,
    ]);
    expect(h.all("SELECT monitored FROM titles ORDER BY id")).toEqual([
      { monitored: 0 },
      { monitored: 1 },
      { monitored: 1 },
    ]);
    expect(h.events().at(-1)).toMatchObject({
      kind: "file_trashed",
      message: "Moved film.mkv to the trash",
      reason: "deleted to free up space",
    });
  });

  test("a symlinked file frees nothing and is as old as what it points to", async () => {
    const h = setup();
    const { id, path } = h.movie(1, 0);
    h.played({ tmdb: 99 }, 800);
    const target = join(h.dir, "elsewhere.mkv");
    renameSync(path, target);
    symlinkSync(target, path);
    expect(h.suggested()).toEqual([]); // As new as its file
    utimesSync(target, new Date(ago(800)), new Date(ago(800)));
    expect(h.space.overview().proposals).toMatchObject([
      { titleId: id, size: 0, arrivedAt: ago(800) },
    ]);
    expect(
      await h.byHand(() => h.space.delete([{ titleId: id, season: null }])),
    ).toEqual({ deleted: 1, bytes: 0, failed: [] });
    expect(existsSync(target)).toBe(true);
  });

  test("nothing goes when the history cannot be read or the disk is away", async () => {
    const h = setup();
    const movie = h.movie(1, 800);
    h.played({ tmdb: 99 }, 800);
    const del = () =>
      h.byHand(() => h.space.delete([{ titleId: movie.id, season: null }]));

    renameSync(h.root, `${h.root}-away`);
    expect((await del()).failed).toEqual([
      { title: "Movie 1", reason: "its Root folder cannot be reached" },
    ]);
    renameSync(`${h.root}-away`, h.root);

    h.failReads();
    expect(await del()).toMatchObject({ deleted: 0 });
    expect(existsSync(movie.path)).toBe(true);
    expect(h.all("SELECT monitored FROM titles")).toEqual([{ monitored: 1 }]);
  });
});
