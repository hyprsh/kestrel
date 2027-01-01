import { afterEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { MusicBrainz, pickEdition } from "../../src/music/musicbrainz.ts";
import { serve } from "../fakes.ts";
import { startApp, tempDir } from "../support.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const group = id(1);
const credit = (...names: string[]) =>
  names.map((name, i) => ({
    name,
    joinphrase: i < names.length - 1 ? " & " : "",
    artist: { id: id(900 + i), name },
  }));

const groups: Record<string, object> = {
  [group]: {
    id: group,
    title: "Paper Boats",
    "primary-type": "Album",
    "secondary-types": [],
    "first-release-date": "2004-05",
    "artist-credit": credit("The Examples", "Ann Example"),
  },
};
const edition = (n: number, tracks: number[], more: object = {}) => ({
  id: id(n),
  status: "Official",
  date: "2004-05-01",
  media: tracks.map((count) => ({ format: "CD", "track-count": count })),
  ...more,
});
const releases = [
  edition(12, [2, 1], { date: "2005-01-01" }),
  edition(11, [2, 1]),
  edition(13, [9]),
  edition(14, [1], { status: "Promotion", date: "2003-01-01" }),
];
const release = {
  ...releases[1],
  "artist-credit": credit("The Examples"),
  media: [
    {
      tracks: [
        { number: "A1", title: "Fold", length: 181_000 },
        {
          number: "A2",
          title: "Float",
          length: null,
          "artist-credit": credit("Guest"),
        },
      ],
    },
    { tracks: [{ number: "1", title: "Sink", length: 62_500 }] },
  ],
};

const json = (body: unknown, status = 200) => Response.json(body, { status });
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

/** MusicBrainz and the cover archive, as far as they are asked here. */
function outside(answer?: (url: URL) => Response | undefined) {
  const calls: { url: URL; agent: string | null; redirect?: string }[] = [];
  const fetch = async (address: string, init?: RequestInit) => {
    const url = new URL(address);
    calls.push({
      url,
      agent: new Headers(init?.headers).get("User-Agent"),
      redirect: init?.redirect,
    });
    const own = answer?.(url);
    if (own) return own;
    if (url.hostname === "coverartarchive.org")
      return Response.redirect("https://archive.org/download/x.jpg", 307);
    if (url.hostname === "archive.org")
      return Response.redirect("https://ia800.us.archive.org/x.jpg", 302);
    if (url.hostname === "ia800.us.archive.org") return new Response(jpeg);
    const path = url.pathname.replace("/ws/2/", "");
    if (path === "release-group")
      return json({
        "release-groups": [
          ...Object.values(groups),
          { ...groups[group], id: id(2), "primary-type": "Single" },
          { ...groups[group], id: "../../etc/passwd" },
          { id: id(3), title: "No artist" },
        ],
      });
    if (path === "release") return json({ releases });
    if (path === `release/${id(11)}`) return json(release);
    const found = groups[path.replace("release-group/", "")];
    return found ? json(found) : json({ error: "Not Found" }, 404);
  };
  return { fetch, calls };
}

let running: ReturnType<typeof startApp> | undefined;
afterEach(async () => {
  await running?.stop();
  running = undefined;
});

async function start(answer?: Parameters<typeof outside>[0], on = true) {
  const source = outside(answer);
  const dir = tempDir();
  const folder = (name: string) => {
    const path = join(dir, name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  running = startApp({
    dir,
    music: { fetch: source.fetch, gapMs: 1, patienceMs: 2000 },
  });
  const call = await running.admin();
  const music = folder("media/music");
  const movies = folder("media/movies");
  const series = folder("media/tv");
  if (on)
    expect(
      (await call("PATCH", "/settings/root-folders", { music: [music] }))
        .status,
    ).toBe(200);
  return { ...source, app: running, call, dir, music, movies, series };
}

test("while Music is off nothing outside is asked", async () => {
  const { call, calls } = await start(undefined, false);
  expect((await call("GET", "/settings/root-folders")).body.music).toEqual([]);
  for (const answer of [
    await call("GET", "/music/search?q=paper"),
    await call("POST", "/music/albums", { mbid: group }),
  ]) {
    expect(answer.status).toBe(409);
    expect(answer.body.code).toBe("music_off");
  }
  expect((await call("GET", "/music/albums")).body).toEqual({ albums: [] });
  expect(calls).toEqual([]);
});

test("an album is found, added with its tracks and removed", async () => {
  const { call, calls, app } = await start();
  const found = await call("GET", "/music/search?q=paper%20boats");
  expect(found.body.albums).toEqual([
    {
      mbid: group,
      artist: "The Examples & Ann Example",
      title: "Paper Boats",
      type: "Album",
      year: 2004,
      album_id: null,
    },
  ]);
  expect(calls[0]!.url.searchParams.get("query")).toBe(
    '(releasegroup:"paper" OR artist:"paper" OR creditname:"paper") AND (releasegroup:"boats" OR artist:"boats" OR creditname:"boats") AND NOT primarytype:single',
  );
  expect(calls[0]!.agent).toMatch(/^Kestrel\/dev \( https:/);
  expect(calls[0]!.redirect).toBe("error");

  const added = await call("POST", "/music/albums", { mbid: group });
  expect(added.status).toBe(201);
  expect(added.body).toMatchObject({ title: "Paper Boats", tracks: 3 });
  expect(calls.at(-1)!.url.search).toContain("inc=recordings+artist-credits");
  const { album, tracks } = (
    await call("GET", `/music/albums/${added.body.id}`)
  ).body;
  expect(album).toEqual(added.body);
  const by = (disc: number, number: number, title: string, artist: string) => ({
    disc,
    number,
    title,
    artist,
  });
  expect(tracks).toEqual([
    { ...by(1, 1, "Fold", "The Examples"), length_ms: 181_000 },
    { ...by(1, 2, "Float", "Guest"), length_ms: null },
    { ...by(2, 1, "Sink", "The Examples"), length_ms: 62_500 },
  ]);
  expect(
    (await call("GET", "/music/search?q=paper")).body.albums[0].album_id,
  ).toBe(added.body.id);

  const asked = calls.length;
  expect((await call("POST", "/music/albums", { mbid: group })).status).toBe(
    409,
  );
  expect(calls.length).toBe(asked);

  const gone = await call("DELETE", `/music/albums/${added.body.id}`);
  expect(gone.status).toBe(200);
  expect((await call("GET", "/music/albums")).body.albums).toEqual([]);
  expect(
    app.store.db.query("SELECT count(*) AS n FROM album_tracks").get(),
  ).toEqual({ n: 0 });
  const log = (await call("GET", "/events")).body.items.map(
    (e: { kind: string }) => e.kind,
  );
  expect(log).toContain("album_added");
  expect(log).toContain("album_removed");
});

test("an album added twice at once is there once", async () => {
  const { call } = await start();
  const both = await Promise.all([
    call("POST", "/music/albums", { mbid: group }),
    call("POST", "/music/albums", { mbid: group }),
  ]);
  expect(both.map((a) => a.status).sort()).toEqual([201, 409]);
  expect((await call("GET", "/music/albums")).body.albums).toHaveLength(1);
});

test("an album MusicBrainz joined to another is stored under the id it has now", async () => {
  const old = id(7);
  const { call } = await start((url) =>
    url.pathname.endsWith(`release-group/${old}`)
      ? json(groups[group])
      : undefined,
  );
  const added = await call("POST", "/music/albums", { mbid: old });
  expect(added.body.mbid).toBe(group);
  expect((await call("POST", "/music/albums", { mbid: old })).status).toBe(409);
});

test("what MusicBrainz does not know, or is no id, is refused", async () => {
  const { call, calls } = await start((url) =>
    url.searchParams.get("release-group") === id(8)
      ? json({ releases: [] })
      : url.pathname.endsWith(id(8))
        ? json({ ...groups[group], id: id(8) })
        : undefined,
  );
  expect(
    (await call("POST", "/music/albums", { mbid: "../artist/x" })).status,
  ).toBe(422);
  expect((await call("GET", "/music/search?q=%20")).status).toBe(422);
  expect(calls).toEqual([]);
  expect((await call("POST", "/music/albums", { mbid: id(6) })).status).toBe(
    404,
  );
  const empty = await call("POST", "/music/albums", { mbid: id(8) });
  expect(empty.status).toBe(404);
  expect(empty.body.detail).toContain("no track list");
});

test("a busy MusicBrainz is asked again, and given up on in the end", async () => {
  let busy = 6;
  const { fetch, calls } = outside(() =>
    busy-- > 0 ? json({ error: "busy" }, 503) : undefined,
  );
  const patient = new MusicBrainz({ version: "1", fetch, gapMs: 1 });
  expect(await patient.search("paper")).toHaveLength(1);
  expect(calls).toHaveLength(7);

  busy = Infinity;
  const short = new MusicBrainz({
    version: "1",
    fetch,
    gapMs: 1,
    patienceMs: 50,
  });
  await expect(short.search("paper")).rejects.toThrow("busy");
});

test("requests to MusicBrainz go one after the other, a gap apart", async () => {
  const starts: number[] = [];
  let open = 0;
  const source = outside();
  const musicbrainz = new MusicBrainz({
    version: "1",
    gapMs: 40,
    fetch: async (url, init) => {
      starts.push(performance.now());
      expect(++open).toBe(1);
      await Bun.sleep(5);
      open--;
      return source.fetch(url, init);
    },
  });
  await Promise.all(["a", "b", "c"].map((q) => musicbrainz.search(q)));
  expect(starts).toHaveLength(3);
  for (const i of [1, 2])
    expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(38);
});

test("the album with the most editions is first, and any word will do only when not all are found", async () => {
  let all = [
    { ...groups[group], id: id(5), title: "Tribute to Paper Boats", count: 1 },
    { ...groups[group], count: 76 },
    { ...groups[group], id: id(6), title: "Paper Boats Live", count: 6 },
  ];
  const { fetch, calls } = outside((url) =>
    url.searchParams.has("dismax")
      ? undefined
      : json({ "release-groups": all }),
  );
  const musicbrainz = new MusicBrainz({ version: "1", fetch, gapMs: 1 });
  const titles = async (query: string) =>
    (await musicbrainz.search(query)).map((a) => a.title);
  const asked = () =>
    calls.splice(0).map((c) => c.url.searchParams.get("query"));
  expect(await titles("paper boats")).toEqual([
    "Paper Boats",
    "Paper Boats Live",
    "Tribute to Paper Boats",
  ]);
  expect(asked()).toHaveLength(1);

  // Typed search syntax stays text, and a sign alone is no word.
  await titles('a" OR b\\ & (c:d)');
  const word = (w: string) =>
    `(releasegroup:"${w}" OR artist:"${w}" OR creditname:"${w}")`;
  expect(asked()).toEqual([
    `${["a ", "OR", "b ", "(c:d)"].map(word).join(" AND ")} AND NOT primarytype:single`,
  ]);

  all = [];
  expect(await titles("papr boats")).toEqual(["Paper Boats"]);
  expect(asked()).toEqual([expect.any(String), "papr boats"]);
  await titles("???");
  expect(asked()).toEqual(["???"]);
});

test("a search nobody waits for any more costs no request", async () => {
  const { fetch, calls } = outside();
  const musicbrainz = new MusicBrainz({ version: "1", fetch, gapMs: 20 });
  const typed = new AbortController();
  const first = musicbrainz.search("p");
  const left = musicbrainz.search("pa", typed.signal);
  const last = musicbrainz.search("paper");
  typed.abort();
  await expect(left).rejects.toThrow();
  expect(await first).toHaveLength(1);
  expect(await last).toHaveLength(1);
  expect(
    calls.map((c) => /"(\w+)"/.exec(c.url.searchParams.get("query")!)![1]),
  ).toEqual(["p", "paper"]);
});

test("a search whose page has gone is no error in the log", async () => {
  const asked = Promise.withResolvers<void>();
  const app = startApp({
    music: {
      gapMs: 1,
      fetch: (_, init) =>
        new Promise((_, reject) => {
          asked.resolve();
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal!.reason),
          );
        }),
    },
  });
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    const call = await app.admin();
    await call("PATCH", "/settings/root-folders", { music: [tempDir()] });
    const page = new AbortController();
    const search = call(
      "GET",
      "/music/search?q=paper",
      undefined,
      {},
      page.signal,
    );
    await asked.promise;
    page.abort();
    await expect(search).rejects.toThrow();
    await Bun.sleep(100);
    expect(log).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
    await app.stop();
  }
});

test("the edition most others agree with stands for the album", () => {
  const e = (mbid: string, tracks: number, more: object = {}) => ({
    mbid,
    tracks,
    official: true,
    video: false,
    date: "2004",
    ...more,
  });
  expect(pickEdition([])).toBeNull();
  expect(
    pickEdition([e("deluxe", 20), e("b", 12, { date: "2005" }), e("a", 12)])
      ?.mbid,
  ).toBe("a");
  expect(
    pickEdition([e("dvd", 12, { video: true, date: "2001" }), e("cd", 12)])
      ?.mbid,
  ).toBe("cd");
  expect(
    pickEdition([e("promo", 3, { official: false }), e("cd", 12)])?.mbid,
  ).toBe("cd");
  expect(pickEdition([e("only", 3, { official: false })])?.mbid).toBe("only");
});

test("a cover is fetched once, kept, and goes with its album", async () => {
  const { call, calls, app, dir } = await start();
  const { id: album } = (await call("POST", "/music/albums", { mbid: group }))
    .body;
  const before = calls.length;
  const url = new URL(
    `/api/v2/music/albums/${album}/cover`,
    app.app.server.url,
  );
  const key = (await call("POST", "/api-key")).body;
  const headers = { "X-Api-Key": key.key };
  for (let i = 0; i < 2; i++) {
    const cover = await fetch(url, { headers });
    expect(cover.status).toBe(200);
    expect(cover.headers.get("Content-Type")).toBe("image/jpeg");
    expect(await cover.bytes()).toEqual(jpeg);
  }
  expect(calls.slice(before).map((c) => c.url.hostname)).toEqual([
    "coverartarchive.org",
    "archive.org",
    "ia800.us.archive.org",
  ]);
  const covers = join(dir, "cache", "covers");
  expect(readdirSync(covers)).toEqual([`${album}.jpg`]);
  await call("DELETE", `/music/albums/${album}`);
  expect(readdirSync(covers)).toEqual([]);
});

test("a cover from elsewhere, or that is no picture, is not taken", async () => {
  let answer = () => Response.redirect("https://example.com/x.jpg", 302);
  const { call, calls, dir } = await start((url) =>
    url.hostname === "coverartarchive.org" ? answer() : undefined,
  );
  const { id: album } = (await call("POST", "/music/albums", { mbid: group }))
    .body;
  const cover = () => call("GET", `/music/albums/${album}/cover`);
  expect((await cover()).status).toBe(502);
  answer = () => Response.redirect("http://archive.org/x.jpg", 302);
  expect((await cover()).status).toBe(502);
  answer = () =>
    Response.redirect("https://coverartarchive.org/again.jpg", 302);
  expect((await cover()).status).toBe(502);
  answer = () => new Response("<html>");
  expect((await cover()).status).toBe(502);
  expect(calls.some((c) => c.url.hostname === "example.com")).toBe(false);
  expect(existsSync(join(dir, "cache", "covers"))).toBe(false);

  // An album without a cover is not asked about each time.
  answer = () => new Response(null, { status: 404 });
  expect((await cover()).status).toBe(404);
  const asked = calls.length;
  expect((await cover()).status).toBe(404);
  expect(calls.length).toBe(asked);
});

test("the music folder keeps apart from Movies and Series", async () => {
  const { call, dir, music, movies, series } = await start();
  const save = (body: object) => call("PATCH", "/settings/root-folders", body);
  const inside = join(movies, "music");
  mkdirSync(inside);
  const link = join(dir, "link");
  symlinkSync(series, link);
  for (const path of [movies, inside, join(dir, "media"), link]) {
    const refused = await save({ music: [path] });
    expect(refused.status).toBe(422);
    expect(refused.body.errors[0].field).toBe("music[0]");
  }
  expect((await save({ movies: [music] })).status).toBe(422);
  expect(
    (await save({ movies: [movies], series: [series] })).body.music,
  ).toEqual([music]);
  // Without a folder Music is off again, which Movies and Series cannot be.
  expect((await save({ music: [] })).body.music).toEqual([]);
  expect((await call("GET", "/music/search?q=paper")).status).toBe(409);
  expect((await save({ movies: [] })).status).toBe(422);
});

/** A Newznab indexer that answers every search with these names, and the searches it was asked. */
function newznab(names: [name: string, mb: number, category: number][]) {
  const asked: URLSearchParams[] = [];
  const url = serve((_, { searchParams: query }) => {
    if (query.get("t") === "caps")
      return new Response(
        '<caps><limits max="100" default="100"/><searching><search available="yes" supportedParams="q"/></searching></caps>',
      );
    asked.push(query);
    return new Response(
      `<rss><channel>${names
        .map(
          ([name, mb, category], i) =>
            `<item><title>${name}</title><guid>${name}</guid><enclosure url="http://indexer.example/${i}" length="${mb * 1e6}"/><attr name="category" value="${category}"/></item>`,
        )
        .join("")}</channel></rss>`,
    );
  });
  return { url, asked };
}

test("an Album's Releases are searched for, best first, and a failing indexer is named", async () => {
  const good = newznab([
    ["The Examples-Paper Boats-2004-GRP", 90, 3010],
    ["The Examples-Paper Boats-24BIT-WEB-FLAC-2004-GRP", 900, 3040],
    ["The Examples-Paper Boats Live-CD-FLAC-2004-GRP", 400, 3040],
    ["The Examples-Paper Boats-CD-FLAC-2004-GRP", 400, 3040],
    ["The Examples-Tin Cars-CD-FLAC-2004-GRP", 400, 3040],
  ]);
  const bad = serve(() => new Response("", { status: 500 }));
  const { call, app } = await start();
  for (const [name, url] of [
    ["Good", good.url],
    ["Bad", bad],
  ])
    expect(
      (
        await call("POST", "/plugin-instances", {
          plugin_id: "newznab",
          name,
          config: { url, api_key: "k", search_gap_seconds: 0 },
        })
      ).status,
    ).toBe(201);
  const { id: album } = (await call("POST", "/music/albums", { mbid: group }))
    .body;
  good.asked.length = 0;
  const first = await call("GET", `/music/albums/${album}/releases`);
  expect(first.status).toBe(200);
  expect(
    first.body.items.map((i: { name: string; quality: string }) => [
      i.quality,
      i.name.slice(13),
    ]),
  ).toEqual([
    ["flac", "Paper Boats-CD-FLAC-2004-GRP"],
    ["flac24", "Paper Boats-24BIT-WEB-FLAC-2004-GRP"],
    ["unknown", "Paper Boats-2004-GRP"],
    ["flac", "Paper Boats Live-CD-FLAC-2004-GRP"],
  ]);
  expect(first.body.items[3].extra).toBe("live");
  expect(first.body.failures).toMatchObject([{ indexer: "Bad" }]);
  expect(first.body.indexers_asked).toBe(2);
  expect(good.asked.map((q) => [q.get("t"), q.get("cat"), q.get("q")])).toEqual(
    [["search", "3010,3040", "The Examples Paper Boats"]],
  );

  // What is on the Blocklist goes last.
  app.store.db
    .query(
      "INSERT INTO blocklist (release_name, guid, published_at, size, reason, created_at) VALUES (?1, ?1, 0, 0, 'test', 0)",
    )
    .run("The Examples-Paper Boats-CD-FLAC-2004-GRP");
  const again = (await call("GET", `/music/albums/${album}/releases`)).body;
  expect(again.items.at(-1)).toMatchObject({
    blocked: true,
    name: "The Examples-Paper Boats-CD-FLAC-2004-GRP",
  });

  const asked = good.asked.length;
  await call("PATCH", "/settings/root-folders", { music: [] });
  expect((await call("GET", `/music/albums/${album}/releases`)).status).toBe(
    409,
  );
  expect(good.asked.length).toBe(asked);
});
