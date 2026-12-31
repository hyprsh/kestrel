// What KESTREL_LOG_LEVEL=debug says about searches and downloads, and that no key is in it.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { createHistory } from "../src/history/history.ts";
import { createIndexers } from "../src/indexers/indexers.ts";
import { setLogLevel } from "../src/log.ts";
import { newznab } from "../src/plugins/adapters/newznab.ts";
import { createInstances } from "../src/plugins/instances.ts";
import { createRegistry, type Plugin } from "../src/plugins/plugin.ts";
import { bluray, movieRelease, startAcquire, uhd, web } from "./acquire/rig.ts";
import { serve, testStore } from "./fakes.ts";

let lines: string[] = [];
let spies: { mockRestore(): void }[] = [];
beforeEach(() => {
  lines = [];
  spies = (["debug", "log", "warn", "error"] as const).map((method) =>
    spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    }),
  );
  setLogLevel("debug");
});
afterEach(() => {
  setLogLevel("info");
  for (const spy of spies) spy.mockRestore();
});
const said = (prefix: string) =>
  lines
    .filter((l) => l.startsWith(prefix))
    .map((l) => l.replace(/\d+ ms/, "N ms"));

test("a search says what it asked, why it rejected and what it picked, and a poll what it moved", async () => {
  const { fake, acquire, add, client, loop } = await startAcquire();
  const movie = await add("movie", 116149);
  fake.releases = [bluray, web, uhd].map((name) => movieRelease(name));
  await acquire.search(movie.id, [movie.versions.hd.id]);
  expect(said("indexers:")).toEqual([
    expect.stringMatching(
      /^indexers: Indexer 0 asked for Movies imdb=tt1109624 tmdb=116149: 3 Releases in N ms$/,
    ),
  ]);
  expect(said("search:")).toEqual([
    expect.stringMatching(
      /^search: Paddington \(2014\) in HD: 3 Releases, 1 rejected \(other_resolution 1\); picked Paddington\.2014\.1080p\.BluRay\.x264-GRP \(Score -?\d+\)$/,
    ),
  ]);

  client.items = [
    {
      clientId: "job-1",
      name: "",
      category: "movies",
      phase: "downloading",
      failure: null,
      bytesTotal: 100,
      bytesLeft: 50,
      etaMs: 0,
      bytesPerSecond: 0,
      outputPath: "",
      canRemove: true,
      message: "",
    },
  ];
  await loop("downloads");
  await loop("downloads");
  client.items = [{ ...client.items[0]!, phase: "failed", failure: "other" }];
  await loop("downloads");
  expect(said("downloads:")).toEqual([
    `downloads: Grab 1 went from sent to downloading: ${bluray}`,
    `downloads: Grab 1 went from downloading to failed (download_failed): ${bluray}`,
  ]);
});

test("a search that rejects nothing and picks nothing says why", async () => {
  const { fake, acquire, add, store } = await startAcquire();
  const movie = await add("movie", 116149);
  store.db.run(
    `INSERT INTO files (version_id, path, size, release_name, score, imported_at) VALUES (${movie.versions.hd.id}, '/p.mkv', 1, 'p', 1000000, 1)`,
  );
  fake.releases = [movieRelease(bluray)];
  await acquire.search(movie.id, [movie.versions.hd.id], { upgrade: true });
  expect(said("search:")).toEqual([
    "search: Paddington (2014) in HD: 1 Releases, 0 rejected; picked none: the 1 that fit are no better than the files held, or hold nothing Kestrel would grab by itself",
  ]);
});

test("no line holds an indexer's key, whatever the indexer answers", async () => {
  const key = "s3cret~/key+0123456789";
  const link = `http://indexer.example/get?id=1&apikey=${encodeURIComponent(key)}`;
  let answer = "";
  const url = serve(
    (_, at) =>
      new Response(at.searchParams.get("t") === "caps" ? "<caps/>" : answer),
  );
  const store = testStore();
  const history = createHistory(store);
  const instances = createInstances(store, createRegistry<Plugin>([newznab]));
  instances.create({
    pluginId: "newznab",
    name: "Geek",
    priority: 1,
    config: { url, api_key: `${key} `, search_gap_seconds: 0 },
  });
  const indexers = createIndexers({ instances, store, history });
  const search = () =>
    indexers.search({ media: "tv", tvdbId: 12, titles: ["Show"], season: "1" });

  answer = `<rss><channel><item><title>Show.S01.1080p.WEB.H264-GRP</title><guid>${link.replaceAll("&", "&amp;")}</guid>
    <enclosure url="${link.replaceAll("&", "&amp;")}" length="1"/></item></channel></rss>`;
  expect((await search()).releases[0]!.downloadUrl).toBe(link);
  answer = `<error code="900" description="bad key ${key} in&#10;${new URLSearchParams({ apikey: key }).toString()} and ${link.replaceAll("&", "&amp;")}"/>`;
  await search();
  await search();
  await search(); // left alone after the second failure
  store.close();

  expect(said("indexers: Geek")).toHaveLength(4);
  expect(said("indexers: Geek")[0]).toMatch(/^indexers: Geek asked for Series/);
  expect(said("indexers: Geek")[1]).toContain("failed in N ms");
  expect(said("indexers: Geek")[3]).toContain("not asked for");
  const all = lines.join("\n");
  for (const secret of [key, encodeURIComponent(key), "s3cret", "0123456789"])
    expect(all).not.toContain(secret);
});
