import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../src/db/store.ts";
import { createHistory } from "../src/history/history.ts";
import { createIndexers, type How } from "../src/indexers/indexers.ts";
import type {
  Caps,
  Indexer,
  Limits,
  Release,
  SearchQuery,
} from "../src/plugins/indexer.ts";
import { createInstances } from "../src/plugins/instances.ts";
import {
  createRegistry,
  type Limit,
  type Plugin,
  PluginError,
  textOf,
} from "../src/plugins/plugin.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kestrel-"));
  dirs.push(dir);
  return dir;
}

export const testStore = () => openStore(tempDir());

/** Serves `fetch` on a port of its own for the test file. */
export function serve(
  fetch: (request: Request, url: URL) => Response | Promise<Response>,
) {
  const server = Bun.serve({
    port: 0,
    fetch: (request) => fetch(request, new URL(request.url)),
  });
  afterAll(() => server.stop(true));
  return server.url.href.replace(/\/$/, "");
}

/** An address nothing listens on. */
export function deadUrl(): string {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const url = server.url.href.replace(/\/$/, "");
  void server.stop(true);
  return url;
}

export const release = (
  title: string,
  extra: Partial<Release> = {},
): Release => ({
  guid: `guid-${title}`,
  title,
  downloadUrl: `http://indexer.example/get/${encodeURIComponent(title)}`,
  infoUrl: "",
  publishDate: 1_700_000_000_000,
  size: 1 << 30,
  categories: [2040],
  imdbId: "",
  tmdbId: 0,
  tvdbId: 0,
  season: "",
  episode: "",
  languages: [],
  grabs: 0,
  scene: false,
  nuked: false,
  password: 0,
  files: 0,
  group: "",
  ...extra,
});

const allParams = (params: string[]) => ({ available: true, params });

/** An indexer in memory that takes the API key "k". */
export function fakeIndexer(id = "fake") {
  const fake = {
    releases: [] as Release[],
    spent: new Map<Limit | "", number>(),
    limits: null as Limits | null,
    asked: [] as SearchQuery[],
    capsCalls: 0,
    ignoreSeason: false,
    /** Runs before each search answers. */
    before: async (): Promise<void> => {},
  };
  const check = (key: string, limit: "search" | "grab") => {
    if (key !== "k") throw new PluginError("auth", "bad key");
    for (const spent of [limit, ""] as const) {
      const retryAfterMs = fake.spent.get(spent);
      if (retryAfterMs !== undefined)
        throw new PluginError("rate_limited", "limit reached", {
          retryAfterMs,
          limit: spent || undefined,
        });
    }
  };
  const plugin: Indexer = {
    manifest: {
      id,
      name: id,
      contract: "indexer.v1",
      version: "1",
      fields: [
        { key: "api_key", label: "API key", type: "secret", required: true },
        { key: "search_gap_seconds", label: "Gap", type: "int" },
        { key: "api_requests_per_day", label: "API requests", type: "int" },
        { key: "grabs_per_day", label: "Grabs", type: "int" },
      ],
    },
    test: async () => ({ message: "ok" }),
    async caps(): Promise<Caps> {
      fake.capsCalls++;
      return {
        pageSize: 100,
        maxPageSize: 100,
        text: allParams(["q"]),
        movie: allParams(["q", "imdbid", "tmdbid"]),
        tv: allParams(["q", "tvdbid", "season", "ep"]),
        categories: [],
      };
    },
    async search(conn, query) {
      fake.asked.push(query);
      await fake.before();
      check(textOf(conn, "api_key"), "search");
      const hits = fake.releases.filter((r) => {
        if (
          query.media === "tv"
            ? r.categories[0]! < 5000
            : r.categories[0]! >= 5000
        )
          return false;
        if (query.mode === "rss") return true;
        if (query.mode === "text")
          return query
            .text!.toLowerCase()
            .split(" ")
            .every((word) => r.title.toLowerCase().includes(word));
        const season = fake.ignoreSeason ? undefined : query.season;
        return (
          (!query.imdbId || r.imdbId === query.imdbId) &&
          (!query.tvdbId || r.tvdbId === query.tvdbId) &&
          (!season || r.season === season)
        );
      });
      const offset = query.offset ?? 0;
      return {
        releases: hits.slice(offset, offset + (query.limit ?? 100)),
        offset,
        total: hits.length,
        limits: fake.limits,
      };
    },
    async fetch(conn, url) {
      check(textOf(conn, "api_key"), "grab");
      if (!fake.releases.some((r) => r.downloadUrl === url))
        throw new PluginError("not_found", "gone");
      return new TextEncoder().encode("<nzb/>");
    },
  };
  return Object.assign(fake, { plugin });
}

export type FakeIndexer = ReturnType<typeof fakeIndexer>;

/** Indexers behind a host, on a clock the test moves; a wait moves it on. */
export function indexerRig(fakes: FakeIndexer[] = [fakeIndexer()]) {
  const store = testStore();
  const clock = {
    now: Date.UTC(2026, 2, 1, 10),
    advance: (ms: number) => (clock.now += ms),
  };
  const now = () => clock.now;
  const instances = createInstances(
    store,
    createRegistry<Plugin>(fakes.map((f) => f.plugin)),
    now,
  );
  const history = createHistory(store, now);
  const naps: number[] = [];
  const rig = {
    store,
    clock,
    instances,
    history,
    naps,
    fake: fakes[0]!,
    sleep: async (ms: number) => {
      naps.push(ms);
      clock.advance(ms);
    },
    indexers: undefined as unknown as ReturnType<typeof createIndexers>,
    /** A host that has forgotten what it learned, as after a restart. */
    restart() {
      rig.indexers = createIndexers({
        instances,
        store,
        history,
        now,
        sleep: (ms) => rig.sleep(ms),
      });
    },
    add: (
      config: Record<string, unknown> = {},
      extra: { pluginId?: string; name?: string; priority?: number } = {},
    ) =>
      instances.create({
        pluginId: fakes[0]!.plugin.manifest.id,
        name: "Geek",
        priority: 1,
        ...extra,
        config: { api_key: "k", ...config },
      }).id,
    search: (how: How = {}) =>
      rig.indexers.search({ media: "movie", imdbId: "tt1109624" }, how),
    events: () => history.list({ limit: 1000 }).reverse(),
  };
  rig.restart();
  return rig;
}
