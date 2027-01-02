import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  linkSync,
  mkdirSync,
  renameSync,
  rmSync,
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
    watchAhead: () => false,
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
    resolution: string | null = null,
  ) =>
    h.db
      .query(
        `INSERT INTO plays (source, instance_id, ref, identity_id, kind, item_key, tmdb_id, tvdb_id, season, episode, ended_at, completed, resolution)
         VALUES ('silo', ?, ?, 1, ?, 'k', ?, ?, ?, ?, ?, ?, ?)`,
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
        resolution,
      );
  const file = (
    titleId: number,
    path: string,
    days: number,
    episodeId?: number,
    versionId = h.versionOf(titleId),
  ) => {
    const uhd = versionId !== h.versionOf(titleId);
    write(path, "video");
    utimesSync(path, new Date(ago(days)), new Date(ago(days)));
    const { id } = h.one<{ id: number }>(
      "INSERT INTO files (version_id, path, size, release_name, probe, imported_at) VALUES (?, ?, 5, 'r', ?, ?) RETURNING id",
      versionId,
      path,
      JSON.stringify({
        ...(uhd
          ? { width: 3840, height: 2160 }
          : { width: 1920, height: 1080 }),
        audio: [],
        hdr: "",
      }),
      ago(days),
    );
    if (episodeId)
      h.db
        .query(
          "INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (?, ?, ?)",
        )
        .run(id, versionId, episodeId);
    return path;
  };
  const movie = (tmdbId: number, days: number) => {
    const id = h.movie(`Movie ${tmdbId}`, tmdbId) as unknown as number;
    const path = file(id, join(h.root, `${tmdbId}`, "film.mkv"), days);
    return { id, path };
  };
  const addUhd = (titleId: number) => {
    h.byHand(() => h.library.putVersion(titleId, "uhd", "4k-primary"));
    return h.one<{ id: number }>(
      "SELECT id FROM versions WHERE title_id = ? AND resolution = 'uhd'",
      titleId,
    ).id;
  };
  const movieWithBoth = (tmdbId: number) => {
    const { id, path } = movie(tmdbId, 800);
    const uhd = join(h.root, `${tmdbId}`, "film.2160p.mkv");
    return { id, hd: path, uhd: file(id, uhd, 800, undefined, addUhd(id)) };
  };
  const report = (titleId: number) =>
    h.db
      .query(
        "INSERT INTO reports (source, source_ref, version_id, target, category, reporter, message, status, note, created_at, updated_at) VALUES ('silo', 'r', ?, 'movie', 'video', 'u', '', 'open', '', 0, 0)",
      )
      .run(h.versionOf(titleId));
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
    addUhd,
    movieWithBoth,
    report,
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

  test("says when it was released, by the year where no date is known", async () => {
    const h = setup();
    h.played({ tmdb: 99 }, 100);
    const ids = [1, 2, 3, 4, 6].map((tmdb) => h.movie(tmdb, 900).id);
    const [dated, disc, yearOnly, unknown, premiered] = ids as [
      number,
      number,
      number,
      number,
      number,
    ];
    h.db.run("DELETE FROM title_release_dates");
    h.db.run("UPDATE titles SET year = 1999");
    h.db.query("UPDATE titles SET year = NULL WHERE id = ?").run(unknown);
    const date = h.db.prepare(
      "INSERT INTO title_release_dates (title_id, country, type, date) VALUES (?, ?, ?, ?)",
    );
    date.run(dated, "FR", 1, "1999-01-02"); // A premiere is no release
    date.run(dated, "US", 4, "1999-09-01");
    date.run(dated, "DE", 3, "1999-05-06");
    date.run(disc, "US", 5, "2012-03-04");
    date.run(premiered, "FR", 1, "1999-09-01");
    date.run(premiered, "US", 3, "2000-03-07");
    const series = (await h.series(5)) as unknown as number;
    for (const [i, episode] of h.episodeIds(series).entries())
      h.file(series, join(h.tv, "Dark", `e${i + 1}.mkv`), 900, episode);
    const first = h.one<{ day: string }>(
      "SELECT min(air_date) AS day FROM episodes WHERE title_id = ? AND season = 1",
      series,
    ).day;
    const released = new Map(
      h.space.overview().proposals.map((p) => [p.titleId, p.releasedOn]),
    );
    expect(released).toEqual(
      new Map([
        [dated, "1999-05-06"],
        [disc, "1999-12-31"],
        [yearOnly, "1999-12-31"],
        [unknown, null],
        [premiered, "2000-03-07"],
        [series, first],
      ]),
    );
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

describe("an unused Version", () => {
  /** A Movie in HD and 4K, both here for two years, with a play long ago so that the history reaches back. */
  function both() {
    const h = setup();
    const id = h.movieWithBoth(1);
    h.played({ tmdb: 99 }, 900);
    const list = () =>
      h.space
        .overview()
        .proposals.map((p) => [p.titleId, p.season, p.copy, p.watched]);
    return { ...h, ...id, list };
  }
  const watch = (
    h: ReturnType<typeof both>,
    days: number,
    in_: string | null,
  ) => h.played({ tmdb: 1 }, days, undefined, true, in_);

  test("the one nobody plays is listed while the other one is played", () => {
    for (const [played, goes] of [
      ["1080p", "uhd"],
      ["720p", "uhd"],
      ["SD", "uhd"],
      ["2160p", "hd"],
      ["4K", "hd"],
      ["4320p", "hd"],
    ] as const) {
      const h = both();
      watch(h, 2, played); // Watched two days ago: no reason to leave the other one
      expect(h.list()).toEqual([[h.id, null, goes, "never"]]);
      watch(h, 500, goes === "uhd" ? "2160p" : "1080p");
      expect(h.list()).toEqual([[h.id, null, goes, "partly"]]);
      expect(h.space.overview().proposals[0]!.lastPlayedAt).toBe(ago(500));
    }
  });

  test("any doubt about which one is played keeps both", () => {
    const cases: Record<string, (h: ReturnType<typeof both>) => void> = {
      "no play of either": () => {},
      "both played": (h) => (watch(h, 9, "1080p"), watch(h, 300, "2160p")),
      "a play without a resolution": (h) => (
        watch(h, 9, "1080p"),
        watch(h, 300, null)
      ),
      "a resolution nobody knows": (h) => (
        watch(h, 9, "1080p"),
        watch(h, 300, "1440p")
      ),
      "a play of the other one that is too old": (h) => watch(h, 366, "1080p"),
      "only a mark of the other one": (h) => {
        watch(h, 9, "1080p");
        h.db.run(
          "UPDATE plays SET ref = 'mark:' || ref WHERE tmdb_id = 1 AND resolution = '1080p'",
        );
      },
      "a history of less than a year": (h) => {
        watch(h, 9, "1080p");
        h.db.run("UPDATE plays SET ended_at = ? WHERE tmdb_id = 99", [
          ago(300),
        ]);
      },
      "a history whose first year is only marks": (h) => {
        watch(h, 9, "1080p");
        h.db.run("UPDATE plays SET ref = 'mark:x' WHERE tmdb_id = 99");
      },
      "the unused one is new here": (h) => {
        watch(h, 9, "1080p");
        utimesSync(h.uhd, new Date(ago(300)), new Date(ago(300)));
        h.db.run("UPDATE files SET imported_at = ? WHERE path = ?", [
          ago(300),
          h.uhd,
        ]);
      },
      "the one that stays is not on the disk": (h) => {
        watch(h, 9, "1080p");
        rmSync(h.hd);
      },
      "the unused one is not on the disk": (h) => {
        watch(h, 9, "1080p");
        rmSync(h.uhd);
      },
      "the one that stays is a link to the unused one": (h) => {
        watch(h, 9, "1080p");
        rmSync(h.hd);
        symlinkSync(h.uhd, h.hd);
      },
      "a broken link in place of the unused one": (h) => {
        watch(h, 9, "1080p");
        rmSync(h.uhd);
        symlinkSync(join(h.dir, "nothing"), h.uhd);
      },
      "a folder in place of the unused one": (h) => {
        watch(h, 9, "1080p");
        rmSync(h.uhd);
        mkdirSync(h.uhd);
        utimesSync(h.uhd, new Date(ago(800)), new Date(ago(800)));
      },
      "a running Import": (h) => {
        watch(h, 9, "1080p");
        h.context.importing = (id) => id === h.id;
      },
      "one was dropped before": (h) => {
        watch(h, 9, "1080p");
        h.db.run("UPDATE titles SET dropped = 'hd'");
      },
      "the one that stays is a Misfit": (h) => {
        watch(h, 9, "1080p");
        h.db.run("UPDATE files SET misfit = 1 WHERE path = ?", [h.hd]);
      },
      "a file whose size Silo calls by the other name": (h) => {
        watch(h, 9, "1080p");
        h.db.run("UPDATE files SET probe = ? WHERE path = ?", [
          JSON.stringify({ width: 2700, height: 1130, audio: [], hdr: "" }),
          h.hd,
        ]);
      },
      "a file of unknown size": (h) => {
        watch(h, 9, "1080p");
        h.db.run("UPDATE files SET probe = NULL WHERE path = ?", [h.uhd]);
      },
      "an open Report": (h) => {
        watch(h, 9, "1080p");
        h.report(h.id);
      },
      Keep: (h) => (watch(h, 9, "1080p"), h.space.setKeep(h.id, true)),
      "a watchlist": (h) => (
        watch(h, 9, "1080p"),
        h.watchlisted("movie", { tmdb: 1 })
      ),
      "a Request this year": (h) => {
        watch(h, 9, "1080p");
        h.db
          .query(
            "INSERT INTO requests (source, source_request_id, requester_id, requester_name, title_id, outcome, created_at) VALUES ('silo', '1', 'u', 'n', ?, 'accepted', ?)",
          )
          .run(h.id, ago(100));
      },
      "a running download": (h) => {
        watch(h, 9, "1080p");
        h.db
          .query(
            "INSERT INTO grabs (title_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at) VALUES (?, 'g', 'n', 'i', 1, 0, 0, '{}', '{}', 'j', 'downloading', 0, 0)",
          )
          .run(h.id);
      },
    };
    for (const [name, doubt] of Object.entries(cases)) {
      const h = both();
      doubt(h);
      expect([name, h.list().filter((p) => p[2] !== null)]).toEqual([name, []]);
    }
  });

  test("a mark of the unused one neither counts as a play nor blocks", () => {
    const h = both();
    watch(h, 9, "1080p");
    watch(h, 9, null);
    h.db.run(
      "UPDATE plays SET ref = 'mark:x' WHERE resolution IS NULL AND tmdb_id = 1",
    );
    expect(h.list()).toEqual([[h.id, null, "uhd", "never"]]);
  });

  test("it is not listed next to the whole Movie", () => {
    const h = both();
    watch(h, 60, "1080p"); // Long enough ago for all of it
    expect(h.list()).toEqual([[h.id, null, null, "all"]]);
  });

  test("its size is what deleting it alone frees, and only its files go", async () => {
    const h = both();
    watch(h, 9, "1080p");
    linkSync(h.uhd, join(h.dir, "elsewhere.mkv"));
    expect(h.space.overview().proposals).toMatchObject([{ size: 0, files: 1 }]);
    rmSync(join(h.dir, "elsewhere.mkv"));
    expect(h.space.overview().proposals).toMatchObject([{ size: 5 }]);
    const del = (copy?: "uhd" | "hd") =>
      h.byHand(() => h.space.delete([{ titleId: h.id, season: null, copy }]));
    // Never the whole Movie, nor the one that is played.
    for (const copy of [undefined, "hd"] as const)
      expect(await del(copy)).toMatchObject({
        deleted: 0,
        failed: [{ reason: "it is no longer suggested" }],
      });
    expect(await del("uhd")).toEqual({ deleted: 1, bytes: 5, failed: [] });
    expect([h.hd, h.uhd].map((p) => existsSync(p))).toEqual([true, false]);
    expect(h.all("SELECT monitored, dropped FROM titles")).toEqual([
      { monitored: 1, dropped: "uhd" },
    ]);
    expect(h.space.overview().trash.entries).toMatchObject([
      { title: "Movie 1", copy: "uhd", files: 1 },
    ]);
    expect(h.list()).toEqual([]);
  });

  test("it stays when the other one goes, or is played, before the delete", async () => {
    const lost: ((h: ReturnType<typeof both>) => void)[] = [
      (h) => rmSync(h.hd),
      (h) => watch(h, 0, "2160p"),
      (h) => watch(h, 0, null),
    ];
    for (const lose of lost) {
      const h = both();
      watch(h, 9, "1080p");
      expect(h.list()).toHaveLength(1);
      h.onRead(() => lose(h));
      expect(
        await h.byHand(() =>
          h.space.delete([{ titleId: h.id, season: null, copy: "uhd" }]),
        ),
      ).toMatchObject({
        deleted: 0,
        failed: [{ reason: "it is no longer suggested" }],
      });
      expect(existsSync(h.uhd)).toBe(true);
    }
  });

  test("of a season, the one that stays has every episode of the one that goes", async () => {
    const h = setup();
    const id = (await h.series(3)) as unknown as number;
    const uhd = h.addUhd(id);
    const [e1, e2, e3] = h.episodeIds(id);
    const at = (name: string) => join(h.tv, "Dark", name);
    for (const [i, e] of [e1, e2].entries()) {
      h.file(id, at(`e${i + 1}.mkv`), 900, e);
      h.file(id, at(`e${i + 1}.2160p.mkv`), 900, e, uhd);
    }
    h.file(id, at("e3.mkv"), 900, e3);
    h.played({ tmdb: 99 }, 900);
    h.played({ tvdb: 334824 }, 5, 1, true, "1080p");
    h.db.run(
      `INSERT OR IGNORE INTO seasons (title_id, number, monitored) VALUES (${id}, 0, 0), (${id}, 2, 0)`,
    );
    const list = () =>
      h.space.overview().proposals.map((p) => [p.season, p.copy, p.files]);
    expect(list()).toEqual([[1, "uhd", 2]]);

    const undo = (change: string, back: string) => {
      h.db.run(change);
      expect([change, list()]).toEqual([change, []]);
      h.db.run(back);
      expect(list()).toHaveLength(1);
    };
    // Played in 4K only, HD would go, but 4K has no episode 3.
    undo(
      "UPDATE plays SET resolution = '2160p'",
      "UPDATE plays SET resolution = '1080p'",
    );
    undo(
      "UPDATE episodes SET air_date = '2031-01-01' WHERE number = 3",
      "UPDATE episodes SET air_date = '2020-01-03'",
    );
    h.played({ tvdb: 334824 }, 5, 1, true, "1080p");
    undo(
      "UPDATE plays SET season = NULL WHERE id = (SELECT max(id) FROM plays)",
      "UPDATE plays SET season = 1 WHERE kind = 'episode'",
    );
    undo(
      "UPDATE episodes SET dropped = 'hd' WHERE number = 3",
      "UPDATE episodes SET dropped = NULL",
    );
    // Specials are never over, and a file of two seasons belongs to both.
    undo("UPDATE episodes SET season = 0", "UPDATE episodes SET season = 1");
    undo(
      "DELETE FROM files WHERE path LIKE '%e3.mkv'; UPDATE episodes SET season = 2 WHERE number = 3; INSERT INTO file_episodes SELECT f.id, f.version_id, e.id FROM files f, episodes e WHERE f.path LIKE '%e2.mkv' AND e.number = 3",
      "DELETE FROM file_episodes WHERE episode_id = (SELECT id FROM episodes WHERE number = 3); UPDATE episodes SET season = 1",
    );
    // A play of another season says nothing of this one.
    h.db.run("UPDATE plays SET season = 2 WHERE kind = 'episode'");
    expect(list().filter((p) => p[1])).toEqual([]);
  });
});
