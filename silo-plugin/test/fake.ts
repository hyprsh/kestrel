// A Kestrel that answers by the server's contract: every request is checked
// against the route's schemas and every reply is typed by them.
import {
  createClient,
  createRouterTransport,
  type Client,
} from "@connectrpc/connect";
import type { DescService } from "@bufbuild/protobuf";
import { afterAll } from "bun:test";
import { listFolderChanges } from "../../server/src/api/contract/imports.ts";
import {
  getVersionDefaults,
  listProfiles,
} from "../../server/src/api/contract/profiles.ts";
import {
  createReport,
  listReports,
  patchReport,
} from "../../server/src/api/contract/reports.ts";
import {
  createRequest,
  listRequests,
} from "../../server/src/api/contract/requests.ts";
import type { Reply, Route } from "../../server/src/api/contract/route.ts";
import type { Issue } from "../../server/src/api/contract/schema.ts";
import { rootFolders } from "../../server/src/api/contract/settings.ts";
import { getSystem } from "../../server/src/api/contract/system.ts";
import { capabilities } from "../src/capabilities.ts";

export const apiKey = "key";

type Answer = unknown;
interface Call {
  path: string;
  query: URLSearchParams;
  body: unknown;
  id: number;
}
type Handler = (call: Call) => Answer | Response;

export function problem(
  status: number,
  code: string,
  detail: string,
): Response {
  return Response.json(
    { title: "error", status, code, detail },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}

const routes = {
  getSystem,
  listProfiles,
  getVersionDefaults,
  getRootFolders: rootFolders.get,
  createRequest,
  listRequests,
  createReport,
  listReports,
  patchReport,
  listFolderChanges,
} as Record<string, Route<unknown, unknown, unknown, unknown>>;

export type Handlers = Partial<
  Record<
    | keyof typeof defaults
    | "createRequest"
    | "createReport"
    | "patchReport"
    | "listFolderChanges",
    Handler
  >
>;

const defaults = {
  getSystem: (): Reply<typeof getSystem> => ({
    version: "1.0.0",
    commit: "abc",
    api_major: 2,
    base_url: "",
  }),
  listProfiles: (): Reply<typeof listProfiles> => ({
    from_config_file: false,
    items: [],
  }),
  getVersionDefaults: (): Reply<typeof getVersionDefaults> => ({
    movie: { hd: null, uhd: null },
    series: { hd: null, uhd: null },
    from_config_file: false,
  }),
  getRootFolders: (): Reply<typeof rootFolders.get> => ({
    movies: ["/media/movies"],
    series: ["/media/series"],
    music: [],
    from_config_file: false,
  }),
  listRequests: (): Reply<typeof listRequests> => ({
    items: [],
    next_cursor: null,
    total: 0,
  }),
  listReports: (): Reply<typeof listReports> => ({ items: [] }),
};

/** Serves the fake until the test file ends; `calls` holds what arrived. */
export function fakeKestrel(handlers: Handlers = {}) {
  const calls: (Call & { route: string })[] = [];
  const all: Record<string, Handler | undefined> = { ...defaults, ...handlers };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.headers.get("X-Api-Key") !== apiKey)
        return problem(401, "unauthenticated", "log in first");
      const url = new URL(request.url);
      for (const [name, route] of Object.entries(routes)) {
        if (route.method !== request.method) continue;
        const pattern = new RegExp(
          `^/api/v2${route.path.replace(/:\w+/g, "(\\d+)")}$`,
        );
        const match = url.pathname.match(pattern);
        const handler = all[name];
        if (!match || !handler) continue;
        const body = route.body ? await request.json() : undefined;
        const issues: Issue[] = [];
        route.body?.check(body, "", issues);
        if (issues.length)
          return problem(422, "validation", issues[0]!.message);
        const call = {
          path: url.pathname,
          query: url.searchParams,
          body,
          id: Number(match[1]),
        };
        calls.push({ ...call, route: name });
        const answer = handler(call);
        return answer instanceof Response ? answer : Response.json(answer);
      }
      return problem(404, "not_found", "no such route");
    },
  });
  afterAll(() => server.stop(true));
  const url = `http://127.0.0.1:${server.port}`;
  return { url, calls };
}

/** The capability's client, over Connect in memory. */
export function client<T extends DescService>(service: T): Client<T> {
  return createClient(service, createRouterTransport(capabilities));
}
