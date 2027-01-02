import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  createYtDlp,
  type ListedAlbum,
  type TrackTags,
  YoutubeRefused,
} from "../../src/youtube/ytdlp.ts";
import { startApp, tempDir } from "../support.ts";
import { newznab, sabnzbd } from "./fakes.ts";

const sab = sabnzbd();
const indexer = newznab();
const list = "OLAK5uy_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

let app: ReturnType<typeof startApp>;
let call: Awaited<ReturnType<typeof app.admin>>;
let dir: string;
let music: string;
/** The tracks of each album a search on YouTube finds: title and seconds. */
let online: [string, number][][];
/** Each track that was asked for. */
let got: { id: string; tags: TrackTags }[];
/** Waited for before a track is there. */
let audio: (id: string, signal?: AbortSignal) => Promise<void>;
/** How often MusicBrainz was asked, and what is waited for before it answers. */
let editions: number;
let asking: () => Promise<void>;
/** Waited for between two tracks. */
let between: () => Promise<void>;

const video = (n: number) => `video-${String(n).padStart(5, "0")}`;
const listed = (i: number): ListedAlbum => ({
  list: `${list}${i}`,
  title: `Paper Boats ${i}`,
  artist: "The Examples",
  tracks: online[i]!.map(([title, seconds], n) => ({
    id: video(n + 1),
    title,
    lengthMs: seconds * 1000,
  })),
});

const start = () =>
  startApp({
    dir,
    youtubeSleep: () => between(),
    music: {
      gapMs: 1,
      fetch: async () => {
        editions++;
        await asking();
        return Response.json({ releases: [] });
      },
    },
    ytdlp: {
      albums: async () => online.map((_, i) => `MPREb_album${i}`),
      album: async (id: string) => {
        const i = Number(id.at(-1));
        if (!online[i]!.length) throw new Error("This album is not available");
        return listed(i);
      },
      async audio(
        id: string,
        into: string,
        tags: TrackTags,
        signal?: AbortSignal,
      ) {
        got.push({ id, tags });
        await audio(id, signal);
        signal?.throwIfAborted();
        const path = join(into, "track.m4a");
        writeFileSync(path, JSON.stringify(tags));
        return path;
      },
    } as never,
    audioProber: async (path) => {
      const t = JSON.parse(readFileSync(path, "utf8")) as TrackTags;
      const length = app.store.db
        .query<{ ms: number }, [number, number]>(
          "SELECT length_ms AS ms FROM album_tracks WHERE disc = ? AND number = ?",
        )
        .get(t.disc, t.track)!.ms;
      return {
        durationMs: length,
        codec: "aac",
        bitrate: 130_000,
        bitDepth: 0,
        disc: t.disc,
        track: t.track,
        title: t.title,
      };
    },
  });

const addClient = async () => {
  for (const body of [
    { plugin_id: "sabnzbd", name: "S", config: { url: sab.url, api_key: "k" } },
    {
      plugin_id: "newznab",
      name: "I",
      config: { url: indexer.url, api_key: "k", search_gap_seconds: 0 },
    },
  ])
    expect((await call("POST", "/plugin-instances", body)).status).toBe(201);
};

beforeEach(async () => {
  Object.assign(sab, { jobs: [], listed: [], down: false });
  sab.added = async () => {};
  sab.listing = async () => {};
  online = [
    [
      ["Fold", 180],
      ["Float (Remastered)", 241],
      ["Sink", 200],
    ],
  ];
  got = [];
  audio = async () => {};
  between = async () => {};
  editions = 0;
  asking = async () => {};
  dir = tempDir();
  music = join(dir, "media/music");
  mkdirSync(music, { recursive: true });
  app = start();
  call = await app.admin();
  await call("PATCH", "/settings/root-folders", { music: [music] });
  const { db } = app.store;
  db.run(
    "INSERT INTO albums (id, mbid, release_mbid, artist, title, type, year, added_at) VALUES (1, 'a', 'b', 'The Examples', 'Paper Boats', 'Album', 2004, 0)",
  );
  for (const [disc, number, title, seconds] of [
    [1, 1, "Fold", 180],
    [1, 2, "Float", 240],
    [2, 1, "Sink", 200],
  ] as const)
    db.query(
      "INSERT INTO album_tracks (album_id, disc, number, title, artist, length_ms) VALUES (1, ?, ?, ?, 'The Examples', ?)",
    ).run(disc, number, title, seconds * 1000);
});
afterEach(async () => {
  setSystemTime();
  await app.stop();
});
afterAll(() => setSystemTime());

const pass = (job: string) => app.app.jobs.pass(job);
const find = async () =>
  (await call("GET", "/music/albums/1/youtube")).body.items;
/** Finds the album and starts its download. */
async function get(): Promise<number> {
  const [found] = await find();
  const sent = await call("POST", `/music/albums/1/youtube/${found.id}`);
  expect(sent.status).toBe(201);
  return sent.body.grab_id;
}
const grabs = () =>
  app.store.db
    .query<
      {
        state: string;
        failure: string | null;
        failure_message: string | null;
        stalled_reason: string | null;
      },
      []
    >(
      "SELECT state, failure, failure_message, stalled_reason FROM grabs ORDER BY id",
    )
    .all();
const planned = () =>
  (
    JSON.parse(
      app.store.db
        .query<{ verdict: string }, []>("SELECT verdict FROM grabs")
        .get()!.verdict,
    ) as { youtube: { folder: string } }
  ).youtube.folder;
const hidden = () => readdirSync(music).filter((n) => n.startsWith("."));
const blocklist = async () => (await call("GET", "/blocklist")).body.items;
const folder = () => join(music, "The Examples/Paper Boats");
const searchOf = async () =>
  (await call("GET", "/music/albums/1")).body.search as {
    next_at: string;
    stopped: boolean;
  };
const hours = async () =>
  (Date.parse((await searchOf()).next_at) - Date.now()) / 3_600_000;

/** Starts a pass of the YouTube queue that waits in the first track; `end` lets it go on. */
async function running() {
  const reached = Promise.withResolvers<void>();
  const go = Promise.withResolvers<void>();
  audio = async (_, signal) => {
    reached.resolve();
    await Promise.race([
      go.promise,
      new Promise((_, no) =>
        signal!.addEventListener("abort", () => no(signal!.reason)),
      ),
    ]);
  };
  const done = pass("youtube");
  await reached.promise;
  return {
    async end() {
      go.resolve();
      await done;
    },
    done,
  };
}

test("an album is found, downloaded track by track with MusicBrainz's tags, and filed", async () => {
  const items = await find();
  expect(items).toMatchObject([
    {
      id: `${list}0`,
      fits: true,
      missing: [],
      tracks: [
        { title: "Fold", length_ms: 180_000, problem: null },
        { title: "Float (Remastered)", length_ms: 241_000, problem: null },
        { title: "Sink", length_ms: 200_000, problem: null },
      ],
    },
  ]);
  // Nothing comes by itself.
  await pass("youtube");
  expect(got).toEqual([]);

  const id = await get();
  await pass("youtube");
  expect(got.map((g) => g.id)).toEqual([video(1), video(2), video(3)]);
  expect(got[1]!.tags).toEqual({
    title: "Float",
    artist: "The Examples",
    album: "Paper Boats",
    albumArtist: "The Examples",
    year: 2004,
    track: 2,
    tracks: 2,
    disc: 1,
    discs: 2,
  });
  expect((await call("GET", `/grabs/${id}`)).body).toMatchObject({
    from_youtube: true,
    indexer: "YouTube",
  });
  await pass("downloads");
  await pass("import");
  expect(grabs()).toMatchObject([{ state: "imported" }]);
  expect(readdirSync(folder()).sort()).toEqual([
    "101 - Fold.m4a",
    "102 - Float.m4a",
    "201 - Sink.m4a",
  ]);
  expect(hidden()).toEqual([]);
  // What is there is not looked for again.
  expect(await searchOf()).toBeNull();
  await pass("search");
  expect(grabs()).toHaveLength(1);
});

test("what is not the whole album is shown with what is wrong, and cannot be had", async () => {
  online = [
    [
      ["Fold", 180],
      ["Float", 300],
      ["Bonus", 90],
    ],
    // Nothing of the album at all.
    [["Something Else", 100]],
  ];
  const items = await find();
  expect(items).toMatchObject([
    {
      fits: false,
      tracks: [
        { title: "Fold", problem: null, expected_ms: null },
        { title: "Float", problem: "length", expected_ms: 240_000 },
        { title: "Bonus", problem: "other", expected_ms: null },
      ],
      missing: [{ title: "Sink", length_ms: 200_000 }],
    },
  ]);
  for (const id of [items[0].id, `${list}1`, "--exec"])
    expect(
      (await call("POST", `/music/albums/1/youtube/${id}`)).body.code,
    ).toBe("release_expired");
  expect(grabs()).toEqual([]);
});

test("an album that cannot be had here does not hide the next", async () => {
  const [right] = online;
  online = [[["Something Else", 100]], [], right!];
  expect(await find()).toMatchObject([{ id: `${list}2`, fits: true }]);
  // The one that could not be looked at may be it.
  online = [[], [["Something Else", 100]]];
  expect(await call("GET", "/music/albums/1/youtube")).toMatchObject({
    status: 502,
    body: { detail: "This album is not available" },
  });
});

test("MusicBrainz is not asked on for a page that was closed", async () => {
  const near: [string, number][] = [
    ["Fold", 180],
    ["Bonus", 90],
    ["Sink", 200],
  ];
  online = [near, near, near];
  const closed = new AbortController();
  asking = async () => {
    closed.abort();
    // Until the server has seen it.
    await Bun.sleep(100);
  };
  await call(
    "GET",
    "/music/albums/1/youtube",
    undefined,
    {},
    closed.signal,
  ).catch(() => {});
  await Bun.sleep(400);
  expect(editions).toBe(1);
});

test("a music folder set with a slash behind it is the same", async () => {
  await call("PATCH", "/settings/root-folders", { music: [`${music}/`] });
  await get();
  await pass("youtube");
  expect(got).toHaveLength(3);
});

test("what cannot be deleted does not stop the queue", async () => {
  const left = join(
    music,
    `.kestrel-youtube-album-youtube-${crypto.randomUUID()}`,
  );
  mkdirSync(join(left, "tracks"), { recursive: true });
  writeFileSync(join(left, "tracks/0001.m4a"), "x");
  chmodSync(join(left, "tracks"), 0o500);
  await get();
  await pass("youtube");
  chmodSync(join(left, "tracks"), 0o700);
  expect(got).toHaveLength(3);
});

test("with Music off YouTube is not asked", async () => {
  await call("PATCH", "/settings/root-folders", { music: [] });
  for (const [method, path] of [
    ["GET", "/music/albums/1/youtube"],
    ["POST", `/music/albums/1/youtube/${list}0`],
  ] as const)
    expect((await call(method, path)).body.code).toBe("music_off");
});

describe("SABnzbd knows nothing of it", () => {
  const whole = async () => {
    await pass("downloads");
    await pass("youtube");
    await pass("downloads");
    await pass("downloads");
    await pass("import");
    expect(existsSync(folder())).toBe(true);
  };

  test("when none is set up", async () => {
    await get();
    await whole();
  });

  test("when it is there: it is not even asked", async () => {
    await addClient();
    await get();
    await whole();
    expect(sab.listed).toEqual([]);
  });

  test("when it does not answer", async () => {
    await addClient();
    await get();
    await pass("youtube");
    await pass("downloads");
    app.store.db.run(
      `INSERT INTO grabs (album_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_instance_id, client_job_id, state, created_at, updated_at)
       VALUES (NULL, 'g', 'other', 'I', 1, 0, 0, '{}', '{}', (SELECT id FROM plugin_instances WHERE plugin_id = 'sabnzbd'), 'job-9', 'completed', 0, 0)`,
    );
    app.store.db.run(
      "INSERT INTO albums (id, mbid, release_mbid, artist, title, type, year, added_at) VALUES (2, 'c', 'd', 'X', 'Y', 'Album', 2004, 0)",
    );
    app.store.db.run(
      "UPDATE grabs SET album_id = 2 WHERE release_name = 'other'",
    );
    const asked = Promise.withResolvers<void>();
    const go = Promise.withResolvers<void>();
    sab.listing = async () => {
      asked.resolve();
      await go.promise;
    };
    const done = pass("import");
    await asked.promise;
    expect(existsSync(folder())).toBe(true);
    sab.listing = async () => {};
    go.resolve();
    await done;
  });

  test("when it is down while another album is in it", async () => {
    await addClient();
    const { db } = app.store;
    db.run(
      "INSERT INTO albums (id, mbid, release_mbid, artist, title, type, year, added_at) VALUES (2, 'c', 'd', 'X', 'Y', 'Album', 2004, 0)",
    );
    db.run(
      `INSERT INTO grabs (album_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_instance_id, client_job_id, state, created_at, updated_at)
       VALUES (2, 'g', 'other', 'I', 1, 0, 0, '{}', '{}', (SELECT id FROM plugin_instances WHERE plugin_id = 'sabnzbd'), 'job-9', 'completed', 0, 0)`,
    );
    sab.down = true;
    await get();
    const quiet = (job: string) => pass(job)?.catch(() => {});
    await quiet("downloads");
    await pass("youtube");
    await quiet("downloads");
    await quiet("import");
    expect(existsSync(folder())).toBe(true);
    expect(grabs().map((g) => g.state)).toEqual(["completed", "imported"]);
  });
});

describe("it is stopped and what it left is deleted", () => {
  test("by Cancel, which puts nothing on the Blocklist", async () => {
    const id = await get();
    const track = await running();
    expect(hidden()).toHaveLength(1);
    expect(
      (await call("POST", `/grabs/${id}/cancel`, { blocklist: true })).status,
    ).toBeLessThan(300);
    await track.done;
    expect(grabs()).toEqual([]);
    expect(hidden()).toEqual([]);
    expect(await blocklist()).toEqual([]);
    expect(await hours()).toBeGreaterThan(23);
    await pass("youtube");
    expect(got).toHaveLength(1);
  });

  test("by Cancel in the pause before a track", async () => {
    const id = await get();
    const reached = Promise.withResolvers<void>();
    const go = Promise.withResolvers<void>();
    // The first track starts at once.
    between = async () => {
      reached.resolve();
      await go.promise;
    };
    const done = pass("youtube");
    await reached.promise;
    await call("POST", `/grabs/${id}/cancel`, { blocklist: false });
    go.resolve();
    await done;
    expect(got).toHaveLength(1);
    expect(hidden()).toEqual([]);
  });

  test("by removing the album", async () => {
    await get();
    const track = await running();
    expect((await call("DELETE", "/music/albums/1")).status).toBe(200);
    await track.done;
    expect(hidden()).toEqual([]);
    expect(grabs()).toEqual([]);
  });

  test("by switching Music off", async () => {
    await get();
    const track = await running();
    await call("PATCH", "/settings/root-folders", { music: [] });
    await track.done;
    await pass("downloads");
    expect(hidden()).toEqual([]);
    expect(grabs()).toMatchObject([
      {
        state: "failed",
        failure: "download_failed",
        failure_message: "Music was switched off",
      },
    ]);
  });

  /** Downloaded, but its Import waits: somebody made the folder. */
  async function waits() {
    const id = await get();
    await pass("youtube");
    mkdirSync(folder(), { recursive: true });
    await pass("downloads");
    await pass("import");
    expect(grabs()[0]!.stalled_reason).toContain("is there already");
    expect(hidden()).toHaveLength(1);
    return id;
  }

  test("by Discard", async () => {
    await call("POST", `/grabs/${await waits()}/discard`);
    expect(grabs()).toMatchObject([{ state: "failed", failure: "discarded" }]);
    expect(hidden()).toEqual([]);
    expect(await blocklist()).toEqual([]);
  });

  test("by switching Music off while its Import waits", async () => {
    await waits();
    await call("PATCH", "/settings/root-folders", { music: [] });
    await pass("downloads");
    expect(grabs()).toMatchObject([{ state: "failed", stalled_reason: null }]);
    expect(hidden()).toEqual([]);
  });
});

test("a restart goes on with the tracks that are left, and deletes what no download has", async () => {
  await get();
  let stopped: Promise<void> | undefined;
  audio = async (id) => {
    if (id === video(2)) stopped = app.app.stop();
  };
  await pass("youtube");
  await stopped;
  app.store.close();
  const left = join(
    music,
    `.kestrel-youtube-album-youtube-${crypto.randomUUID()}`,
  );
  const foreign = join(music, ".kestrel-youtube-album-backup");
  mkdirSync(left);
  mkdirSync(foreign);
  audio = async () => {};

  got = [];
  app = start();
  await pass("youtube");
  expect(got.map((g) => g.id)).toEqual([video(2), video(3)]);
  expect(existsSync(left)).toBe(false);
  expect(existsSync(foreign)).toBe(true);
  await pass("downloads");
  await pass("import");
  expect(existsSync(folder())).toBe(true);
});

test("a download that fails ends, counts as no try and leaves the search to go on a day later", async () => {
  await get();
  audio = async () => {
    throw new Error("This video is not available");
  };
  await pass("youtube");
  expect(got).toHaveLength(3);
  await pass("downloads");
  expect(grabs()).toMatchObject([
    { state: "failed", failure_message: "This video is not available" },
  ]);
  expect(hidden()).toEqual([]);
  expect(await blocklist()).toEqual([]);
  expect(
    app.store.db.query("SELECT tries, monitored FROM albums").get(),
  ).toEqual({ tries: 0, monitored: 1 });
  const wait = await hours();
  expect(wait).toBeGreaterThan(23);
  expect((await call("GET", "/music/albums/1")).body.failed).toMatchObject({
    message: "This video is not available",
  });
  await addClient();
  setSystemTime(new Date(Date.now() + (wait + 1) * 3_600_000));
  await pass("search");
  expect(sab.jobs).toHaveLength(1);
});

test("YouTube refusing holds it, and it ends after the last wait", async () => {
  await get();
  audio = async (id) => {
    if (id !== video(1)) throw new YoutubeRefused();
  };
  await pass("youtube");
  await pass("youtube");
  expect(got.map((g) => g.id)).toEqual([video(1), video(2)]);
  await pass("downloads");
  expect((await call("GET", "/queue")).body.items).toMatchObject([
    { phase: "queued", stuck: null },
  ]);
  for (const minutes of [6, 16, 61]) {
    setSystemTime(new Date(Date.now() + minutes * 60_000));
    await pass("youtube");
  }
  expect(got).toHaveLength(5);
  await pass("downloads");
  expect(grabs()[0]).toMatchObject({
    state: "failed",
    failure_message: expect.stringContaining("YouTube still refuses"),
  });
});

test("an album comes from one place at a time", async () => {
  await addClient();
  const { items } = (await call("GET", "/music/albums/1/releases")).body;
  const usenet = () =>
    call("POST", `/music/albums/1/releases/${items[0].id}/grab`);
  const [found] = await find();
  const youtube = () => call("POST", `/music/albums/1/youtube/${found.id}`);

  // While the Release is on its way to SABnzbd.
  const reached = Promise.withResolvers<void>();
  const go = Promise.withResolvers<void>();
  sab.added = async () => {
    reached.resolve();
    await go.promise;
  };
  const sent = usenet();
  await reached.promise;
  expect((await youtube()).status).toBe(409);
  go.resolve();
  const { grab_id } = (await sent).body;
  expect((await youtube()).status).toBe(409);
  await call("POST", `/grabs/${grab_id}/cancel`, { blocklist: false });

  expect((await youtube()).status).toBe(201);
  expect((await youtube()).status).toBe(409);
  expect((await usenet()).status).toBe(409);
  app.store.db.run("UPDATE albums SET next_search_at = 0");
  await pass("search");
  expect(sab.jobs).toEqual([]);

  // Nor one that is there.
  await pass("youtube");
  await pass("downloads");
  await pass("import");
  await find();
  expect((await youtube()).body.code).toBe("album_exists");
});

test("nothing is written where the music folder's disk is not there", async () => {
  await get();
  renameSync(music, `${music}-away`);
  await pass("youtube");
  await pass("downloads");
  expect(got).toEqual([]);
  expect(existsSync(music)).toBe(false);
  renameSync(`${music}-away`, music);
  await pass("youtube");
  expect(got).toHaveLength(3);
});

test("another music folder in Settings ends it, and nothing is written into the old one", async () => {
  const other = join(dir, "media/other");
  mkdirSync(other);
  await get();
  await call("PATCH", "/settings/root-folders", { music: [other] });
  renameSync(music, `${music}-away`);
  await pass("youtube");
  expect(got).toEqual([]);
  expect(existsSync(music)).toBe(false);
  await pass("downloads");
  expect(grabs()).toMatchObject([
    {
      state: "failed",
      failure_message: "Its music folder was taken out of Settings",
    },
  ]);
});

test("a download that lost tracks is not filed as a shorter edition", async () => {
  await get();
  await pass("youtube");
  await pass("downloads");
  rmSync(join(planned(), "tracks/0003.m4a"));
  // Without the last one, the files would be this.
  app.store.db.run("DELETE FROM album_tracks WHERE disc = 2");
  await pass("import");
  expect(existsSync(folder())).toBe(false);
  await pass("downloads");
  expect(grabs()).toMatchObject([
    {
      state: "failed",
      failure_message: "Some of its downloaded tracks are gone",
    },
  ]);
  expect(hidden()).toEqual([]);
});

test("what a crash left of the last track is not taken for another one", async () => {
  await get();
  await pass("youtube");
  const work = join(planned(), "work");
  mkdirSync(work);
  writeFileSync(join(work, "sound.m4a"), "x");
  await pass("downloads");
  await pass("import");
  expect(readdirSync(folder())).toHaveLength(3);
});

test("it can be canceled when its folder cannot be cleaned", async () => {
  const id = await get();
  const track = await running();
  chmodSync(planned(), 0o500);
  const refused = await call("POST", `/grabs/${id}/cancel`, {
    blocklist: false,
  });
  expect(refused.status).toBeGreaterThan(499);
  await track.done;
  chmodSync(planned(), 0o700);
  expect(
    (await call("POST", `/grabs/${id}/cancel`, { blocklist: false })).status,
  ).toBeLessThan(300);
  expect(hidden()).toEqual([]);
});

test("the day until the next search starts when it fails", async () => {
  app.store.db
    .query("UPDATE albums SET added_at = ?, year = 9999")
    .run(Date.now());
  await get();
  setSystemTime(new Date(Date.now() + 30 * 3_600_000));
  audio = async () => {
    throw new Error("no");
  };
  await pass("youtube");
  await pass("downloads");
  expect(grabs()[0]!.state).toBe("failed");
  const next = app.store.db
    .query<{ at: number }, []>("SELECT next_search_at AS at FROM albums")
    .get()!.at;
  expect(next - Date.now()).toBeGreaterThan(23 * 3_600_000);
});

describe("yt-dlp and ffmpeg", () => {
  const tools = tempDir();
  const log = join(tools, "log");
  const program = (name: string, body: string) => {
    writeFileSync(
      join(tools, name),
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "${name}: $a" >> '${log}'; done\n${body}\n`,
    );
    chmodSync(join(tools, name), 0o755);
  };
  const ytdlp = createYtDlp(
    () => join(tools, "yt-dlp"),
    undefined,
    Date.now,
    () => join(tools, "ffmpeg"),
  );
  const answer = (info: unknown) =>
    program("yt-dlp", `cat <<'E'\n${JSON.stringify(info)}\nE`);
  beforeEach(() => writeFileSync(log, ""));

  test("only ids in the known form are kept of an answer", async () => {
    answer({
      id: "--exec",
      title: "Album - Paper Boats",
      entries: [
        { id: "--exec=rm", title: "x", duration: 1 },
        { id: "../../../aa", title: "x", duration: 1 },
        null,
        { id: video(1), title: "Fold", duration: 180, channel: "X - Topic" },
      ],
    });
    expect(await ytdlp.album("MPREb_abcdefgh")).toMatchObject({
      list: "",
      title: "Paper Boats",
      tracks: [{ id: video(1), title: "Fold", lengthMs: 180_000 }],
    });
    answer({
      entries: [
        { id: "MPREb_abcdefgh" },
        { id: "--exec" },
        { id: "MPREb_/../x" },
      ],
    });
    expect(await ytdlp.albums("Ä & --exec #x", 5)).toEqual(["MPREb_abcdefgh"]);
    expect(readFileSync(log, "utf8")).toContain(
      "yt-dlp: --\nyt-dlp: https://music.youtube.com/search?q=%C3%84%20%26%20--exec%20%23x#albums\n",
    );
  });

  test("a tag is one argument, whatever is in it", async () => {
    const into = join(tools, "into");
    mkdirSync(into, { recursive: true });
    program("yt-dlp", `: > '${into}/sound.m4a'`);
    program("ffmpeg", `for last; do :; done; : > "$last"`);
    const tags: TrackTags = {
      title: "-i /etc/passwd\n-y\0x",
      artist: "a=b;c",
      album: "$(id)",
      albumArtist: "é",
      year: null,
      track: 1,
      tracks: 2,
      disc: 1,
      discs: 1,
    };
    expect(await ytdlp.audio(video(1), into, tags)).toBe(
      join(into, "track.m4a"),
    );
    const said = readFileSync(log, "utf8");
    expect(said).toContain(
      `yt-dlp: --\nyt-dlp: https://www.youtube.com/watch?v=${video(1)}\n`,
    );
    expect(said).toContain(
      "ffmpeg: -metadata\nffmpeg: title=-i /etc/passwd -y x\nffmpeg: -metadata\nffmpeg: artist=a=b;c\nffmpeg: -metadata\nffmpeg: album=$(id)\n",
    );
    expect(said).not.toContain("date=");

    program("ffmpeg", "echo 'bad stream' >&2; exit 1");
    await expect(ytdlp.audio(video(1), into, tags)).rejects.toThrow(
      "bad stream",
    );
  });
});
