// A Version that Free up space dropped is not fetched again until someone asks for it.
import { describe, expect, test } from "bun:test";
import { withTrigger } from "../../src/history/trigger.ts";
import { createLibrary } from "../../src/library/service.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import {
  movieRelease,
  startAcquire,
  uhd as movie4k,
  web,
} from "../acquire/rig.ts";
import { release } from "../fakes.ts";

const versions = { hd: "hd-primary", uhd: "4k-primary" };

async function start() {
  const rig = await startAcquire();
  const { store, app } = rig;
  const { db } = store;
  const library = createLibrary({
    store,
    history: app.history,
    profiles: createProfiles({
      store,
      history: app.history,
      snapshot: embeddedSnapshot,
    }),
  });
  const byHand = <T>(run: () => T) =>
    withTrigger({ kind: "person", actor: "admin", via: "test" }, run);
  const drop = (id: number, season: number | null, resolution: "hd" | "uhd") =>
    byHand(() => library.dropCopy(id, season, resolution));
  const movie = async () =>
    (await rig.add("movie", 116149, { versions })).id as number;
  const series = async () =>
    (await rig.add("series", 1396, { versions })).id as number;
  const episodeRelease = (n: number, resolution = "2160p", season = 1) =>
    release(`Breaking.Bad.S0${season}E0${n}.${resolution}.WEB-DL.H264-GRP`, {
      tvdbId: 81189,
      season: `${season}`,
      episode: `${n}`,
      categories: [5040],
      size: 6 * 1024 ** 3,
    });
  const dropped = () =>
    db
      .query<{ number: number }, []>(
        "SELECT number FROM episodes WHERE season = 1 AND dropped = 'uhd' ORDER BY number",
      )
      .all()
      .map((e) => e.number);
  const movieDropped = () =>
    db
      .query<{ dropped: string | null }, []>("SELECT dropped FROM titles")
      .get()!.dropped;
  /** Everything that looks for something by itself. */
  const automatic = async () => {
    db.run("UPDATE search_state SET next_missing_at = 0, next_upgrade_at = 0");
    await rig.loop("rss");
    await rig.loop("search");
  };
  const fileOf = (id: number, resolution: string, episode?: number) => {
    const version = db
      .query<{ id: number }, [number, string]>(
        "SELECT id FROM versions WHERE title_id = ? AND resolution = ?",
      )
      .get(id, resolution)!.id;
    const file = Number(
      db
        .query(
          "INSERT INTO files (version_id, path, size, release_name, score, imported_at) VALUES (?, ?, 1, 'r', -50000, 0)",
        )
        .run(version, `/f/${version}/${episode}`).lastInsertRowid,
    );
    if (episode)
      db.query(
        "INSERT INTO file_episodes (file_id, version_id, episode_id) SELECT ?, ?, id FROM episodes WHERE season = 1 AND number = ?",
      ).run(file, version, episode);
  };
  return {
    ...rig,
    db,
    library,
    byHand,
    drop,
    movie,
    series,
    episodeRelease,
    dropped,
    movieDropped,
    automatic,
    fileOf,
  };
}

describe("a dropped Version", () => {
  test("of a Movie is not fetched again, while the other one is", async () => {
    for (const drop of [false, true]) {
      const r = await start();
      const id = await r.movie();
      if (drop) r.drop(id, null, "uhd");
      expect(r.library.detail(id).versions).toMatchObject({
        hd: { state: "wanted" },
        uhd: { state: drop ? "unmonitored" : "wanted" },
      });
      r.fake.releases = [movieRelease(movie4k), movieRelease(web)];
      await r.automatic();
      expect(r.added.toSorted()).toEqual(drop ? [web] : [web, movie4k]);
      expect(r.movieDropped()).toBe(drop ? "uhd" : null);
    }
  });

  test("is not fetched by the RSS feed alone, nor by a search alone", async () => {
    for (const loop of ["rss", "search"]) {
      const r = await start();
      const film = await r.movie();
      const show = await r.series();
      r.drop(film, null, "uhd");
      r.drop(show, 1, "uhd");
      r.fake.releases = [
        movieRelease(movie4k),
        r.episodeRelease(1),
        r.episodeRelease(2, "1080p"),
      ];
      r.db.run("UPDATE search_state SET next_missing_at = 0");
      await r.loop(loop);
      expect([loop, r.added]).toEqual([loop, [r.fake.releases[2]!.title]]);
    }
  });

  test("is not upgraded, should it hold a file", async () => {
    for (const drop of [false, true]) {
      const r = await start();
      const film = await r.movie();
      const show = await r.series();
      for (const resolution of ["hd", "uhd"]) {
        r.fileOf(film, resolution);
        r.fileOf(show, resolution, 1);
      }
      if (drop) {
        r.drop(film, null, "uhd");
        r.drop(show, 1, "uhd");
      }
      r.fake.releases = [movieRelease(movie4k), r.episodeRelease(1)];
      await r.automatic();
      expect(r.added).toHaveLength(drop ? 0 : 2);
    }
  });

  test("is not fetched by a search that was running when it was dropped", async () => {
    for (const kind of ["movie", "series"] as const)
      for (const held of [false, true])
        for (const during of ["search", "fetch"]) {
          const r = await start();
          const id = await r[kind]();
          const season = kind === "movie" ? null : 1;
          // All of it, so that only an Upgrade is looked for.
          if (held)
            for (const episode of season ? [1, 2, 3] : [undefined])
              r.fileOf(id, "uhd", episode);
          r.fake.releases = [movieRelease(movie4k), r.episodeRelease(1)];
          let dropped = 0;
          const drop = () => {
            if (!dropped++) r.drop(id, season, "uhd");
          };
          if (during === "search") r.fake.before = async () => drop();
          else {
            const { fetch } = r.fake.plugin;
            r.fake.plugin.fetch = (...args) => (drop(), fetch(...args));
          }
          r.db.run(
            "UPDATE search_state SET next_missing_at = 0, next_upgrade_at = 0",
          );
          // RSS plans an Upgrade of an episode from what it just read.
          await r.loop(held && season ? "rss" : "search");
          expect([kind, held, during, dropped > 0]).toEqual([
            kind,
            held,
            during,
            true,
          ]);
          expect([kind, held, during, r.added]).toEqual([
            kind,
            held,
            during,
            [],
          ]);
        }
  });

  test("takes no new episode of that season, listed or not", async () => {
    const r = await start();
    const id = await r.series();
    r.drop(id, 1, "uhd");
    r.library.addPlaceholders(id, [{ season: 1, number: 4 }]);
    expect(r.dropped()).toEqual([1, 2, 3, 4]);
    r.fake.releases = [r.episodeRelease(4), r.episodeRelease(5)];
    await r.automatic();
    expect(r.added).toEqual([]);
    expect(r.dropped()).toEqual([1, 2, 3, 4]); // Nor was one made for it
    // In HD they come as before.
    r.fake.releases = [
      r.episodeRelease(4, "1080p"),
      r.episodeRelease(5, "1080p"),
    ];
    await r.automatic();
    expect(r.added).toHaveLength(2);
    expect(r.dropped()).toEqual([1, 2, 3, 4, 5]);
  });

  test("comes back for what someone grabs by hand, and for no more", async () => {
    const r = await start();
    const show = await r.series();
    r.drop(show, 1, "uhd");
    r.fake.releases = [r.episodeRelease(2)];
    const { items } = await r.acquire.releases(show, "uhd", { season: 1 });
    await r.acquire.grab(show, "uhd", items[0]!.entry.id, true);
    expect(r.added).toHaveLength(1);
    expect(r.dropped()).toEqual([1, 3]);

    const film = await r.movie();
    r.drop(film, null, "uhd");
    r.fake.releases = [movieRelease(movie4k)];
    const found = await r.acquire.releases(film, "uhd", {});
    await r.acquire.grab(film, "uhd", found.items[0]!.entry.id, true);
    expect(r.library.detail(film).versions.uhd).toBeTruthy();
    expect(
      r.db.query("SELECT dropped FROM titles WHERE id = ?").get(film),
    ).toEqual({ dropped: null });
  });

  test("comes back when someone turns it on, not when they turn on the other one", async () => {
    const r = await start();
    const id = await r.series();
    const again = () => r.drop(id, 1, "uhd");
    const season = (body: object) =>
      r.call("PATCH", `/titles/${id}/seasons/1`, body);
    const shown = async () =>
      (await r.call("GET", `/titles/${id}`)).body.seasons.find(
        (s: { number: number }) => s.number === 1,
      ).uhd;

    again();
    expect(await shown()).toBe(false);
    await season({ monitored: true });
    await season({ uhd: false });
    expect(r.dropped()).toEqual([1, 2, 3]);
    await season({ uhd: true });
    expect([r.dropped(), await shown()]).toEqual([[], true]);

    r.drop(id, 1, "hd");
    const droppedHd = () =>
      r.db.query("SELECT 1 FROM episodes WHERE dropped = 'hd'").all().length;
    expect(droppedHd()).toBe(3);
    await season({ uhd: true });
    expect(droppedHd()).toBe(3);
    await season({ monitored: true });
    expect(droppedHd()).toBe(0);

    const film = await r.movie();
    r.drop(film, null, "hd");
    await r.call("PATCH", `/titles/${film}`, { monitored: false });
    await r.call("PATCH", `/titles/${film}`, { monitored: true });
    expect(
      r.db
        .query("SELECT monitored, dropped FROM titles WHERE id = ?")
        .get(film),
    ).toEqual({ monitored: 1, dropped: null });
  });

  test("comes back with the Version removed and added, and with a Request for it only", async () => {
    const r = await start();
    const id = await r.movie();
    const ask = (n: number, resolutions: string[]) =>
      r.call("POST", "/requests", {
        source: "silo",
        source_request_id: `${n}`,
        requester: { id: "u1", name: "Ada" },
        title: { kind: "movie", tmdb_id: 116149 },
        resolutions: resolutions.map((resolution) => ({ resolution })),
      });
    r.drop(id, null, "uhd");
    expect((await ask(1, ["hd"])).status).toBeLessThan(300);
    expect(r.movieDropped()).toBe("uhd");
    expect((await ask(2, ["uhd"])).status).toBeLessThan(300);
    expect(r.movieDropped()).toBeNull();

    r.drop(id, null, "uhd");
    r.byHand(() => r.library.removeVersion(id, "uhd"));
    expect(r.movieDropped()).toBeNull();
  });
});
