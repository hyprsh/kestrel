import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { serve } from "../fakes.ts";
import { startApp, tempDir } from "../support.ts";

interface Job {
  id: string;
  category: string;
  name: string;
  status: string;
  message?: string;
}

/** SABnzbd as far as a Grab needs it. A job of a category it does not know goes to the default one, as there. */
function sabnzbd() {
  const sab = {
    categories: ["movies", "tv", "music"],
    jobs: [] as Job[],
    listed: [] as string[],
    down: false,
    /** Waited for once a job is in, before its id is answered. */
    added: async () => {},
    url: "",
  };
  let count = 0;
  sab.url = serve(async (request, { searchParams: query }) => {
    if (sab.down) return new Response("", { status: 503 });
    const mode = query.get("mode");
    if (mode === "version") return Response.json({ version: "4.5.0" });
    if (mode === "get_config")
      return Response.json({
        config: {
          misc: { complete_dir: "/nowhere" },
          categories: ["*", ...sab.categories].map((name) => ({ name })),
        },
      });
    if (mode === "addfile") {
      const file = (await request.formData()).get("name") as File;
      const wanted = query.get("cat")!;
      const id = `job-${++count}`;
      sab.jobs.push({
        id,
        category: sab.categories.includes(wanted) ? wanted : "*",
        name: file.name,
        status: "Downloading",
      });
      await sab.added();
      return Response.json({ status: true, nzo_ids: [id] });
    }
    if (query.get("name") === "delete") {
      sab.jobs = sab.jobs.filter((j) => j.id !== query.get("value"));
      return Response.json({ status: true });
    }
    const done = (j: Job) => ["Completed", "Failed"].includes(j.status);
    const category = query.get("category");
    if (category && mode === "queue") sab.listed.push(category);
    const jobs = sab.jobs.filter((j) => !category || j.category === category);
    return Response.json(
      mode === "queue"
        ? {
            queue: {
              slots: jobs
                .filter((j) => !done(j))
                .map((j) => ({
                  nzo_id: j.id,
                  filename: j.name,
                  cat: j.category,
                  status: j.status,
                  mb: "400",
                  mbleft: "100",
                  timeleft: "0:01:00",
                })),
            },
          }
        : {
            history: {
              slots: jobs.filter(done).map((j) => ({
                nzo_id: j.id,
                name: j.name,
                category: j.category,
                status: j.status,
                fail_message: j.message ?? "",
                storage: "",
                bytes: 1,
              })),
            },
          },
    );
  });
  return sab;
}

const flac = "The Examples-Paper Boats-CD-FLAC-2004-GRP";
const mp3 = "The Examples-Paper Boats-CD-MP3-320-2004-GRP";

/** An indexer with two Releases of the album. `gone` are the names it has no NZB of. */
function newznab() {
  const indexer = { gone: false, fetched: 0, url: "" };
  indexer.url = serve((request, { pathname, searchParams: query }) => {
    if (pathname.startsWith("/nzb")) {
      indexer.fetched++;
      return indexer.gone
        ? new Response("", { status: 404 })
        : new Response('<?xml version="1.0"?><nzb></nzb>');
    }
    if (query.get("t") === "caps")
      return new Response(
        '<caps><limits max="100" default="100"/><searching><search available="yes" supportedParams="q"/></searching></caps>',
      );
    const origin = new URL(request.url).origin;
    return new Response(
      `<rss><channel>${[flac, mp3]
        .map(
          (name, i) =>
            `<item><title>${name}</title><guid>${name}</guid><pubDate>Thu, 01 May 2025 10:00:00 +0000</pubDate><enclosure url="${origin}/nzb/${i}" length="400000000"/><attr name="category" value="${i ? 3010 : 3040}"/></item>`,
        )
        .join("")}</channel></rss>`,
    );
  });
  return indexer;
}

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
        kind: null,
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
  // Its Import comes with the next step. Until then it waits, and the Movies' Import leaves it alone.
  await app.app.jobs.pass("import");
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
  expect((await call("DELETE", "/music/albums/1")).status).toBe(204);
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
      expect(r.status).toBe(204),
    ));
  const answer = await grab();
  expect(answer.status).toBe(404);
  expect(sab.jobs).toEqual([]);
  expect(grabs()).toEqual([]);
});
