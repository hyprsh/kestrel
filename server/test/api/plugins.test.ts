import { afterAll, expect, test } from "bun:test";
import { type Guard } from "../../src/api/router.ts";
import { createApp } from "../../src/app.ts";
import { deadUrl, serve, testStore } from "../fakes.ts";

const key = "sab-secret";
const sab = serve((_, url) => {
  const mode = url.searchParams.get("mode");
  if (mode !== "version" && url.searchParams.get("apikey") !== key)
    return Response.json({ status: false, error: "API Key Incorrect" });
  if (mode === "version") return Response.json({ version: "4.3.2" });
  if (mode === "get_config")
    return Response.json({ config: { categories: [{ name: "movies" }] } });
  return Response.json({
    queue: { slots: [], kbpersec: "0", diskspace1: "1" },
  });
});

const store = testStore();
let loggedIn = true;
const guard: Guard = {
  accountExists: () => true,
  authenticate: () => (loggedIn ? { method: "session", name: "admin" } : null),
};
const app = createApp({ config: { port: 0, baseUrl: "" }, store, guard });
afterAll(() => app.stop());

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(new URL(`/api/v2${path}`, app.server.url), {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    text,
    body: text ? JSON.parse(text) : null,
  };
}

test("needs a login", async () => {
  loggedIn = false;
  for (const path of ["/plugins", "/plugin-instances", "/downloads"])
    expect((await call("GET", path)).status).toBe(401);
  loggedIn = true;
});

test("lists the manifests", async () => {
  const { body } = await call("GET", "/plugins");
  expect(body.items.map((p: { id: string }) => p.id)).toEqual([
    "sabnzbd",
    "newznab",
    "jellyfin",
    "plex",
    "silo",
  ]);
  expect(body.items[0].fields[1]).toMatchObject({
    key: "api_key",
    type: "secret",
    required: true,
    default: null,
    options: [],
    live: false,
  });
});

test("connects a download client from the form to the live status", async () => {
  const form = { plugin_id: "sabnzbd", config: { url: sab, api_key: "wrong" } };
  expect(
    (await call("POST", "/plugin-instances/test", form)).body,
  ).toMatchObject({ ok: false, code: "auth", version: null });
  expect(
    (
      await call("POST", "/plugins/sabnzbd/options/movie_category", {
        config: { url: sab, api_key: key },
      })
    ).body,
  ).toEqual({ items: [{ value: "movies", label: "movies" }] });
  expect(
    (
      await call("POST", "/plugins/sabnzbd/options/url", {
        config: { url: sab, api_key: key },
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await call("POST", "/plugins/sabnzbd/options/movie_category", {
        config: { url: deadUrl(), api_key: key },
      })
    ).body,
  ).toMatchObject({ status: 502, code: "upstream_unavailable" });

  const created = await call("POST", "/plugin-instances", {
    plugin_id: "sabnzbd",
    name: "SABnzbd",
    config: { url: sab, api_key: key },
  });
  expect(created.status).toBe(201);
  expect(created.body).toMatchObject({
    secrets_set: ["api_key"],
    from_config_file: false,
    enabled_declared: false,
    last_check: null,
  });
  expect(created.text).not.toContain(key);
  const id = created.body.id;

  expect(
    (await call("POST", `/plugin-instances/${id}/test`)).body,
  ).toMatchObject({ ok: true, version: "4.3.2" });
  expect(
    (await call("GET", `/plugin-instances/${id}`)).body.last_check,
  ).toMatchObject({ ok: true, code: null });
  // A test of edits is of the form, not a check of the instance.
  expect(
    (
      await call("POST", `/plugin-instances/${id}/test`, {
        config: { api_key: "wrong" },
      })
    ).body.ok,
  ).toBe(false);
  expect(
    (await call("GET", "/plugin-instances")).body.items[0].last_check.ok,
  ).toBe(true);

  expect((await call("GET", "/downloads")).body).toMatchObject({
    download_client: {
      state: "ok",
      version: "4.3.2",
      queued: 0,
      free_bytes: 2 ** 30,
      bytes_per_second: null,
    },
    indexers: [],
  });
  expect(
    (
      await call("PATCH", `/plugin-instances/${id}`, {
        config: { api_key: "wrong" },
      })
    ).status,
  ).toBe(200);
  expect((await call("GET", "/downloads")).body.download_client).toMatchObject({
    state: "failing",
    message: "SABnzbd rejected the API key",
    downloading: null,
  });

  expect(
    (
      await call("POST", "/plugin-instances", {
        plugin_id: "sabnzbd",
        name: "Two",
        config: { url: sab, api_key: key },
      })
    ).body.errors,
  ).toMatchObject([{ field: "enabled", code: "conflict" }]);
  expect((await call("DELETE", `/plugin-instances/${id}`, {})).status).toBe(
    204,
  );
  expect((await call("GET", `/plugin-instances/${id}`)).status).toBe(404);
  expect((await call("GET", "/downloads")).body.download_client).toBeNull();
});

test("counts each indexer’s Grabs of the last 30 days", async () => {
  const { body } = await call("POST", "/plugin-instances", {
    plugin_id: "newznab",
    name: "Geek",
    config: { url: "http://indexer.example", api_key: "k" },
  });
  const insert = store.db.query(
    `INSERT INTO grabs (release_guid, release_name, indexer_id, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at)
     VALUES ('g', 'r', ?, 'Geek', 1, 0, 0, '{}', '{}', ?, 'sent', ?, ?)`,
  );
  for (const [job, age] of [1, 40].entries())
    insert.run(body.id, String(job), Date.now() - age * 86_400_000, 0);
  expect((await call("GET", "/downloads")).body.indexers).toEqual([
    { instance_id: body.id, grabs_30d: 1 },
  ]);
});

test("publishes the routes", async () => {
  const spec = await (
    await fetch(new URL("/api/v2/openapi.json", app.server.url))
  ).json();
  expect(Object.keys(spec.paths)).toEqual(
    expect.arrayContaining([
      "/plugins",
      "/plugin-instances/{id}",
      "/downloads",
    ]),
  );
});
