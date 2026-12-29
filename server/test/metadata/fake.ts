// Fake TMDB and TheTVDB, answering the endpoints Kestrel calls from the files under fixtures/. The fixtures follow the
// providers' response shapes and are written by hand, because no project key exists to record them with.
import { join } from "node:path";

export const tmdbKey = "fixture-key";
export const tvdbKey = "fixture-tvdb-key";

const servers: Bun.Server<undefined>[] = [];
/** Each test file runs this `afterEach`: a hook registered here would bind to the first file that imports it only. */
export async function stopFakes(): Promise<void> {
  for (const server of servers.splice(0)) await server.stop(true);
}

export function listen(
  fetch: (request: Request) => Response | Promise<Response>,
): string {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

const fixture = (name: string) =>
  Bun.file(join(import.meta.dir, "fixtures", name));

async function file(
  name: string,
  status = 200,
  missing?: [string, number],
): Promise<Response> {
  if (!(await fixture(name).exists())) {
    if (!missing) return new Response(`no fixture ${name}`, { status: 500 });
    return file(...missing);
  }
  return new Response(await fixture(name).text(), {
    status,
    headers: { "Content-Type": "application/json;charset=utf-8" },
  });
}

/** What a query contains, and the search fixture that answers it. */
const searches = {
  paddington: "search_multi.json",
  breaking: "search_tv.json",
  dune: "search_dune.json",
  amelie: "search_amelie.json",
  jurassic: "search_jurassic.json",
  jurrasic: "search_jurassic.json",
  blade: "search_blade_runner.json",
  hamlet: "search_hamlet.json",
};

export function fakeTmdb() {
  const requests: string[] = [];
  const keys: string[] = [];
  const url = listen(async (request) => {
    const { pathname, search, searchParams } = new URL(request.url);
    requests.push(pathname + search);
    if (pathname.startsWith("/t/p/"))
      return new Response(await fixture("poster.jpg").bytes(), {
        headers: { "Content-Type": "image/jpeg" },
      });
    keys.push(searchParams.get("api_key") ?? "");
    if (searchParams.get("api_key") !== tmdbKey)
      return file("unauthorized.json", 401);
    const notFound: [string, number] = ["not_found.json", 404];
    const path = pathname.replace(/^\/3\//, "");
    if (path === "search/multi") {
      // Like TMDB, a year in the query finds nothing unless it is part of the title ("blade runner 2049"), and nor does
      // an accent the fixture's title lacks; a typo in "jurrasic" is forgiven.
      const query = searchParams.get("query")!.toLowerCase();
      const rest = query.replaceAll("blade runner 2049", "");
      const hit = Object.entries(searches).find(
        ([name]) => query.includes(name) && !/\b(19|20)\d\d\b/.test(rest),
      );
      return hit
        ? file(hit[1])
        : Response.json({
            page: 1,
            results: [],
            total_pages: 0,
            total_results: 0,
          });
    }
    if (path.startsWith("find/")) {
      // Only Paddington's IMDb id and Breaking Bad's IMDb and TheTVDB ids are known to the fake.
      const id = path.slice("find/".length);
      return Response.json({
        movie_results: id === "tt1109624" ? [{ id: 116149 }] : [],
        tv_results: id === "tt0903747" || id === "81189" ? [{ id: 1396 }] : [],
      });
    }
    if (path === "movie/changes") return file("changes_movie.json");
    if (path === "tv/changes") return file("changes_tv.json");
    const external = /^tv\/(\d+)\/external_ids$/.exec(path);
    if (external) {
      const name = `tv_${external[1]}.json`;
      if (!(await fixture(name).exists())) return file(...notFound);
      const series = (await fixture(name).json()) as {
        id: number;
        external_ids: object;
      };
      return Response.json({ id: series.id, ...series.external_ids });
    }
    const details = /^(movie|tv)\/(\d+)$/.exec(path);
    if (details) return file(`${details[1]}_${details[2]}.json`, 200, notFound);
    return file(...notFound);
  });
  return { apiBase: `${url}/3`, imageBase: `${url}/t/p`, requests, keys };
}

export function fakeTvdb() {
  const requests: string[] = [];
  const state = {
    logins: 0,
    apiKeys: [] as string[],
    epoch: 1,
    translationsDown: false,
  };
  const url = listen(async (request) => {
    const { pathname, search, searchParams } = new URL(request.url);
    requests.push(`${request.method} ${pathname}${search}`);
    const path = pathname.replace(/^\/v4\//, "");
    if (path === "login") {
      const { apikey } = (await request.json()) as { apikey: string };
      state.apiKeys.push(apikey);
      if (apikey !== tvdbKey) return file("tvdb_unauthorized.json", 401);
      state.logins++;
      return Response.json({
        data: { token: `tvdb-token-${state.epoch}` },
        status: "success",
      });
    }
    if (
      request.headers.get("Authorization") !==
      `Bearer tvdb-token-${state.epoch}`
    )
      return file("tvdb_unauthorized.json", 401);
    const notFound: [string, number] = ["tvdb_not_found.json", 404];
    const page = searchParams.get("page") ?? "0";
    if (path === "updates")
      return file(`tvdb_updates_${page}.json`, 200, notFound);
    const slug = /^series\/slug\/(.+)$/.exec(path);
    if (slug)
      return slug[1] === "orphan-show"
        ? Response.json({ data: { id: 300001 }, status: "success" })
        : file(...notFound);
    const series = /^series\/(\d+)(\/extended)?$/.exec(path);
    if (series) return file(`tvdb_series_${series[1]}.json`, 200, notFound);
    const episodes = /^series\/(\d+)\/episodes\/[a-z]+(?:\/([a-z]+))?$/.exec(
      path,
    );
    if (episodes) {
      const [, id, language] = episodes;
      if (language && state.translationsDown)
        return new Response('{"status":"failure"}', { status: 500 });
      return file(
        `tvdb_episodes_${id}_${language ? `${language}_` : ""}${page}.json`,
        200,
        notFound,
      );
    }
    const remote = /^search\/remoteid\/(.+)$/.exec(path);
    if (remote)
      return file(`tvdb_remoteid_${remote[1]}.json`, 200, [
        "tvdb_remoteid_empty.json",
        200,
      ]);
    // The title search answers from tvdb_search_<query>.json; any other query finds nothing.
    if (path === "search") {
      return file(
        `tvdb_search_${searchParams.get("query")!.toLowerCase().replaceAll(" ", "_")}.json`,
        200,
        ["tvdb_search_empty.json", 200],
      );
    }
    return file(...notFound);
  });
  return {
    apiBase: `${url}/v4`,
    requests,
    state,
    /** Every token issued so far is refused from now on. */
    expireTokens: () => void state.epoch++,
  };
}
