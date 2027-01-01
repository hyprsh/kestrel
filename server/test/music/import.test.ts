import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { createAlbumFiles } from "../../src/music/import.ts";
import { MusicBrainz } from "../../src/music/musicbrainz.ts";
import { NotInstalled } from "../../src/probe/probe.ts";
import { serve } from "../fakes.ts";
import { startApp, tempDir } from "../support.ts";
import { flac, mp3, newznab, sabnzbd } from "./fakes.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sab = sabnzbd();
const indexer = newznab();
const told: string[] = [];
const plex = serve((_, { pathname, searchParams }) => {
  if (pathname === "/library/sections")
    return Response.json({
      MediaContainer: {
        Directory: [{ key: "5", Location: [{ path: music }] }],
      },
    });
  told.push(searchParams.get("path")!);
  return new Response("");
});

let app: ReturnType<typeof startApp>;
let call: Awaited<ReturnType<typeof app.admin>>;
let dir: string;
let music: string;
/** MusicBrainz's editions of the album: each a list of track lengths in minutes. */
let editions: number[][];
/** The discs of an edition in place of one with the titles below: title and minutes of each track. */
let discs: Record<number, [string, number][][]>;
let asked: string[];
let noFfprobe: boolean;
/** Keeps the prober waiting. */
let hold: () => Promise<void>;

const titles = ["Fold", "Float", "Sink", "Drift"];
const write = (path: string, text = path) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** A music file as the prober below reads it. */
const song = (minutes: number, track: number, title = titles[track - 1]!) =>
  JSON.stringify({ minutes, track, title });

function start() {
  return startApp({
    dir,
    music: {
      gapMs: 1,
      fetch: async (address) => {
        const url = new URL(address);
        asked.push(url.pathname);
        const release = /\/release\/.*(\d\d)$/.exec(url.pathname);
        if (release)
          return Response.json({
            "artist-credit": [{ name: "The Examples" }],
            media: (
              discs[Number(release[1]) - 11] ?? [
                editions[Number(release[1]) - 11]!.map(
                  (m, i) => [titles[i]!, m] as const,
                ),
              ]
            ).map((tracks) => ({
              tracks: tracks.map(([title, m]) => ({
                title,
                length: m * 60_000,
              })),
            })),
          });
        return Response.json({
          releases: editions.map((lengths, i) => ({
            id: id(11 + i),
            status: "Official",
            media: [{ "track-count": lengths.length }],
          })),
        });
      },
    },
    audioProber: async (path) => {
      if (noFfprobe) throw new NotInstalled();
      await hold();
      const { minutes, track, title } = JSON.parse(readFileSync(path, "utf8"));
      return {
        durationMs: minutes * 60_000,
        codec: "flac",
        bitrate: 900_000,
        bitDepth: 16,
        disc: null,
        track,
        title,
      };
    },
  });
}

beforeEach(async () => {
  Object.assign(sab, { jobs: [], categories: ["movies", "tv", "music"] });
  sab.added = async () => {};
  sab.deleting = async () => {};
  indexer.fetching = async () => {};
  editions = [[3, 4]];
  discs = {};
  asked = [];
  told.length = 0;
  noFfprobe = false;
  hold = async () => {};
  dir = tempDir();
  music = join(dir, "media/music");
  sab.completeDir = join(dir, "complete");
  mkdirSync(music, { recursive: true });
  app = start();
  call = await app.admin();
  await call("PATCH", "/settings/root-folders", { music: [music] });
  for (const body of [
    { plugin_id: "sabnzbd", name: "S", config: { url: sab.url, api_key: "k" } },
    {
      plugin_id: "newznab",
      name: "I",
      config: { url: indexer.url, api_key: "k", search_gap_seconds: 0 },
    },
    { plugin_id: "plex", name: "P", config: { url: plex, token: "t" } },
  ])
    expect((await call("POST", "/plugin-instances", body)).status).toBe(201);
  const { db } = app.store;
  db.query(
    "INSERT INTO albums (id, mbid, release_mbid, artist, title, type, year, added_at) VALUES (1, ?, ?, 'The Examples', 'Paper Boats', 'Album', 2004, 0)",
  ).run(id(1), id(11));
  for (const [i, m] of [3, 4].entries())
    db.query(
      "INSERT INTO album_tracks (album_id, disc, number, title, artist, length_ms) VALUES (1, 1, ?, ?, 'The Examples', ?)",
    ).run(i + 1, titles[i]!, m * 60_000);
});
afterEach(() => app.stop());

const pass = (job: string) => app.app.jobs.pass(job);
const album = () => join(music, "The Examples/Paper Boats");
const grabState = () =>
  app.store.db
    .query<
      { state: string; failure: string | null; stalled_reason: string | null },
      []
    >("SELECT state, failure, stalled_reason FROM grabs ORDER BY id DESC")
    .get();

async function grab(name = flac, body?: { replaces: number }) {
  const { items } = (await call("GET", "/music/albums/1/releases")).body;
  const { id } = items.find((i: { name: string }) => i.name === name);
  return call("POST", `/music/albums/1/releases/${id}/grab`, body);
}

/** Grabs the album, lets SABnzbd finish with these files and runs the Import. */
async function download(files: Record<string, string>) {
  expect((await grab()).status).toBe(201);
  const storage = join(sab.completeDir, `job-${sab.jobs.at(-1)!.id}`);
  mkdirSync(storage, { recursive: true });
  for (const [name, text] of Object.entries(files))
    write(join(storage, name), text);
  Object.assign(sab.jobs.at(-1)!, { status: "Completed", storage });
  await pass("downloads");
  await pass("import");
  return storage;
}
const whole = { "b.flac": song(4, 2), "a.flac": song(3, 1), "x.nfo": "x" };
/** Makes the stalled Import due and runs it again. */
async function again() {
  app.store.db.run("UPDATE grabs SET next_import_at = 0");
  await pass("import");
}

/** Every file below a folder with its content and time. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(entry.parentPath, entry.name);
    out[path] = entry.isFile()
      ? `${statSync(path).mtimeMs} ${readFileSync(path, "utf8")}`
      : "folder";
  }
  return out;
}

test("a finished album is filed whole, its job goes and Plex is told", async () => {
  const storage = await download(whole);
  expect(grabState()).toMatchObject({ state: "imported" });
  expect(readdirSync(album()).sort()).toEqual([
    "01 - Fold.flac",
    "02 - Float.flac",
  ]);
  expect(readdirSync(music)).toEqual(["The Examples"]);
  expect(readFileSync(join(album(), "01 - Fold.flac"), "utf8")).toBe(
    song(3, 1),
  );
  expect(sab.jobs).toEqual([]);
  expect(existsSync(storage)).toBe(false);
  // Its track list was held, so MusicBrainz was not asked.
  expect(asked).toEqual([]);
  expect(
    app.store.db.query("SELECT count(*) AS n FROM folder_changes").get(),
  ).toEqual({ n: 0 });
  const steps = (await call("GET", "/grabs/1/steps")).body;
  expect(steps.files).toEqual([{ episode: null, path: album() }]);
  // It is in the Library, so it is not downloaded again.
  const refused = await grab();
  expect(refused.status).toBe(409);
  expect(refused.body.code).toBe("album_exists");
  // Stopping sends what the refresher still holds.
  await app.app.stop();
  expect(told).toEqual([album()]);
  app.store.close();
  app = start();
});

test("an album's page says what is filed, and why the last download failed", async () => {
  const look = async () => {
    const { files, failed } = (await call("GET", "/music/albums/1")).body;
    return { files, failed };
  };
  expect(await look()).toEqual({ files: null, failed: null });
  await download({ "a.flac": "broken", "b.flac": song(4, 2) });
  expect(await look()).toMatchObject({
    files: null,
    failed: { release_name: flac, failure: "broken_file", message: null },
  });

  await download({ "a.flac": song(3, 1), "b.flac": song(9, 2) });
  // It waits for a person, which the queue tells. Given up by hand, there is nothing to tell.
  expect((await look()).failed).toBeNull();
  const stalled = (await call("GET", "/queue")).body.stalled[0];
  expect(stalled.grab.album.id).toBe(1);
  await call("POST", `/grabs/${stalled.grab.id}/discard`);
  expect((await look()).failed).toBeNull();

  await download(whole);
  expect(await look()).toEqual({
    files: {
      folder: album(),
      size: whole["a.flac"].length + whole["b.flac"].length,
      codec: "flac",
      bitrate: 900_000,
      bit_depth: 16,
    },
    failed: null,
  });

  // On a disk that is not there it is still filed; deleted by hand it is not.
  renameSync(music, `${music}-away`);
  expect((await look()).files).not.toBeNull();
  renameSync(`${music}-away`, music);
  rmSync(album(), { recursive: true });
  write(join(music, "Others/x.flac"));
  expect((await look()).files).toBeNull();
});

test("another edition of the album is taken with its own track list", async () => {
  editions = [
    [3, 4],
    [5, 6, 7],
    [3, 4, 5],
  ];
  await download({ ...whole, "c.flac": song(5, 3) });
  expect(grabState()).toMatchObject({ state: "imported" });
  expect(readdirSync(album())).toHaveLength(3);
  const { tracks } = (await call("GET", "/music/albums/1")).body;
  expect(tracks.map((t: { title: string }) => t.title)).toEqual([
    "Fold",
    "Float",
    "Sink",
  ]);
  expect(app.store.db.query("SELECT release_mbid FROM albums").get()).toEqual({
    release_mbid: id(13),
  });
});

test("discs thrown together are told apart by length, but only when no edition has the titles", async () => {
  app.store.db.run(
    "UPDATE album_tracks SET disc = 2, number = 1, length_ms = 210000 WHERE number = 2",
  );
  const names = () =>
    readdirSync(album()).map((name) => [
      name,
      JSON.parse(readFileSync(join(album(), name), "utf8")).minutes,
    ]);
  await download({ "a.flac": song(3.5, 1, "x"), "b.flac": song(3, 1, "x") });
  expect(names().sort()).toEqual([
    ["101 - Fold.flac", 3],
    ["201 - Float.flac", 3.5],
  ]);

  rmSync(album(), { recursive: true });
  // Another edition, where every file goes by its title. The lengths alone would get that wrong.
  editions.push([3.5, 3]);
  discs = { 1: [[["Gamma", 3.5]], [["Delta", 3]]] };
  await download({
    "a.flac": song(3.5, 1, "Gamma"),
    "b.flac": song(3, 1, "Delta"),
  });
  expect(names().sort()).toEqual([
    ["101 - Gamma.flac", 3.5],
    ["201 - Delta.flac", 3],
  ]);
});

test("the edition is found among many with as many tracks", async () => {
  const others = Array.from({ length: 6 }, () => [7, 8, 9]);
  editions = [[3, 4], ...others, [3, 4, 5]];
  await download({ ...whole, "c.flac": song(5, 3) });
  expect(grabState()).toMatchObject({ state: "imported" });
  expect(readdirSync(album())).toHaveLength(3);
});

test("what does not fit the album files nothing and waits for a person", async () => {
  await download({ "a.flac": song(3, 1) });
  expect(grabState()).toMatchObject({
    state: "importing",
    stalled_reason:
      "not the tracks of this album: the download has 1, the album 2",
  });
  expect(readdirSync(music)).toEqual([]);
  const [row] = (await call("GET", "/attention")).body.rows.filter(
    (r: { kind: string }) => r.kind === "stalled_imports",
  );
  expect(row.message).toContain("the download has 1, the album 2");
  const discard = row.actions.find((a: { key: string }) => a.key === "discard");
  expect(discard.confirm).not.toContain("Version");
  expect((await call("POST", discard.path)).status).toBe(204);
  expect(grabState()).toMatchObject({ state: "failed", failure: "discarded" });
  expect(sab.jobs).toEqual([]);
  // The same number of tracks, and another album.
  await download({ "a.flac": song(9, 1, "x"), "b.flac": song(8, 2, "y") });
  expect(grabState()!.stalled_reason).toBe(
    "not the tracks of this album: their titles or lengths differ",
  );
  expect(readdirSync(music)).toEqual([]);
});

test("a download that is broken is blocklisted", async () => {
  await download({ "a.flac": song(3, 1), "c.part1.rar": "x" });
  expect(grabState()).toMatchObject({
    state: "failed",
    failure: "incomplete_archive",
  });
  await download({ ...whole, "b.flac": "not music" });
  expect(grabState()).toMatchObject({
    state: "failed",
    failure: "broken_file",
  });
  expect((await call("GET", "/blocklist")).body.items).toHaveLength(2);
  expect(readdirSync(music)).toEqual([]);
});

test("a missing ffprobe stalls the Import, which goes on once it is there", async () => {
  noFfprobe = true;
  await download(whole);
  expect(grabState()!.stalled_reason).toBe("ffprobe not installed");
  noFfprobe = false;
  await again();
  expect(grabState()).toMatchObject({ state: "imported" });
});

test("an Import that died is finished or started again", async () => {
  noFfprobe = true;
  await download(whole);
  noFfprobe = false;
  const { db } = app.store;
  const { id: grabId } = db
    .query<{ id: number }, []>("SELECT id FROM grabs")
    .get()!;
  const partial = join(music, `.kestrel-album-${grabId}.partial`);
  // It died while the files were put in place.
  write(join(partial, "01 - Fold.flac"), "half");
  await again();
  expect(existsSync(partial)).toBe(false);
  expect(readFileSync(join(album(), "01 - Fold.flac"), "utf8")).toBe(
    song(3, 1),
  );

  // It died between its rows and the folder's name.
  renameSync(album(), partial);
  db.run("UPDATE grabs SET state = 'importing'");
  sab.jobs.push({
    id: "job-again",
    category: "music",
    name: flac,
    status: "Completed",
    storage: "/gone",
  });
  db.run("UPDATE grabs SET client_job_id = 'job-again'");
  await pass("import");
  expect(grabState()).toMatchObject({ state: "imported" });
  expect(readdirSync(album())).toHaveLength(2);
  expect(existsSync(partial)).toBe(false);
});

test("nothing of an existing collection is ever changed", async () => {
  const mine = {
    "The Examples/Paper Boats (2004)/01 Fold.mp3": "my own",
    "The Examples/Paper Boats (2004)/cover.jpg": "picture",
    "The Examples/Tin Cars/01.flac": "another",
    "The Examples/Tin Cars/01.lrc": "lyrics",
    "Radio Play/Part 1.m4a": "play",
    "loose.mp3": "loose",
  };
  for (const [path, text] of Object.entries(mine))
    write(join(music, path), text);
  symlinkSync(join(music, "Radio Play"), join(music, "link"));
  const before = snapshot(music);

  // The album is there in another spelling: nothing is even downloaded.
  const refused = await grab();
  expect(refused.body).toMatchObject({ code: "album_exists" });
  expect(refused.body.detail).toContain("Paper Boats (2004)");
  expect(sab.jobs).toEqual([]);
  expect(snapshot(music)).toEqual(before);

  // The same folder appears while the album is being downloaded.
  const aside = join(dir, "aside");
  const own = join(music, "The Examples/Paper Boats (2004)");
  renameSync(own, aside);
  noFfprobe = true;
  await download(whole);
  noFfprobe = false;
  renameSync(aside, own);
  await again();
  expect(grabState()!.stalled_reason).toContain("is there already");
  expect(snapshot(music)).toEqual(before);

  // Without it the Import makes a new folder beside the others, and removing the album takes only that.
  renameSync(own, aside);
  const without = snapshot(music);
  await again();
  expect(grabState()).toMatchObject({ state: "imported" });
  expect(snapshot(music)).toMatchObject(without);
  const gone = await call("DELETE", "/music/albums/1?delete_files=true");
  expect(gone.body).toEqual({ left: [] });
  expect(snapshot(music)).toEqual(without);
  renameSync(aside, own);
  expect(snapshot(music)).toEqual(before);
});

test("removing an album keeps its files unless asked, and always those changed since", async () => {
  await download(whole);
  const changed = join(album(), "01 - Fold.flac");
  writeFileSync(changed, "new tags");
  write(join(album(), "notes.txt"));
  const gone = await call("DELETE", "/music/albums/1?delete_files=true");
  expect(gone.status).toBe(200);
  expect(gone.body).toEqual({ left: [changed] });
  expect(readdirSync(album()).sort()).toEqual(["01 - Fold.flac", "notes.txt"]);
});

test("removing an album without asking for its files leaves them all", async () => {
  await download(whole);
  const before = snapshot(music);
  expect((await call("DELETE", "/music/albums/1")).body).toEqual({ left: [] });
  expect(snapshot(music)).toEqual(before);
});

test("an album canceled during its Import leaves nothing in the music folder", async () => {
  noFfprobe = true;
  await download(whole);
  noFfprobe = false;
  const { id: grabId } = app.store.db
    .query<{ id: number }, []>("SELECT id FROM grabs")
    .get()!;
  // The edition has to be asked for, and the Grab is canceled meanwhile.
  app.store.db.run("DELETE FROM album_tracks");
  editions = [[1], [3, 4]];
  const importing = again();
  while (!asked.length) await Bun.sleep(1);
  await call("POST", `/grabs/${grabId}/cancel`);
  await importing;
  expect(readdirSync(music)).toEqual([]);
  expect(
    app.store.db.query("SELECT count(*) AS n FROM album_files").get(),
  ).toEqual({ n: 0 });
});

test("a disk that fills up, or a stop, halfway leaves nothing behind", async () => {
  write(join(music, "The Examples/Tin Cars/01.flac"), "another");
  noFfprobe = true;
  await download(whole);
  noFfprobe = false;
  const before = snapshot(music);
  const job = {
    id: 1,
    albumId: 1,
    clientJobId: sab.jobs[0]!.id,
    releaseName: flac,
    outputPath: sab.jobs[0]!.storage!,
    canRemove: true,
  };
  const downloaded = snapshot(job.outputPath);
  const stop = new AbortController();
  let placed = 0;
  const importer = (second: () => void) => {
    placed = 0;
    return createAlbumFiles({
      store: app.store,
      roots: () => [music],
      rootUsable: () => true,
      prober: async (path) => ({
        ...JSON.parse(readFileSync(path, "utf8")),
        durationMs: JSON.parse(readFileSync(path, "utf8")).minutes * 60_000,
        codec: "flac",
        bitrate: 0,
        bitDepth: 16,
        disc: null,
      }),
      musicbrainz: new MusicBrainz({ version: "1" }),
      folderChanged: () => told.push("changed"),
      link: async (from, to) => {
        if (++placed === 2) second();
        linkSync(from, to);
      },
    });
  };
  const full = () => {
    // The first track is in the hidden folder by now.
    expect(readdirSync(music).some((n) => n.startsWith(".kestrel"))).toBe(true);
    throw Object.assign(new Error("full"), { code: "ENOSPC" });
  };
  expect(await importer(full).import(job)).toEqual({
    status: "stalled",
    reason: "disk full",
  });
  expect(snapshot(music)).toEqual(before);
  await importer(() => {
    stop.abort();
    throw new Error("stopped");
  }).import(job, { signal: stop.signal });
  expect(snapshot(music)).toEqual(before);
  expect(snapshot(job.outputPath)).toEqual(downloaded);
  expect(told).toEqual([]);
  expect(
    app.store.db.query("SELECT count(*) AS n FROM album_files").get(),
  ).toEqual({ n: 0 });
  // With room again it goes through.
  expect(await importer(() => {}).import(job)).toEqual({
    status: "imported",
    paths: [album()],
    replaced: 0,
  });
  expect(snapshot(music)).toMatchObject(before);
});

test("a folder that appears while the files are put in place is not touched", async () => {
  noFfprobe = true;
  await download(whole);
  const own = join(music, "the examples/PAPER BOATS/01.mp3");
  const files = createAlbumFiles({
    store: app.store,
    roots: () => [music],
    rootUsable: () => true,
    prober: async (path) => {
      const { minutes, track, title } = JSON.parse(readFileSync(path, "utf8"));
      return {
        durationMs: minutes * 60_000,
        codec: "flac",
        bitrate: 0,
        bitDepth: 16,
        disc: null,
        track,
        title,
      };
    },
    musicbrainz: new MusicBrainz({ version: "1" }),
    folderChanged: () => {},
    link: async (from, to) => {
      write(own, "my own");
      linkSync(from, to);
    },
  });
  const outcome = await files.import({
    id: 1,
    albumId: 1,
    clientJobId: sab.jobs[0]!.id,
    releaseName: flac,
    outputPath: sab.jobs[0]!.storage!,
    canRemove: true,
  });
  expect(outcome).toMatchObject({ status: "stalled" });
  expect(Object.keys(snapshot(music))).toHaveLength(3);
  expect(readFileSync(own, "utf8")).toBe("my own");
});

test("a download with an extra track files nothing", async () => {
  await download({ ...whole, "c.flac": song(5, 3) });
  expect(grabState()!.stalled_reason).toContain("the download has 3");
  expect(readdirSync(music)).toEqual([]);
});

test("a zip with scans beside a whole album does not stop it", async () => {
  await download({ ...whole, "scans.zip": "x" });
  expect(grabState()).toMatchObject({ state: "imported" });
});

test("a job that is one file is filed", async () => {
  app.store.db.run("DELETE FROM album_tracks WHERE number = 2");
  expect((await grab()).status).toBe(201);
  const storage = join(sab.completeDir, "Fold.flac");
  write(storage, song(3, 1));
  Object.assign(sab.jobs.at(-1)!, { status: "Completed", storage });
  await pass("downloads");
  await pass("import");
  expect(readdirSync(album())).toEqual(["01 - Fold.flac"]);
});

test("a canceled Import does not end the next Grab, which can get its id", async () => {
  let go = () => {};
  const waiting = new Promise<void>((r) => (go = r));
  let probing = () => {};
  const started = new Promise<void>((r) => (probing = r));
  hold = async () => {
    probing();
    await waiting;
  };
  expect((await grab()).status).toBe(201);
  const first = app.store.db
    .query<{ id: number }, []>("SELECT id FROM grabs")
    .get()!;
  const storage = join(sab.completeDir, "one");
  for (const [name, text] of Object.entries(whole))
    write(join(storage, name), text);
  Object.assign(sab.jobs.at(-1)!, { status: "Completed", storage });
  await pass("downloads");
  const importing = pass("import");
  await started;
  expect((await call("POST", `/grabs/${first.id}/cancel`)).status).toBe(204);
  expect((await grab()).status).toBe(201);
  expect(app.store.db.query("SELECT id FROM grabs").get()).toEqual(first);
  hold = async () => {};
  go();
  await importing;
  expect(grabState()).toMatchObject({ state: "sent", failure: null });
  expect(sab.jobs).toHaveLength(1);
  expect((await call("GET", "/blocklist")).body.items).toEqual([]);
  expect(readdirSync(music)).toEqual([]);
});

test("files on a disk that is not there are not forgotten", async () => {
  await download(whole);
  const away = join(dir, "away");
  renameSync(music, away);
  const refused = await call("DELETE", "/music/albums/1?delete_files=true");
  expect(refused.status).toBe(409);
  // The mount point is still there.
  mkdirSync(music);
  expect(
    (await call("DELETE", "/music/albums/1?delete_files=true")).status,
  ).toBe(409);
  rmdirSync(music);
  renameSync(away, music);
  expect((await call("GET", "/music/albums/1")).status).toBe(200);
  const { status, body } = await call(
    "DELETE",
    "/music/albums/1?delete_files=true",
  );
  expect([status, body]).toEqual([200, { left: [] }]);
  expect(readdirSync(music)).toEqual([]);
});

test("a folder made after a crash is not taken for the album", async () => {
  noFfprobe = true;
  await download(whole);
  noFfprobe = false;
  const partial = join(music, ".kestrel-album-1.partial");
  write(join(partial, "01 - Fold.flac"), song(3, 1));
  app.store.db
    .query(
      "INSERT INTO album_files (album_id, disc, number, grab_id, path, size, mtime_ms, codec, bitrate, bit_depth, imported_at) VALUES (1, 1, 1, 1, ?, 5, 0, 'flac', 0, 16, 0)",
    )
    .run(join(album(), "01 - Fold.flac"));
  write(join(album(), "mine.mp3"), "mine");
  await again();
  expect(grabState()!.stalled_reason).toContain("is there already");
  expect(readdirSync(album())).toEqual(["mine.mp3"]);
  expect(sab.jobs).toHaveLength(1);
});

test("what a dead Import left goes once its Grab is gone", async () => {
  noFfprobe = true;
  await download(whole);
  const partial = join(music, ".kestrel-album-1.partial");
  write(join(partial, "01 - Fold.flac"));
  write(join(music, ".kestrel-album-mine/x"));
  expect((await call("DELETE", "/music/albums/1")).status).toBe(200);
  expect(readdirSync(music)).toEqual([".kestrel-album-mine"]);
});

test("an Import discarded while it is tried again files and blocklists nothing", async () => {
  noFfprobe = true;
  await download(whole);
  noFfprobe = false;
  hold = async () => {
    hold = async () => {};
    const { rows } = (await call("GET", "/attention")).body;
    const row = rows.find(
      (r: { kind: string }) => r.kind === "stalled_imports",
    );
    const { path } = row.actions.find(
      (a: { key: string }) => a.key === "discard",
    );
    expect((await call("POST", path)).status).toBe(204);
  };
  await again();
  expect(grabState()).toMatchObject({ state: "failed", failure: "discarded" });
  expect((await call("GET", "/blocklist")).body.items).toEqual([]);
  expect(readdirSync(music)).toEqual([]);
});

const states = () =>
  app.store.db
    .query("SELECT id, release_name, state, failure FROM grabs ORDER BY id")
    .all();
const other = { "a.flac": song(3, 1), "b.flac": song(9, 2) };

test("another Release takes the place of the one that waits, when it is named", async () => {
  const storage = await download(other);
  expect(grabState()!.stalled_reason).toContain("not the tracks");
  // A page that does not know of the waiting one replaces nothing, nor does one that means another Grab.
  expect((await grab(mp3)).status).toBe(409);
  expect((await grab(mp3, { replaces: 99 })).status).toBe(409);
  expect(states()).toHaveLength(1);

  expect((await grab(mp3, { replaces: 1 })).status).toBe(201);
  expect(states()).toMatchObject([
    { id: 1, release_name: flac, state: "failed", failure: "discarded" },
    { id: 2, release_name: mp3, state: "sent", failure: null },
  ]);
  expect(sab.jobs).toMatchObject([{ name: `${mp3}.nzb` }]);
  expect(existsSync(storage)).toBe(false);
  expect((await call("GET", "/blocklist")).body.items).toEqual([]);
  // That one is on its way, so it is not replaced.
  expect((await grab(flac, { replaces: 2 })).status).toBe(409);
});

test("the one that waits stays when the other cannot be fetched", async () => {
  await download(other);
  indexer.gone = true;
  expect((await grab(mp3, { replaces: 1 })).status).toBeGreaterThan(399);
  indexer.gone = false;
  expect(states()).toMatchObject([{ id: 1, state: "importing" }]);
  expect(sab.jobs).toMatchObject([{ name: `${flac}.nzb` }]);
});

test("nothing is grabbed when the one that waits is filed meanwhile", async () => {
  noFfprobe = true;
  await download(whole);
  noFfprobe = false;
  indexer.fetching = again;
  const refused = await grab(mp3, { replaces: 1 });
  expect(refused.body.code).toBe("album_exists");
  expect(states()).toMatchObject([{ id: 1, state: "imported" }]);
  expect(sab.jobs).toEqual([]);
});

test("a waiting download of another album is never discarded", async () => {
  await download(other);
  app.store.db.run(
    "INSERT INTO albums (id, mbid, release_mbid, artist, title, type, year, added_at) SELECT 2, 'x', 'y', artist, title, type, year, 0 FROM albums",
  );
  app.store.db.run("UPDATE grabs SET album_id = 2");
  expect((await grab(mp3, { replaces: 1 })).status).toBe(409);
  expect((await grab(mp3, { replaces: 99 })).status).toBe(409);
  expect(states()).toMatchObject([{ id: 1, state: "importing" }]);
  expect(sab.jobs).toHaveLength(1);
});

test("an Import that ends while its download is discarded stays filed", async () => {
  noFfprobe = true;
  await download(whole);
  noFfprobe = false;
  sab.deleting = async () => {
    sab.deleting = async () => {};
    await again();
  };
  expect((await grab(mp3, { replaces: 1 })).body.code).toBe("album_exists");
  expect(states()).toMatchObject([{ id: 1, state: "imported", failure: null }]);
  expect(readdirSync(album())).toHaveLength(2);
});

test("with Music switched off while the other is discarded nothing is sent", async () => {
  await download(other);
  sab.deleting = async () => {
    await call("PATCH", "/settings/root-folders", { music: [] });
  };
  expect((await grab(mp3, { replaces: 1 })).body.code).toBe("music_off");
  expect(states()).toMatchObject([{ id: 1, failure: "discarded" }]);
  expect(sab.jobs).toEqual([]);
});

test("with Music switched off meanwhile the one that waits stays", async () => {
  await download(other);
  indexer.fetching = async () => {
    await call("PATCH", "/settings/root-folders", { music: [] });
  };
  expect((await grab(mp3, { replaces: 1 })).body.code).toBe("music_off");
  expect(states()).toMatchObject([{ id: 1, state: "importing" }]);
  expect(sab.jobs).toHaveLength(1);
});

test("with one of two music folders gone nothing is filed", async () => {
  const second = join(dir, "media/second");
  mkdirSync(second);
  await call("PATCH", "/settings/root-folders", { music: [music, second] });
  renameSync(second, `${second}-away`);
  await download(whole);
  expect(grabState()).toMatchObject({ state: "importing" });
  expect(readdirSync(music)).toEqual([]);
  renameSync(`${second}-away`, second);
  await again();
  expect(grabState()).toMatchObject({ state: "imported" });
});

test("a hidden folder that cannot be deleted stops no Import", async () => {
  const stuck = join(music, ".kestrel-album-99.partial");
  write(join(stuck, "x"));
  chmodSync(stuck, 0o555);
  try {
    await download(whole);
    expect(grabState()).toMatchObject({ state: "imported" });
  } finally {
    chmodSync(stuck, 0o755);
  }
});
