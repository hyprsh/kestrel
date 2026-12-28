import { describe, expect, test } from "bun:test";
import { newznab } from "../../src/plugins/adapters/newznab.ts";
import { rootName } from "../../src/plugins/adapters/xml.ts";
import type { SearchQuery } from "../../src/plugins/indexer.ts";
import { type Connection, withDefaults } from "../../src/plugins/plugin.ts";
import { deadUrl, serve } from "../fakes.ts";

const key = "0123456789abcdef0123456789abcdef";
const fixture = (name: string) =>
  Bun.file(`${import.meta.dir}/testdata/newznab/${name}`);

// What each function (`t=`) answers, and every request made.
let answers: Record<
  string,
  {
    file?: string;
    status?: number;
    headers?: Record<string, string>;
    body?: string;
  }
> = {};
let calls: URL[] = [];
const url = serve((_, at) => {
  calls.push(at);
  const found =
    answers[at.pathname === "/nzb/release" ? "get" : at.searchParams.get("t")!];
  if (!found) return new Response("", { status: 404 });
  return new Response(found.file ? fixture(found.file) : (found.body ?? ""), {
    status: found.status ?? 200,
    headers: found.headers,
  });
});
const serving = (next: typeof answers) => {
  answers = next;
  calls = [];
};
const last = () => calls.at(-1)!.searchParams;

const conn = (extra: Record<string, unknown> = {}): Connection => ({
  id: 1,
  config: { url, api_key: key, ...extra },
});
const rss: SearchQuery = { media: "movie", mode: "rss" };

test("reads limits, searches and categories from the caps", async () => {
  serving({ caps: { file: "caps.xml" } });
  const caps = await newznab.caps(conn());
  expect(caps).toMatchObject({
    pageSize: 50,
    maxPageSize: 100,
    text: { available: true, params: ["q"] },
    movie: { available: true, params: ["q", "imdbid", "tmdbid", "genre"] },
  });
  expect(caps.categories.map((c) => `${c.id} ${c.name}`)).toEqual([
    "2000 Movies",
    "2030 Movies/SD",
    "2040 Movies/HD",
    "2045 Movies/UHD",
    "5000 TV",
    "5040 TV/HD",
    "5045 TV/UHD",
    "102050 Custom Anime",
  ]);
  expect(last().get("apikey")).toBe(key);
});

test("sends a Movie search by IDs and reads the feed", async () => {
  serving({ movie: { file: "movie.xml" } });
  const result = await newznab.search(conn(), {
    media: "movie",
    mode: "ids",
    imdbId: "tt0133093",
    tmdbId: 603,
    limit: 50,
    offset: 100,
  });
  expect(Object.fromEntries(last())).toEqual({
    t: "movie",
    imdbid: "0133093",
    tmdbid: "603",
    cat: "2000",
    extended: "1",
    offset: "100",
    limit: "50",
    apikey: key,
  });
  expect(result).toMatchObject({
    total: 2,
    offset: 0,
    limits: { apiCurrent: 12, apiMax: 100, grabCurrent: 3, grabMax: 50 },
  });
  expect(result.releases[0]).toEqual({
    guid: "https://indexer.example/details/aaaa1111",
    title: "The.Matrix.1999.2160p.UHD.BluRay.x265-GRP",
    downloadUrl: "https://indexer.example/getnzb/aaaa1111.nzb&i=1&r=SECRET",
    infoUrl: "https://indexer.example/details/aaaa1111",
    publishDate: Date.UTC(2025, 6, 1, 22, 30),
    size: 58_000_000_000,
    categories: [2000, 2045],
    imdbId: "tt0133093",
    tmdbId: 603,
    tvdbId: 0,
    season: "",
    episode: "",
    languages: ["English", "German", "French"],
    grabs: 42,
    scene: true,
    nuked: false,
    password: 0,
    files: 120,
    group: "alt.binaries.movies",
  });
  expect(result.releases[1]).toMatchObject({
    publishDate: Date.UTC(2025, 5, 30, 9),
    imdbId: "tt0133093",
    nuked: true,
    scene: false,
    password: 2,
    size: 9_000_000_000,
    languages: [],
  });
});

test("reads the API limits in any letter case", async () => {
  serving({ movie: { file: "movie_camelcase_limits.xml" } });
  expect((await newznab.search(conn(), rss)).limits).toEqual({
    apiCurrent: 12,
    apiMax: 100,
    grabCurrent: 3,
    grabMax: 50,
  });
});

test("sends IDs, season and episode for a Series", async () => {
  serving({ tvsearch: { file: "tvsearch.xml" } });
  const result = await newznab.search(conn(), {
    media: "tv",
    mode: "ids",
    tvdbId: 81189,
    season: "1",
    episode: "2",
  });
  expect(Object.fromEntries(last())).toMatchObject({
    t: "tvsearch",
    tvdbid: "81189",
    season: "1",
    ep: "2",
    cat: "5000",
  });
  expect(result.limits).toBeNull();
  expect(result.releases[0]).toMatchObject({
    guid: "cccc3333",
    tvdbId: 81189,
    season: "1",
    episode: "2",
    imdbId: "tt0903747",
  });
  await newznab.search(conn(), {
    media: "tv",
    mode: "ids",
    tvdbId: 81189,
    season: "0",
  });
  expect([last().get("season"), last().has("ep")]).toEqual(["00", false]);
  await newznab.search(conn(), {
    media: "tv",
    mode: "ids",
    tvdbId: 1,
    season: "2025",
    episode: "03/15",
  });
  expect([last().get("season"), last().get("ep")]).toEqual(["2025", "03/15"]);
});

test("searches text and the feed, in the query’s, the instance’s or the default categories", async () => {
  serving({
    search: { file: "empty.xml" },
    movie: { file: "empty.xml" },
    tvsearch: { file: "empty.xml" },
  });
  await newznab.search(conn(), {
    media: "movie",
    mode: "text",
    text: "The Matrix 1999",
  });
  expect(Object.fromEntries(last())).toMatchObject({
    t: "search",
    q: "The Matrix 1999",
    cat: "2000",
  });
  await newznab.search(conn(), { media: "tv", mode: "rss", limit: 100 });
  expect([
    last().get("t"),
    last().get("cat"),
    last().get("limit"),
    last().has("q"),
  ]).toEqual(["tvsearch", "5000", "100", false]);
  await newznab.search(conn({ movie_categories: "2040, 2045" }), rss);
  expect(last().get("cat")).toBe("2040,2045");
  await newznab.search(conn({ movie_categories: "2040" }), {
    ...rss,
    categories: [2030, 102050],
  });
  expect(last().get("cat")).toBe("2030,102050");
});

test("refuses a bad search or config before asking", async () => {
  serving({});
  await expect(
    newznab.search(conn({ movie_categories: "2000,movies" }), rss),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    newznab.search(conn(), { media: "movie", mode: "text", text: " " }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(
    newznab.search(conn({ url: "indexer.example" }), rss),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(calls).toEqual([]);
});

test("adds /api once", async () => {
  serving({ caps: { file: "caps.xml" } });
  for (const [base, path] of [
    [url, "/api"],
    [`${url}/`, "/api"],
    [`${url}/api`, "/api"],
    [`${url}/prefix/`, "/prefix/api"],
  ]) {
    await newznab.caps(conn({ url: base }));
    expect(calls.at(-1)!.pathname).toBe(path!);
  }
});

describe("errors", () => {
  test.each([
    ["credentials", { file: "error_100.xml" }, { code: "auth" }],
    ["unsupported function", { file: "error_203.xml" }, { code: "invalid" }],
    [
      "500 with HTTP 200",
      { file: "error_500.xml" },
      { code: "rate_limited", limit: "search" },
    ],
    [
      "500 with 429 and Retry-After",
      { file: "error_500.xml", status: 429, headers: { "Retry-After": "120" } },
      { code: "rate_limited", limit: "search", retryAfterMs: 120_000 },
    ],
    [
      "501 with 429",
      { file: "error_501.xml", status: 429, headers: { "Retry-After": "30" } },
      { code: "rate_limited", limit: "grab", retryAfterMs: 30_000 },
    ],
    ["bare 429", { status: 429 }, { code: "rate_limited", limit: undefined }],
    ["401", { status: 401 }, { code: "auth" }],
    ["503", { status: 503 }, { code: "unavailable" }],
    ["not newznab", { file: "release.nzb" }, { code: "unavailable" }],
    [
      "a web page",
      { body: "<!DOCTYPE html><html><br></html>" },
      { code: "unavailable" },
    ],
  ])("%s", async (_, answer, want) => {
    serving({ movie: answer });
    await expect(newznab.search(conn(), rss)).rejects.toMatchObject(want);
  });

  test("pause for a day at most", async () => {
    serving({
      movie: { status: 429, headers: { "Retry-After": "9000000000000000" } },
    });
    await expect(newznab.search(conn(), rss)).rejects.toMatchObject({
      retryAfterMs: 86_400_000,
    });
  });

  test("are read past the blank lines a broken indexer puts first", async () => {
    serving({
      movie: {
        body: '\n\n<?xml version="1.0"?><error code="500" description="Request limit reached"/>',
      },
    });
    await expect(newznab.search(conn(), rss)).rejects.toMatchObject({
      code: "rate_limited",
      limit: "search",
    });
  });

  test("never quote a release link, whose credential is not the configured key", async () => {
    const socket = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { data: (s) => void (s.write("nonsense\r\n\r\n"), s.end()) },
    });
    const error = await newznab
      .fetch(conn(), `http://127.0.0.1:${socket.port}/get?r=LINKSECRET`)
      .catch((e) => e);
    socket.stop(true);
    expect(error).toMatchObject({ code: "unavailable" });
    expect(error.message).not.toContain("LINKSECRET");
  });

  test("never carry the key", async () => {
    serving({
      movie: { body: `<error code="900" description="no ${key} here"/>` },
    });
    const messages = await Promise.all(
      [conn(), conn({ url: deadUrl() })].map((c) =>
        newznab.search(c, rss).then(
          () => "",
          (e) => String(e.message),
        ),
      ),
    );
    expect(messages[0]).toContain("***");
    expect(messages[1]).toContain("cannot reach");
    for (const message of messages) expect(message).not.toContain(key);
  });
});

test("proves the key with a search, not only the caps", async () => {
  serving({ caps: { file: "caps.xml" }, movie: { file: "error_100.xml" } });
  await expect(newznab.test(conn())).rejects.toMatchObject({ code: "auth" });
  serving({ caps: { file: "caps.xml" }, movie: { file: "empty.xml" } });
  expect((await newznab.test(conn())).message).toContain("NZBgeek-like");
  expect([last().get("limit"), last().get("cat")]).toEqual(["1", "2000"]);
});

describe("fetch", () => {
  const get = () => newznab.fetch(conn(), `${url}/nzb/release?r=SECRET`);

  test("returns the NZB", async () => {
    serving({ get: { file: "release.nzb" } });
    expect(new TextDecoder().decode(await get())).toBe(
      await fixture("release.nzb").text(),
    );
  });

  test.each([
    ["404 is gone", { status: 404 }, { code: "not_found" }],
    ["410 is gone", { status: 410 }, { code: "not_found" }],
    [
      "429 is the grab budget",
      { status: 429, headers: { "Retry-After": "60" } },
      { code: "rate_limited", limit: "grab", retryAfterMs: 60_000 },
    ],
    [
      "501 body at 200",
      { file: "error_501.xml" },
      { code: "rate_limited", limit: "grab" },
    ],
    ["credentials", { file: "error_100.xml" }, { code: "auth" }],
    ["500", { status: 500 }, { code: "unavailable" }],
    ["not an NZB", { file: "caps.xml" }, { code: "unavailable" }],
  ])("%s", async (_, answer, want) => {
    serving({ get: answer });
    await expect(get()).rejects.toMatchObject(want);
  });

  test("takes only an http URL", async () => {
    await expect(
      newznab.fetch(conn(), "file:///etc/passwd"),
    ).rejects.toMatchObject({ code: "invalid" });
  });
});

test("an abort by the caller is not a plugin error", async () => {
  serving({ movie: { file: "movie.xml" } });
  await expect(
    newznab.search(conn(), rss, AbortSignal.abort()),
  ).rejects.toMatchObject({ name: "AbortError" });
});

test("reads an answer built to be slow in no time", async () => {
  const attrs = '<attr name="a" value="b"/>'.repeat(100_000);
  serving({
    movie: { body: `<rss><channel><item>${attrs}</item></channel></rss>` },
  });
  const began = performance.now();
  await newznab.search(conn(), rss);
  rootName("<!a>".repeat(200_000));
  expect(performance.now() - began).toBeLessThan(3000);
});

test("finds the root element past a prolog, without reading further", () => {
  expect(
    rootName(
      '\uFEFF<?xml version="1.0"?>\n<!-- a > b -->\n<!DOCTYPE nzb PUBLIC "a" "b">\n<nzb xmlns="x"><broken',
    ),
  ).toBe("nzb");
  expect(rootName('<!DOCTYPE l [<!ENTITY a "x>">]><newznab:error/>')).toBe(
    "error",
  );
  for (const text of [
    "",
    "not xml",
    '{"a":1}',
    "x <rss/>",
    "<?xml",
    `<!--${" ".repeat(100_000)}`,
  ])
    expect(rootName(text)).toBe("");
});

test("the defaults fill what is left out", () => {
  expect(withDefaults(newznab.manifest, {})).toEqual({
    movie_categories: "2000",
    tv_categories: "5000",
    search_gap_seconds: 2,
  });
});
