import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { startApp, tempDir } from "../support.ts";
import { flac, mp3, newznab, sabnzbd } from "./fakes.ts";

const sab = sabnzbd();
const indexers = [newznab(), newznab()];

let app: ReturnType<typeof startApp>;
let call: Awaited<ReturnType<typeof app.admin>>;
beforeEach(async () => {
  sab.jobs = [];
  sab.listed = [];
  sab.categories = ["movies", "tv", "music"];
  sab.down = false;
  sab.added = async () => {};
  for (const i of indexers) Object.assign(i, { gone: false, fetched: 0 });
  const dir = tempDir();
  const music = join(dir, "media/music");
  mkdirSync(music, { recursive: true });
  app = startApp({ dir });
  call = await app.admin();
  await call("PATCH", "/settings/root-folders", { music: [music] });
  for (const [plugin_id, name, config] of [
    ["sabnzbd", "SABnzbd", { url: sab.url, api_key: "k" }],
    ...indexers.map((i, n) => [
      "newznab",
      `Indexer ${n + 1}`,
      { url: i.url, api_key: "k", search_gap_seconds: 0 },
    ]),
  ] as const)
    expect(
      (await call("POST", "/plugin-instances", { plugin_id, name, config }))
        .status,
    ).toBe(201);
  app.store.db.run(
    "INSERT INTO albums (id, mbid, release_mbid, artist, title, type, year, added_at) VALUES (1, 'a', 'b', 'The Examples', 'Paper Boats', 'Album', 2004, 0)",
  );
  app.store.db.run(
    "INSERT INTO album_tracks (album_id, disc, number, title, artist, length_ms) VALUES (1, 1, 1, 'Fold', 'The Examples', 2400000)",
  );
});
afterEach(() => app.stop());

const poll = () => app.app.jobs.pass("downloads");
const grabs = () =>
  app.store.db
    .query<
      {
        release_name: string;
        state: string;
        failure: string | null;
        album_id: number | null;
      },
      []
    >("SELECT release_name, state, failure, album_id FROM grabs ORDER BY id")
    .all();
const blocklist = async () =>
  (await call("GET", "/blocklist")).body.items.map(
    (b: { release_name: string }) => b.release_name,
  );

/** Searches, and grabs the Release of this name. */
async function grab(name = flac) {
  const { items } = (await call("GET", "/music/albums/1/releases")).body;
  const { id } = items.find((i: { name: string }) => i.name === name);
  return call("POST", `/music/albums/1/releases/${id}/grab`);
}

test("a Grab goes to the music category and is followed until it is done", async () => {
  const sent = await grab();
  expect(sent.status).toBe(201);
  const id = sent.body.grab_id;
  expect(sab.jobs).toMatchObject([
    { category: "music", name: `${flac}.nzb`, status: "Downloading" },
  ]);
  await poll();
  const { items } = (await call("GET", "/queue")).body;
  expect(items).toMatchObject([
    {
      phase: "downloading",
      grab: {
        id,
        title_id: null,
        kind: "music",
        album: { id: 1, artist: "The Examples", title: "Paper Boats" },
        release_name: flac,
      },
    },
  ]);
  expect((await call("GET", "/grabs?q=paper%20boats")).body.items).toHaveLength(
    1,
  );
  sab.jobs[0]!.status = "Completed";
  await poll();
  expect(grabs()).toMatchObject([{ state: "completed", album_id: 1 }]);
  expect((await call("GET", `/grabs/${id}/steps`)).body).toMatchObject({
    grabbed_by: "by_hand",
    quality: null,
    formats: [],
    still_wanted: false,
  });
  expect(
    app.store.db
      .query(
        "SELECT kind FROM events WHERE album_id = 1 AND kind LIKE 'grab%' ORDER BY id",
      )
      .all(),
  ).toEqual([
    { kind: "grab" },
    { kind: "grab_downloading" },
    { kind: "grab_completed" },
  ]);
});

test("SABnzbd is asked about music only while an Album is on its way", async () => {
  await app.app.jobs.pass("downloads");
  app.store.db.run(
    `INSERT INTO grabs (release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_instance_id, client_job_id, state, created_at, updated_at)
     VALUES ('g', 'A Movie', '', 1, 0, 0, '{}', '{}', 1, 'movie-1', 'sent', 0, 0)`,
  );
  sab.jobs.push({
    id: "movie-1",
    category: "movies",
    name: "A Movie",
    status: "Downloading",
  });
  await poll();
  expect(sab.listed).toEqual(["movies", "tv"]);
  await grab();
  sab.listed = [];
  await poll();
  expect(sab.listed).toEqual(["movies", "tv", "music"]);
  // Music switched off meanwhile: the download is still followed, and no new one starts.
  await call("PATCH", "/settings/root-folders", { music: [] });
  await poll();
  expect(grabs().at(-1)).toMatchObject({ state: "downloading" });
  expect(
    (await call("POST", "/music/albums/1/releases/x/grab")).body.code,
  ).toBe("music_off");
});

test("a failed or lost download is blocklisted, and nothing else is grabbed by itself", async () => {
  await grab();
  Object.assign(sab.jobs[0]!, { status: "Failed", message: "missing" });
  await poll();
  expect(grabs()).toMatchObject([
    { state: "failed", failure: "download_failed" },
  ]);
  expect(sab.jobs).toEqual([]);
  expect(await blocklist()).toEqual([flac]);

  expect((await grab(mp3)).status).toBe(201);
  sab.jobs = [];
  await poll();
  await poll();
  expect(grabs()).toMatchObject([
    {},
    { release_name: mp3, state: "failed", failure: "lost" },
  ]);
  expect(await blocklist()).toEqual([mp3, flac]);
  expect(sab.jobs).toEqual([]);
});

test("a canceled Grab leaves SABnzbd, and with blocklist its Release is not offered first again", async () => {
  const { grab_id } = (await grab()).body;
  const canceled = await call("POST", `/grabs/${grab_id}/cancel`, {
    blocklist: true,
  });
  expect(canceled.status).toBe(204);
  expect(sab.jobs).toEqual([]);
  expect(grabs()).toEqual([]);
  const { items } = (await call("GET", "/music/albums/1/releases")).body;
  expect(items.at(-1)).toMatchObject({ name: flac, blocked: true });

  // The Grab is gone, and the Blocklist still knows what it was for.
  const entry = async () => (await call("GET", "/blocklist")).body.items[0];
  expect(await entry()).toMatchObject({
    release_name: flac,
    grab_id: null,
    title_id: null,
    album: { id: 1, artist: "The Examples", title: "Paper Boats" },
  });
  expect((await call("DELETE", "/music/albums/1")).status).toBe(200);
  expect(await entry()).toMatchObject({ release_name: flac, album: null });
  expect(
    (await call("DELETE", `/blocklist/${(await entry()).id}`)).status,
  ).toBe(204);
  expect(await entry()).toBeUndefined();
});

test("the Grabs of Albums are a kind of their own", async () => {
  const { grab_id } = (await grab()).body;
  const ids = async (query: string) =>
    (await call("GET", `/grabs?${query}`)).body.items.map(
      (g: { id: number }) => g.id,
    );
  expect(await ids("kind=music")).toEqual([grab_id]);
  expect(await ids("kind=music&kind=movie&kind=series")).toEqual([grab_id]);
  expect(await ids("kind=movie&kind=series")).toEqual([]);
  sab.jobs[0]!.status = "Failed";
  await poll();
  expect((await call("DELETE", "/music/albums/1")).status).toBe(200);
  expect((await call("GET", "/grabs?kind=music")).body.items).toMatchObject([
    { id: grab_id, kind: "music", album: null },
  ]);
});

test("discarding several stalled Imports says what is searched for again", async () => {
  const stalled = (name: string) =>
    app.store.db.run(
      `INSERT INTO grabs (album_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_instance_id, client_job_id, state, stalled_reason, stalled_since, created_at, updated_at)
       VALUES (?1, ?2, ?2, '', 1, 0, 0, '{}', '{}', 1, ?2, 'importing', 'disk full', 1, 0, 0)`,
      [name === "movie" ? null : 1, name],
    );
  const confirm = async () =>
    (await call("GET", "/attention")).body.rows
      .find((r: { kind: string }) => r.kind === "stalled_imports")
      .actions.find((a: { key: string }) => a.key === "discard").confirm;
  stalled("a");
  stalled("b");
  expect(await confirm()).toBe(
    "Discard 2 Grabs? Their downloaded files are deleted.",
  );
  stalled("movie");
  expect(await confirm()).toBe(
    "Discard 3 Grabs? Their downloaded files are deleted and the Versions are searched for again, but not the albums.",
  );
});

test("an Album is downloaded once at a time", async () => {
  const { items } = (await call("GET", "/music/albums/1/releases")).body;
  const both = await Promise.all(
    items
      .slice(0, 2)
      .map((i: { id: string }) =>
        call("POST", `/music/albums/1/releases/${i.id}/grab`),
      ),
  );
  expect(both.map((a) => a.status).sort()).toEqual([201, 409]);
  expect(sab.jobs).toHaveLength(1);
  expect((await grab(mp3)).status).toBe(409);
});

test("without a music category in SABnzbd nothing is sent or fetched", async () => {
  sab.categories = ["movies", "tv"];
  const refused = await grab();
  expect(refused.status).toBe(409);
  expect(refused.body).toMatchObject({ code: "no_category" });
  expect(refused.body.detail).toContain('"music"');
  expect(sab.jobs).toEqual([]);
  expect(indexers.map((i) => i.fetched)).toEqual([0, 0]);
  expect(grabs()).toEqual([]);
  // Nothing is left that blocks the next try.
  sab.categories = ["music"];
  expect((await grab()).status).toBe(201);
});

test("the category can have another name", async () => {
  const { items } = (await call("GET", "/plugin-instances")).body;
  const client = items.find(
    (i: { plugin_id: string }) => i.plugin_id === "sabnzbd",
  );
  const saved = await call("PATCH", `/plugin-instances/${client.id}`, {
    config: { ...client.config, music_category: "albums" },
  });
  expect(saved.status).toBe(200);
  expect((await grab()).body.detail).toContain('"albums"');
  sab.categories.push("albums");
  expect((await grab()).status).toBe(201);
  expect(sab.jobs[0]!.category).toBe("albums");
  sab.listed.length = 0;
  await app.app.jobs.pass("downloads");
  expect(sab.listed).toContain("albums");
  expect(sab.listed).not.toContain("music");
});

test("the NZB comes from another indexer when the first has none, and a Release unknown here is refused", async () => {
  const { items } = (await call("GET", "/music/albums/1/releases")).body;
  const chosen = items[0];
  indexers[chosen.indexer === "Indexer 1" ? 0 : 1]!.gone = true;
  expect(
    (await call("POST", `/music/albums/1/releases/${chosen.id}/grab`)).status,
  ).toBe(201);
  expect(indexers.map((i) => i.fetched)).toEqual([1, 1]);
  expect(
    (await call("POST", "/music/albums/1/releases/unknown/grab")).body.code,
  ).toBe("release_expired");
  expect(
    (await call("POST", "/music/albums/9/releases/unknown/grab")).status,
  ).toBe(404);
});

test("removing an Album cancels its download first, and stops when SABnzbd cannot be reached", async () => {
  await grab();
  sab.down = true;
  expect((await call("DELETE", "/music/albums/1")).status).toBe(502);
  expect((await call("GET", "/music/albums")).body.albums).toHaveLength(1);
  expect(grabs()).toHaveLength(1);
  sab.down = false;
  expect((await call("DELETE", "/music/albums/1")).status).toBe(200);
  expect(sab.jobs).toEqual([]);
  expect(grabs()).toEqual([]);
});

test("a download still running after a restart is found again", async () => {
  await grab();
  await poll();
  const { dir } = app;
  await app.app.stop();
  app.store.close();
  app = startApp({ dir });
  await poll();
  expect(grabs()).toMatchObject([{ state: "downloading", album_id: 1 }]);
});

test("a Grab goes on when the page that asked is closed", async () => {
  const { items } = (await call("GET", "/music/albums/1/releases")).body;
  const page = new AbortController();
  sab.added = async () => {
    page.abort();
    await Bun.sleep(50);
  };
  await expect(
    call(
      "POST",
      `/music/albums/1/releases/${items[0].id}/grab`,
      undefined,
      {},
      page.signal,
    ),
  ).rejects.toThrow();
  for (let i = 0; i < 100 && !grabs().length; i++) await Bun.sleep(10);
  expect(grabs()).toMatchObject([{ state: "sent", album_id: 1 }]);
  expect(sab.jobs).toHaveLength(1);
});

test("a finished download that SABnzbd forgot is not held against its Release", async () => {
  await grab();
  sab.jobs[0]!.status = "Completed";
  await poll();
  sab.jobs = [];
  await poll();
  await poll();
  expect(grabs()).toMatchObject([{ state: "failed", failure: "lost" }]);
  expect(await blocklist()).toEqual([]);
});

test("an Album removed while its Release is being sent leaves no job behind", async () => {
  sab.added = async () =>
    void (await call("DELETE", "/music/albums/1").then((r) =>
      expect(r.status).toBe(200),
    ));
  const answer = await grab();
  expect(answer.status).toBe(404);
  expect(sab.jobs).toEqual([]);
  expect(grabs()).toEqual([]);
});
