import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { route } from "../../src/api/contract/route.ts";
import * as s from "../../src/api/contract/schema.ts";
import { cursorOf, readCursor } from "../../src/api/cursor.ts";
import { type Guard, handle } from "../../src/api/router.ts";
import { createApp } from "../../src/app.ts";
import { openStore } from "../../src/db/store.ts";

const echo = route({
  method: "POST",
  path: "/echo/:id",
  operationId: "echo",
  summary: "test only",
  params: s.object({ id: s.int() }),
  query: s.object({
    tag: s.optional(s.array(s.string())),
    dry: s.optional(s.boolean()),
  }),
  body: s.object({
    name: s.string(),
    note: s.optional(s.nullable(s.string())),
  }),
  response: s.object({
    id: s.int(),
    tags: s.array(s.string()),
    dry: s.boolean(),
    name: s.string(),
  }),
});

const late = route({
  method: "POST",
  path: "/late",
  operationId: "late",
  summary: "test only",
  body: s.optional(
    s.object({ ms: s.optional(s.int()), until: s.optional(s.instant()) }),
  ),
});

const pageOf = { params: s.object({ size: s.int() }), response: s.string() };
const page = route({
  method: "GET",
  path: "/page/:size",
  operationId: "page",
  summary: "test only",
  ...pageOf,
});
const writePage = route({ ...page, method: "POST", operationId: "writePage" });
const ownPage = route({
  ...page,
  path: "/own/:size",
  operationId: "ownPage",
});

let account = false;
const guard: Guard = {
  accountExists: () => account,
  authenticate: (request, _client, headers) => {
    headers.set("X-Renewed", "yes");
    if (request.headers.get("X-Api-Key") === "key")
      return { method: "api_key", name: "" };
    return request.headers.get("Cookie") === "in"
      ? { method: "session", name: "admin" }
      : null;
  },
};

const dir = mkdtempSync(join(tmpdir(), "kestrel-"));
const store = openStore(dir);
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  app = createApp({
    config: { port: 0, baseUrl: "/k" },
    store,
    guard,
    stream: { snapshotMs: 20, heartbeatMs: 50 },
    handlers: () => [
      // Quotes and all, the JSON is as long as was asked.
      handle(page, ({ params }) => "é".repeat(params.size / 2 - 1)),
      handle(writePage, ({ params }) => "x".repeat(params.size - 2)),
      handle(ownPage, ({ params }) => Response.json("x".repeat(params.size))),
      handle(late, async (context) => {
        await Bun.sleep(Number(context.body?.ms ?? 0));
        context.status = 202;
        context.headers.set("X-Late", "yes");
      }),
      handle(
        echo,
        ({ params, query, body }) => ({
          id: params.id,
          tags: query.tag ?? [],
          dry: query.dry ?? false,
          name: body.name,
        }),
        ["title"],
      ),
    ],
  });
});
afterAll(async () => {
  await app.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

async function call(
  path: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
) {
  const headers = {
    Cookie: "in",
    "Content-Type": "application/json",
    ...init.headers,
  };
  const response = await fetch(new URL(`/k/api/v2${path}`, app.server.url), {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
const post = (
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) => call(path, { method: "POST", body, headers });

describe("gzip", () => {
  const get = (path: string, encoding: string, init: RequestInit = {}) =>
    fetch(new URL(`/k/api/v2${path}`, app.server.url), {
      decompress: false,
      ...init,
      headers: {
        "X-Api-Key": "key",
        "Content-Type": "application/json",
        "Accept-Encoding": encoding,
      },
    });

  test("a large JSON answer to a GET is gzipped for a client that takes it", async () => {
    const response = await get("/page/5000", "br, gzip;q=0.5");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Encoding")).toBe("gzip");
    expect(response.headers.get("Vary")).toBe("Accept-Encoding");
    expect(response.headers.get("Content-Type")).toBe(
      "application/json;charset=utf-8",
    );
    expect(response.headers.get("X-Renewed")).toBe("yes");
    const bytes = await response.bytes();
    expect(response.headers.get("Content-Length")).toBe(`${bytes.length}`);
    expect(bytes.length).toBeLessThan(200);
    expect(JSON.parse(new TextDecoder().decode(Bun.gunzipSync(bytes)))).toBe(
      "é".repeat(2499),
    );

    const head = await get("/page/5000", "gzip", { method: "HEAD" });
    expect(head.headers.get("Content-Length")).toBe(`${bytes.length}`);
  });

  test("a client that does not take it gets plain JSON", async () => {
    for (const encoding of ["", "identity", "br", "gzip;q=0", "gzip; q=0.0"]) {
      const response = await get("/page/5000", encoding);
      expect(response.headers.get("Content-Encoding")).toBeNull();
      expect(response.headers.get("Vary")).toBe("Accept-Encoding");
      expect(response.headers.get("Content-Length")).toBe("5000");
      expect(await response.json()).toBe("é".repeat(2499));
    }
  });

  test("from 1 KB up", async () => {
    const encoding = async (size: number) =>
      (await get(`/page/${size}`, "gzip")).headers.get("Content-Encoding");
    expect(await encoding(1022)).toBeNull();
    expect(await encoding(1024)).toBe("gzip");
  });

  test("never the answer to a write, a handler's own Response or the stream", async () => {
    const abort = new AbortController();
    for (const [path, init] of [
      ["/page/5000", { method: "POST" }],
      ["/own/5000", {}],
      ["/stream", { signal: abort.signal }],
    ] as const) {
      const response = await get(path, "gzip", init);
      expect([path, response.status]).toEqual([path, 200]);
      expect(response.headers.get("Content-Encoding")).toBeNull();
    }
    abort.abort();
  });
});

describe("the guard", () => {
  test("before an account exists only the public routes answer", async () => {
    expect(
      (await call("/system", { headers: { Cookie: "" } })).body,
    ).toMatchObject({ api_major: 2, base_url: "/k" });
    expect(await call("/jobs", { headers: { Cookie: "" } })).toMatchObject({
      status: 401,
      body: { code: "setup_required" },
    });
  });

  test("once it exists everything needs a login", async () => {
    account = true;
    expect(await call("/system", { headers: { Cookie: "" } })).toMatchObject({
      status: 401,
      body: { code: "unauthenticated" },
    });
    expect((await call("/system")).status).toBe(200);
    expect((await call("/stream", { headers: { Cookie: "" } })).status).toBe(
      401,
    );
  });

  test("a write needs JSON and this origin, unless it carries the API key", async () => {
    const body = { name: "a" };
    const host = app.server.url.host;
    expect(
      (await post("/echo/1", body, { Origin: `https://${host}` })).status,
    ).toBe(200);
    expect(
      await post("/echo/1", body, { Origin: "http://elsewhere" }),
    ).toMatchObject({ status: 403, body: { code: "forbidden_origin" } });
    expect(
      (await post("/echo/1", body, { "Content-Type": "text/plain" })).status,
    ).toBe(403);
    expect(
      (
        await post("/echo/1", body, {
          Cookie: "",
          Origin: "http://elsewhere",
          "X-Api-Key": "key",
        })
      ).status,
    ).toBe(200);
  });
});

describe("the contract", () => {
  test("path, query and body arrive typed, and extra fields are dropped", async () => {
    expect(
      (await post("/echo/7?tag=a&tag=b&dry=true", { name: "n", more: 1 })).body,
    ).toEqual({ id: 7, tags: ["a", "b"], dry: true, name: "n" });
  });

  test("what is wrong is named by field", async () => {
    const { status, body } = await post("/echo/7?dry=yes", { note: 4 });
    expect(status).toBe(422);
    expect(body.code).toBe("validation");
    expect(
      body.errors.map((e: { field: string; code: string }) => [
        e.field,
        e.code,
      ]),
    ).toEqual([
      ["dry", "invalid"],
      ["name", "required"],
      ["note", "invalid"],
    ]);
  });

  test("a path that names nothing is not found, and a body that is not JSON is refused", async () => {
    expect((await post("/echo/seven", { name: "n" })).status).toBe(404);
    expect((await call("/nothing")).body).toMatchObject({
      status: 404,
      code: "not_found",
    });
    const broken = await fetch(new URL("/k/api/v2/echo/1", app.server.url), {
      method: "POST",
      headers: { Cookie: "in", "Content-Type": "application/json" },
      body: "{",
    });
    expect(broken.status).toBe(400);
  });

  test("an empty optional body is fine, a time must be one, and the guard and handler headers reach the answer", async () => {
    const send = (body?: string) =>
      fetch(new URL("/k/api/v2/late", app.server.url), {
        method: "POST",
        headers: { Cookie: "in", "Content-Type": "application/json" },
        body,
      });
    const empty = await send();
    expect([
      empty.status,
      empty.headers.get("X-Renewed"),
      empty.headers.get("X-Late"),
    ]).toEqual([202, "yes", "yes"]);
    const bad = await send('{"until":"soon"}');
    expect([bad.status, bad.headers.get("X-Renewed")]).toEqual([422, "yes"]);
    expect((await send('{"until":"2026-01-02T03:04:05Z"}')).status).toBe(202);
  });

  test("a body field named like a path parameter is invalid, not missing", async () => {
    expect((await post("/echo/1", { id: "x" })).status).toBe(422);
  });

  test("openapi.json describes every route", async () => {
    const { body } = await call("/openapi.json");
    expect(body.servers).toEqual([{ url: "/k/api/v2" }]);
    expect(Object.keys(body.paths).sort()).toEqual([
      "/about",
      "/about/notices",
      "/account/password",
      "/activity",
      "/adoption",
      "/adoption/commit",
      "/adoption/reopen",
      "/adoption/retry",
      "/adoption/rows",
      "/adoption/rows/bulk",
      "/adoption/rows/{id}",
      "/adoption/scan",
      "/api-key",
      "/attention",
      "/attention/{id}/dismiss",
      "/auth/login",
      "/auth/logout",
      "/auth/logout-everywhere",
      "/auth/me",
      "/blocklist",
      "/blocklist/{id}",
      "/cleanup/preview",
      "/cleanup/run",
      "/downloads",
      "/echo/{id}",
      "/events",
      "/events/histogram",
      "/events/summary",
      "/folder-changes",
      "/grabs",
      "/grabs/summary",
      "/grabs/{id}",
      "/grabs/{id}/cancel",
      "/grabs/{id}/discard",
      "/grabs/{id}/retry-import",
      "/grabs/{id}/steps",
      "/jobs",
      "/jobs/{name}/run",
      "/late",
      "/lookup",
      "/lookup/series/{tmdb_id}/overview",
      "/lookup/series/{tmdb_id}/tvdb",
      "/lookup/{kind}/{tmdb_id}",
      "/music/albums",
      "/music/albums/{id}",
      "/music/albums/{id}/cover",
      "/music/albums/{id}/releases",
      "/music/albums/{id}/releases/{release_id}/grab",
      "/music/albums/{id}/search",
      "/music/albums/{id}/youtube",
      "/music/albums/{id}/youtube/{list_id}",
      "/music/search",
      "/original-offers",
      "/own/{size}",
      "/page/{size}",
      "/plugin-instances",
      "/plugin-instances/test",
      "/plugin-instances/{id}",
      "/plugin-instances/{id}/test",
      "/plugins",
      "/plugins/{plugin_id}/options/{field}",
      "/profiles",
      "/profiles/details",
      "/profiles/suggestions",
      "/profiles/{key}",
      "/queue",
      "/recent",
      "/reports",
      "/reports/{id}",
      "/requests",
      "/requests/{id}",
      "/requests/{id}/end",
      "/search/status",
      "/settings/display",
      "/settings/language-region",
      "/settings/metadata",
      "/settings/pause-grabs",
      "/settings/reverse-proxy",
      "/settings/root-folders",
      "/settings/silo",
      "/settings/trash",
      "/settings/updates",
      "/settings/version-defaults",
      "/settings/youtube",
      "/setup",
      "/setup/account",
      "/setup/complete",
      "/space",
      "/space/delete",
      "/space/trash/delete",
      "/space/trash/{id}/undo",
      "/stalled-imports/discard",
      "/stalled-imports/retry",
      "/stats",
      "/stream",
      "/system",
      "/system/status",
      "/titles",
      "/titles/bulk",
      "/titles/{id}",
      "/titles/{id}/episodes",
      "/titles/{id}/episodes/monitor",
      "/titles/{id}/keep",
      "/titles/{id}/poster",
      "/titles/{id}/refresh",
      "/titles/{id}/seasons/{season}",
      "/titles/{id}/versions/{resolution}",
      "/titles/{id}/versions/{resolution}/files",
      "/titles/{id}/versions/{resolution}/original-offer/accept",
      "/titles/{id}/versions/{resolution}/original-offer/dismiss",
      "/titles/{id}/versions/{resolution}/releases",
      "/titles/{id}/versions/{resolution}/releases/{release_id}/block",
      "/titles/{id}/versions/{resolution}/releases/{release_id}/grab",
      "/titles/{id}/versions/{resolution}/search",
      "/trash/update",
      "/upcoming",
      "/wanted/search",
      "/youtube/channels",
      "/youtube/channels/{id}",
      "/youtube/channels/{id}/poster",
      "/youtube/channels/{id}/rating",
      "/youtube/channels/{id}/title",
      "/youtube/downloads",
      "/youtube/downloads/{id}",
      "/youtube/folders",
      "/youtube/follows",
      "/youtube/follows/{id}",
      "/youtube/lookup",
      "/youtube/match",
      "/youtube/search",
      "/youtube/videos/{id}",
      "/youtube/videos/{id}/thumbnail",
    ]);
    expect(body.paths["/echo/{id}"].post.parameters).toContainEqual({
      name: "id",
      in: "path",
      required: true,
      schema: { type: "integer" },
    });
  });

  test("a cursor reads back, and a made-up one is refused", () => {
    expect(readCursor(cursorOf(42))).toBe(42);
    expect(readCursor(undefined)).toBe(0);
    expect(() => readCursor("bm8")).toThrow("cursor");
  });
});

test("the Log records who did what, filters it and prunes routine entries", async () => {
  app.history.record({
    kind: "grab_failed",
    message: "failed",
    reason: "the client said so",
    trigger: { kind: "sweep", actor: null, via: null },
  });
  app.history.record({
    kind: "search",
    message: "searched",
    reason: "due",
    trigger: { kind: "rss", actor: null, via: null },
  });
  expect(() =>
    app.history.record({ kind: "grab", message: "no trigger", reason: "x" }),
  ).toThrow("no trigger");

  expect(
    (await call("/events")).body.items.map((e: { kind: string }) => e.kind),
  ).toEqual(["grab_failed"]);
  expect(
    (await call("/events?routine=true&exclude_trigger=sweep")).body.items.map(
      (e: { kind: string }) => e.kind,
    ),
  ).toEqual(["search"]);
  expect(
    (await call("/events?kind=search&kind=grab_failed&routine=true&limit=1"))
      .body.items,
  ).toHaveLength(1);
  expect((await call("/events?resolution=hd&routine=true")).body.items).toEqual(
    [],
  );
  expect((await call("/events?limit=0")).status).toBe(422);
  expect((await call("/events/summary")).body.counts).toContainEqual({
    kind: "search",
    count: 1,
    routine: true,
  });
  const { buckets } = (await call("/events/histogram?bucket=1d&days=1")).body;
  expect(buckets.at(-1)).toMatchObject({ errors: 1, events: 1 });

  store.db.run(
    "UPDATE events SET at = 0 WHERE kind IN ('search', 'grab_failed')",
  );
  expect(app.history.prune()).toBe(1);
});

test("jobs run, keep their last passes, and only a runnable one is run by hand", async () => {
  let passes = 0;
  const gate = Promise.withResolvers<void>();
  app.jobs.add({
    name: "example",
    everyMs: 60_000,
    runnable: true,
    run: async () => {
      passes++;
      await gate.promise;
      app.history.record({ kind: "search", message: "pass", reason: "due" });
      if (passes === 2) throw new Error("boom");
    },
  });
  const logged = spyOn(console, "error").mockImplementation(() => {});
  const first = app.jobs.pass("example");
  expect((await call("/activity")).body.running).toEqual(["example"]);
  gate.resolve();
  await first;
  await app.jobs.pass("example");
  expect(logged).toHaveBeenCalled();
  logged.mockRestore();

  const { items } = (await call("/jobs")).body;
  const job = items.find((j: { name: string }) => j.name === "example");
  expect(job).toMatchObject({
    status: "idle",
    runnable: true,
    last_run: { error: "boom" },
  });
  expect(job.recent_runs).toHaveLength(2);
  expect(app.history.list({ routine: true, limit: 1 })[0]!.trigger).toEqual({
    kind: "job",
    actor: null,
    via: "example",
  });

  expect((await post("/jobs/example/run", undefined)).status).toBe(202);
  expect((await post("/jobs/prune/run", undefined)).body.code).toBe(
    "not_runnable",
  );
  expect((await post("/jobs/nope/run", undefined)).status).toBe(404);
});

test("a loop added after the start runs, and one whose busy check fails keeps running", async () => {
  const logged = spyOn(console, "error").mockImplementation(() => {});
  app.jobs.start();
  let passes = 0;
  const twice = Promise.withResolvers<void>();
  app.jobs.add({
    name: "flaky",
    everyMs: 5,
    busy: () => {
      throw new Error("database is locked");
    },
    run: () => {
      if (++passes === 2) twice.resolve();
    },
  });
  await twice.promise;
  await app.jobs.stop();
  logged.mockRestore();
});

test("the stream sends snapshots, hints and heartbeats", async () => {
  const abort = new AbortController();
  const response = await fetch(new URL("/k/api/v2/stream", app.server.url), {
    headers: { Cookie: "in" },
    signal: abort.signal,
  });
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  const reader = response.body!.getReader();
  let text = "";
  const until = async (part: string) => {
    while (!text.includes(part))
      text += new TextDecoder().decode((await reader.read()).value);
  };
  await until("event: activity");
  await post("/echo/1", { name: "n" });
  await until('event: changed\ndata: {"resource":"title","id":null}');
  app.history.record({
    kind: "grab",
    message: "m",
    reason: "r",
    trigger: { kind: "rss", actor: null, via: null },
  });
  await until('{"resource":"queue","id":null}');
  await until(": heartbeat");
  abort.abort();
});
