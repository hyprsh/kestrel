/** The search for Albums that Kestrel makes by itself. */
import { afterEach, beforeEach, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clearOnes } from "../../src/music/auto.ts";
import type { AlbumRelease } from "../../src/music/grab.ts";
import { startApp, tempDir } from "../support.ts";
import { flac, mp3, newznab, sabnzbd } from "./fakes.ts";

const day = 24 * 60 * 60_000;
const sab = sabnzbd();
const indexer = newznab();
const second = newznab();
const flac24 = "The Examples-Paper Boats-24BIT-WEB-FLAC-2004-GRP";
const v0 = "The Examples-Paper Boats-CD-MP3-V0-2004-OTHER";
const offer = (name: string, size = 400_000_000, category = 3040) => ({
  name,
  size,
  category,
});

let app: ReturnType<typeof startApp>;
let call: Awaited<ReturnType<typeof app.admin>>;
let dir: string;
let music: string;

beforeEach(async () => {
  Object.assign(sab, {
    jobs: [],
    categories: ["movies", "tv", "music"],
    down: false,
    added: async () => {},
    deleting: async () => {},
    listing: async () => {},
    configured: async () => {},
  });
  for (const i of [indexer, second])
    Object.assign(i, {
      gone: false,
      broken: false,
      searched: 0,
      fetching: async () => {},
      searching: async () => {},
      offers: [],
    });
  indexer.offers = [offer(flac), offer(mp3, 400_000_000, 3010)];
  dir = tempDir();
  music = join(dir, "media/music");
  sab.completeDir = join(dir, "complete");
  mkdirSync(music, { recursive: true });
  app = startApp({
    dir,
    music: {
      gapMs: 1,
      fetch: async () => Response.json({ releases: [] }),
    },
    audioProber: async (path) => {
      const { minutes, track } = JSON.parse(readFileSync(path, "utf8"));
      return {
        durationMs: minutes * 60_000,
        codec: "flac",
        bitrate: 900_000,
        bitDepth: 16,
        disc: null,
        track,
        title: "Fold",
      };
    },
  });
  call = await app.admin();
  await call("PATCH", "/settings/root-folders", { music: [music] });
  for (const body of [
    { plugin_id: "sabnzbd", name: "S", config: { url: sab.url, api_key: "k" } },
    ...[indexer, second].map((i, n) => ({
      plugin_id: "newznab",
      name: `I${n}`,
      config: {
        url: i.url,
        api_key: "k",
        search_gap_seconds: 0,
        // Without one a sweep keeps 10 s between two requests.
        api_requests_per_day: 1000,
      },
    })),
  ])
    expect((await call("POST", "/plugin-instances", body)).status).toBe(201);
  addAlbum(1);
});
afterEach(() => {
  setSystemTime();
  return app.stop();
});

function addAlbum(id: number, title = "Paper Boats", year = 2004) {
  app.store.db.run(
    "INSERT INTO albums (id, mbid, release_mbid, artist, title, type, year, added_at) VALUES (?, ?, 'r', 'The Examples', ?, 'Album', ?, ?)",
    [id, `m${id}`, title, year, Date.now()],
  );
  app.store.db.run(
    "INSERT INTO album_tracks (album_id, disc, number, title, artist, length_ms) VALUES (?, 1, 1, 'Fold', 'The Examples', 2400000)",
    [id],
  );
}
const search = () => app.app.jobs.pass("search");
const row = (id = 1) =>
  app.store.db
    .query<
      {
        next_search_at: number | null;
        last_search_at: number | null;
        search_failures: number;
        tries: number;
      },
      [number]
    >(
      "SELECT next_search_at, last_search_at, search_failures, tries FROM albums WHERE id = ?",
    )
    .get(id)!;
const inDays = (id = 1) =>
  Math.round(((row(id).next_search_at! - Date.now()) / day) * 100) / 100;
const makeDue = () =>
  app.store.db.run("UPDATE albums SET next_search_at = 1, last_search_at = 1");
const grabs = () =>
  app.store.db
    .query<{ release_name: string; state: string; failure: string | null }, []>(
      "SELECT release_name, state, failure FROM grabs ORDER BY id",
    )
    .all();
const names = () => grabs().map((g) => g.release_name);
const searches = () => indexer.searched;
const page = async () => (await call("GET", "/music/albums/1")).body;
const stoppedRow = async () =>
  (await call("GET", "/attention")).body.rows.find(
    (r: { kind: string }) => r.kind === "album_search_stopped",
  );

/** The download that runs fails. */
async function failDownload() {
  Object.assign(sab.jobs.at(-1)!, { status: "Failed", message: "missing" });
  await app.app.jobs.pass("downloads");
}
/** The download that runs ends with these files, and is imported. */
async function finish(files: Record<string, string>) {
  const job = sab.jobs.at(-1)!;
  const storage = join(sab.completeDir, job.id);
  mkdirSync(storage, { recursive: true });
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(storage, name), text);
  Object.assign(job, { status: "Completed", storage });
  await app.app.jobs.pass("downloads");
  await app.app.jobs.pass("import");
}
const whole = { "a.flac": JSON.stringify({ minutes: 40, track: 1 }) };
const wrong = { "a.flac": JSON.stringify({ minutes: 7, track: 1 }) };

async function byHand(name = flac) {
  const { items } = (await call("GET", "/music/albums/1/releases")).body;
  const { id } = items.find((i: { name: string }) => i.name === name);
  const sent = await call("POST", `/music/albums/1/releases/${id}/grab`);
  expect(sent.status).toBe(201);
  return sent.body.grab_id as number;
}

test("a new album is searched for and its best clear Release grabbed and filed", async () => {
  expect((await page()).search).toEqual({
    last_at: null,
    next_at: null,
    stopped: false,
  });
  await search();
  expect(grabs()).toMatchObject([{ release_name: flac, state: "sent" }]);
  expect((await call("GET", "/grabs/1/steps")).body.grabbed_by).toBe(
    "by_search",
  );
  const { message, data } = (
    await call("GET", "/events?kind=search&routine=true")
  ).body.items[0];
  expect(message).toBe(
    "Searched the indexers for Paper Boats by The Examples: grabbed 1 Release",
  );
  expect(data).toMatchObject({ releases: 2, grabbed: 1, result: "grabbed" });
  // On its way, and then there: never searched for.
  const before = searches();
  makeDue();
  await search();
  await finish(whole);
  expect(grabs()).toMatchObject([{ state: "imported" }]);
  makeDue();
  await search();
  expect(searches()).toBe(before);
  expect((await page()).search).toBeNull();
});

test("nothing is searched for while Music is off or Grabs are paused, and it stays due", async () => {
  await call("PATCH", "/settings/root-folders", { music: [] });
  await search();
  await call("PATCH", "/settings/root-folders", { music: [music] });
  await call("PATCH", "/settings/pause-grabs", { paused: true });
  await search();
  expect(searches()).toBe(0);
  expect(row().next_search_at).toBeNull();
  await call("PATCH", "/settings/pause-grabs", { paused: false });
  await search();
  expect(names()).toEqual([flac]);
});

test("an album that is not monitored, or whose folder is there, is not searched for", async () => {
  expect(
    (await call("PATCH", "/music/albums/1", { monitored: false })).status,
  ).toBe(204);
  await search();
  expect((await page()).monitored).toBe(false);
  await call("PATCH", "/music/albums/1", { monitored: true });
  mkdirSync(join(music, "The Examples/Paper Boats"), { recursive: true });
  writeFileSync(join(music, "The Examples/Paper Boats/x.mp3"), "x");
  await search();
  expect(searches()).toBe(0);
  expect((await page()).search).toBeNull();
});

test("the times are those of a Title: a new album often, an old one rarely", async () => {
  indexer.offers = [];
  addAlbum(2, "Tin Cars", new Date().getUTCFullYear());
  await search();
  expect([inDays(1), inDays(2)]).toEqual([1, 1]);
  const old = Date.now() - 2 * day;
  app.store.db.run(
    "UPDATE albums SET added_at = ?, next_search_at = 1, last_search_at = 1",
    [old],
  );
  await search();
  expect([inDays(1), inDays(2)]).toEqual([30, 1]);
});

test("an indexer that does not answer is asked again after 15 minutes, doubling", async () => {
  indexer.offers = [];
  indexer.broken = true;
  const wait = () =>
    Math.round((row().next_search_at! - row().last_search_at!) / 60_000);
  await search();
  expect([wait(), row().search_failures]).toEqual([15, 1]);
  makeDue();
  await search();
  expect([wait(), row().search_failures]).toEqual([30, 2]);
});

test("while SABnzbd cannot be reached no indexer is asked", async () => {
  sab.down = true;
  await search();
  expect(searches()).toBe(0);
  expect(row().search_failures).toBe(1);
  sab.down = false;
  makeDue();
  await search();
  expect(names()).toEqual([flac]);
});

test("a failed Release is followed by the next one of the same search, three in a row at most", async () => {
  indexer.offers = [
    offer(mp3, 400_000_000, 3010),
    offer(flac24, 900_000_000),
    offer(flac),
    offer(v0, 400_000_000, 3010),
  ];
  // The same upload on another indexer, 5 % larger.
  second.offers = [offer(flac, 420_000_000), offer(flac24, 940_000_000)];
  await search();
  const asked = searches();
  expect(names()).toEqual([flac]);
  await failDownload();
  await search();
  expect(names()).toEqual([flac, flac24]);
  // Its tracks do not fit: blocklisted, its files gone.
  await finish(wrong);
  expect(grabs()[1]).toMatchObject({
    state: "failed",
    failure: "not_the_album",
  });
  expect((await page()).failed.message).toContain("not the tracks");
  expect(sab.jobs).toEqual([]);
  await search();
  expect(names()).toHaveLength(3);
  expect(await stoppedRow()).toBeUndefined();
  await finish({ "readme.txt": "x" });
  expect(grabs()[2]).toMatchObject({ failure: "no_music" });
  expect(
    (await call("GET", "/blocklist")).body.items.map(
      (b: { release_name: string }) => b.release_name,
    ),
  ).toHaveLength(3);
  // A person is asked, and nothing more is done.
  makeDue();
  await search();
  expect(names()).toHaveLength(3);
  expect(searches()).toBe(asked);
  expect((await page()).search.stopped).toBe(true);
  const attention = await stoppedRow();
  expect(attention.message).toBe(
    "Kestrel tried 3 Releases of Paper Boats by The Examples and none fit",
  );

  const keep = attention.actions.find(
    (a: { key: string }) => a.key === "keep_searching",
  );
  expect((await call("POST", keep.path)).status).toBe(204);
  expect(await stoppedRow()).toBeUndefined();
  await search();
  expect(searches()).toBeGreaterThan(asked);
  // The fourth, and none it had before.
  expect(new Set(names()).size).toBe(4);
});

test("an Import that fits ends the run of bad ones, and so does a Grab by hand", async () => {
  app.store.db.run("UPDATE albums SET tries = 2");
  await search();
  await finish(whole);
  expect(row().tries).toBe(0);
  app.store.db.run("DELETE FROM album_files");
  app.store.db.run("UPDATE albums SET tries = 3, title = 'Other'");
  app.store.db.run("UPDATE albums SET title = 'Paper Boats'");
  Bun.spawnSync(["rm", "-r", join(music, "The Examples")]);
  await byHand(mp3);
  expect(row().tries).toBe(0);
});

test("what a person grabbed waits for them, and nothing follows it at once", async () => {
  await byHand();
  await finish(wrong);
  expect(grabs()).toMatchObject([{ state: "importing" }]);
  await search();
  expect(names()).toEqual([flac]);
  expect((await call("POST", "/grabs/1/discard")).status).toBe(204);
  await search();
  expect(names()).toEqual([flac]);
  expect(inDays()).toBeGreaterThanOrEqual(1);
  // Later the next one, not that one again.
  makeDue();
  await search();
  expect(names()).toEqual([flac, mp3]);
});

test("a canceled Grab is not made again, and one canceled and blocklisted is followed by the next best", async () => {
  await search();
  expect(
    (await call("POST", "/grabs/1/cancel", { blocklist: false })).status,
  ).toBe(204);
  await search();
  expect(names()).toEqual([]);
  makeDue();
  await search();
  expect(names()).toEqual([mp3]);

  indexer.offers.push(offer(v0, 400_000_000, 3010));
  const id = app.store.db
    .query<{ id: number }, []>("SELECT id FROM grabs")
    .get()!.id;
  await call("POST", `/grabs/${id}/cancel`, { blocklist: true });
  await search();
  // The last search did not have the third one.
  expect(names()).toEqual([]);
  makeDue();
  await search();
  expect(names()).toEqual([v0]);
});

test("a Grab canceled while the indexers are asked puts that search off too", async () => {
  await call("GET", "/music/albums/1/releases");
  indexer.searching = async () => {
    indexer.searching = async () => {};
    await call("POST", `/grabs/${await byHand()}/cancel`, { blocklist: false });
  };
  await search();
  expect(names()).toEqual([]);
  expect(row().last_search_at).not.toBeNull();
  expect(inDays()).toBeGreaterThanOrEqual(1);
});

test("an album whose search ends after Music was switched off stays due", async () => {
  indexer.searching = async () => {
    indexer.searching = async () => {};
    await call("PATCH", "/settings/root-folders", { music: [] });
  };
  await search();
  expect(names()).toEqual([]);
  expect(row().next_search_at).toBeNull();
  await call("PATCH", "/settings/root-folders", { music: [music] });
  await search();
  expect(names()).toEqual([flac]);
});

test("one that ends with Music off stays due too when an indexer did not answer", async () => {
  second.broken = true;
  indexer.searching = async () => {
    indexer.searching = async () => {};
    await call("PATCH", "/settings/root-folders", { music: [] });
  };
  await search();
  expect(row()).toMatchObject({ next_search_at: null, search_failures: 0 });
});

test("an album whose folder was deleted by hand is searched for again", async () => {
  await search();
  await finish(whole);
  expect((await page()).search).toBeNull();
  Bun.spawnSync(["rm", "-r", join(music, "The Examples")]);
  // Of an empty music folder nobody knows whether its disk is there.
  makeDue();
  await search();
  expect(names()).toEqual([flac]);
  expect((await page()).search).toBeNull();
  mkdirSync(join(music, "Others"));
  expect((await page()).search).not.toBeNull();
  makeDue();
  await search();
  expect(names()).toEqual([flac, flac]);
});

test("the other albums stay due when Music is switched off during a search", async () => {
  await search();
  await finish(whole);
  Bun.spawnSync(["rm", "-r", join(music, "The Examples")]);
  mkdirSync(join(music, "Others"));
  addAlbum(2, "Tin Cars");
  makeDue();
  app.store.db.run("UPDATE albums SET next_search_at = NULL WHERE id = 2");
  indexer.searching = async () => {
    indexer.searching = async () => {};
    await call("PATCH", "/settings/root-folders", { music: [] });
  };
  await search();
  expect([row(1).next_search_at, row(2).next_search_at]).toEqual([1, null]);
});

test("no indexer is asked once Grabs are paused while SABnzbd answers", async () => {
  sab.configured = async () => {
    sab.configured = async () => {};
    await call("PATCH", "/settings/pause-grabs", { paused: true });
  };
  await search();
  expect(searches()).toBe(0);
  expect(row().next_search_at).toBeNull();
});

test("a full disk says nothing against a Release: it is tried again a day later", async () => {
  await search();
  Object.assign(sab.jobs.at(-1)!, {
    status: "Failed",
    message: "Unpacking failed, write error or disk is full?",
  });
  // It took longer than until the next search.
  makeDue();
  await app.app.jobs.pass("downloads");
  await search();
  expect(grabs()).toMatchObject([{ failure: "download_failed" }]);
  expect(row().tries).toBe(0);
  expect(inDays()).toBe(1);
  expect((await call("GET", "/blocklist")).body.items).toEqual([]);
  makeDue();
  await search();
  expect(names()).toEqual([flac, flac]);
});

test("a cancel or discard that is refused changes nothing about the search", async () => {
  await search();
  await failDownload();
  const before = row();
  expect(
    (await call("POST", "/grabs/1/cancel", { blocklist: false })).status,
  ).toBeGreaterThanOrEqual(400);
  expect(
    (await call("POST", "/grabs/1/discard")).status,
  ).toBeGreaterThanOrEqual(400);
  expect(row()).toEqual(before);
  await search();
  expect(names()).toEqual([flac, mp3]);
});

test("the Grab that follows a canceled one is not taken for it", async () => {
  await search();
  sab.listing = async () => {
    sab.listing = async () => {};
    await call("POST", "/grabs/1/cancel", { blocklist: true });
    await search();
  };
  await app.app.jobs.pass("downloads");
  expect(grabs()).toEqual([
    { release_name: mp3, state: "sent", failure: null },
  ]);
  expect(row().tries).toBe(0);
});

test("many albums added at once are searched for a few at a time", async () => {
  indexer.offers = [];
  for (let id = 2; id <= 20; id++) addAlbum(id, `Album ${id}`);
  for (let i = 0; i < 4; i++) await search();
  const done = () =>
    app.store.db
      .query<{ n: number }, []>(
        "SELECT count(*) AS n FROM albums WHERE last_search_at IS NOT NULL",
      )
      .get()!.n;
  expect(done()).toBe(5);
  setSystemTime(Date.now() + 5 * 60_000);
  await search();
  await search();
  expect(done()).toBe(10);
});

test("the daily budget stop holds for albums, new ones too, and is told once", async () => {
  indexer.offers = [];
  for (let id = 2; id <= 4; id++) addAlbum(id, `Album ${id}`);
  for (const { id, plugin_id, config } of (
    await call("GET", "/plugin-instances")
  ).body.items)
    if (plugin_id === "newznab")
      await call("PATCH", `/plugin-instances/${id}`, {
        config: { ...config, api_requests_per_day: 1 },
      });
  for (let i = 0; i < 3; i++) await search();
  expect(searches()).toBe(1);
  const { items } = (
    await call("GET", "/events?kind=search_skipped&routine=true")
  ).body;
  expect(items).toHaveLength(1);
  expect(items[0].message).toStartWith(
    "3 due album searches did not run, as every indexer has used 80 % of its daily search budget: Album ",
  );
});

test("an album no longer monitored when its NZB comes is left alone", async () => {
  indexer.fetching = async () => {
    indexer.fetching = async () => {};
    await call("PATCH", "/music/albums/1", { monitored: false });
  };
  await search();
  expect(grabs()).toEqual([]);
  expect(sab.jobs).toEqual([]);
});

test("only a Release that is clearly the whole album is taken", () => {
  const release = (over: {
    title?: string;
    size?: number;
    quality?: AlbumRelease["quality"];
    extra?: string;
    blocked?: boolean;
    at?: number;
  }) =>
    ({
      id: "x",
      quality: over.quality ?? "flac",
      extra: over.extra ?? "",
      blocked: over.blocked ?? false,
      release: {
        title: over.title ?? flac,
        size: over.size ?? 400_000_000,
        publishDate: over.at ?? 1,
      },
    }) as AlbumRelease;
  const taken = (r: AlbumRelease, had: string[] = []) =>
    clearOnes([r], new Set(had)).length === 1;
  expect(taken(release({}))).toBe(true);
  for (const quality of ["unknown", "low"] as const)
    expect(taken(release({ quality }))).toBe(false);
  expect(taken(release({ extra: "live" }))).toBe(false);
  expect(taken(release({ blocked: true }))).toBe(false);
  expect(taken(release({ size: 0 }))).toBe(false);
  for (const title of [
    '[02/31] "The Examples-Paper Boats-FLAC-2004.part01.rar"',
    "The Examples - Paper Boats (01/14) FLAC",
    "The Examples-Paper Boats-FLAC.vol03+04.par2",
    "The Examples-Paper Boats-FLAC.sfv",
    '"The Examples - Paper Boats.flac" yEnc',
    "The Examples-Paper Boats-WEB-ALAC-2004-GRP",
    "The_Examples-Paper_Boats-WEB_WAV-2004-GRP",
  ])
    expect(taken(release({ title }))).toBe(false);
  expect(
    taken(release({ title: "The.Examples.Paper.Boats.WEB.FLAC.2004-GRP" })),
  ).toBe(true);
  expect(
    taken(release({ title: "The.Examples.Paper_Boats-FLAC" }), [
      "the examples paper boats flac",
    ]),
  ).toBe(false);
  expect(
    clearOnes(
      [
        release({ quality: "mp3" }),
        release({ quality: "flac24" }),
        release({ at: 1 }),
        release({ at: 2 }),
      ],
      new Set(),
    ).map((r) => [r.quality, r.release.publishDate]),
  ).toEqual([
    ["flac", 2],
    ["flac", 1],
    ["flac24", 1],
    ["mp3", 1],
  ]);
});
