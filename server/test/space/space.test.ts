import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, linkSync, renameSync } from "node:fs";
import { join } from "node:path";
import { createInstances } from "../../src/plugins/instances.ts";
import { createRegistry, type Plugin } from "../../src/plugins/plugin.ts";
import { createDocuments } from "../../src/settings/documents.ts";
import { createSpace } from "../../src/space/space.ts";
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
  const failReads = () => {
    reading = () => {
      throw new Error("Silo is down");
    };
  };
  const space = createSpace({
    store: h.store,
    documents: createDocuments(h.store),
    library: h.library,
    organiser: h.organiser,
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
    space
      .overview()
      .proposals.map((p) => [p.titleId, p.season, p.rule])
      .sort();
  return { ...h, space, played, file, movie, suggested, read, failReads };
}

describe("free up space", () => {
  test("a Movie nobody played for 180 days, or not for 365, is suggested", () => {
    const h = setup();
    const unplayed = h.movie(1, 200);
    h.movie(2, 100); // Unplayed, but only just arrived
    const old = h.movie(3, 500);
    h.played({ tmdb: 3 }, 400);
    h.movie(4, 500);
    h.played({ tmdb: 4 }, 400);
    h.played({ tmdb: 4 }, 30, undefined, false); // Somebody started it lately
    // Found on disk not long ago, but played over a year ago: it was there then.
    const adopted = h.movie(5, 10);
    h.played({ tmdb: 5 }, 700);
    expect(h.suggested()).toEqual([
      [unplayed.id, null, "never_played"],
      [old.id, null, "not_played_lately"],
      [adopted.id, null, "not_played_lately"],
    ]);
    h.space.setRules({ never_played: false });
    expect(h.suggested()).toHaveLength(2);
  });

  test("nothing is called never played on less history than the rule's window", () => {
    const h = setup();
    h.movie(1, 200);
    h.movie(2, 200);
    expect(h.suggested()).toEqual([]); // No history at all
    h.played({ tmdb: 2 }, 20);
    expect(h.suggested()).toEqual([]);
    h.played({ tmdb: 2 }, 181);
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
    expect(h.suggested()).toEqual([
      [movies[2]!.id, null, "never_played"],
      [movies[4]!.id, null, "never_played"],
    ]);
    expect(h.space.overview().kept.map((t) => t.title_id)).toEqual([
      movies[0]!.id,
    ]);
    h.read(ago(2));
    expect(h.space.overview()).toMatchObject({
      state: "reading",
      proposals: [],
    });
  });

  test("a season is suggested only when it is over and every episode held was watched", async () => {
    const h = setup();
    const id = (await h.series(3)) as unknown as number;
    const paths = h
      .episodeIds(id)
      .map((episode, i) =>
        h.file(id, join(h.tv, "Dark", `e${i + 1}.mkv`), 900, episode),
      );
    h.played({ tvdb: 334824 }, 500, 1);
    h.played({ tvdb: 334824 }, 500, 2);
    h.played({ tvdb: 334824 }, 500, 3, false);
    expect(h.suggested()).toEqual([]);
    h.played({ tvdb: 334824 }, 450, 3);
    expect(h.suggested()).toEqual([[id, 1, "not_played_lately"]]);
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
      kind: "delete",
      reason: "deleted to free up space",
    });
  });

  test("an episode nobody has seen keeps its season, held or not", async () => {
    const h = setup();
    const id = (await h.series(2)) as unknown as number;
    h.file(id, join(h.tv, "Dark", "e1.mkv"), 900, h.episodeIds(id)[0]);
    h.played({ tvdb: 334824 }, 500, 1);
    expect(h.suggested()).toEqual([]);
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
