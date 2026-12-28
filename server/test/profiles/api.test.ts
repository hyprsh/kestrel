import { afterAll, beforeAll, expect, test } from "bun:test";
import { createApp } from "../../src/app.ts";
import type { TrashSource } from "../../src/scoring/github.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import { tempStore } from "./setup.ts";

const trash: TrashSource = {
  latest: async () => ({
    commit: embeddedSnapshot().commit,
    committedAt: embeddedSnapshot().committedAt,
  }),
  download: async () => ({}),
  commits: async () => [],
};
let app: ReturnType<typeof createApp>;

beforeAll(() => {
  const store = tempStore();
  const guard = {
    accountExists: () => true,
    authenticate: () => ({ method: "session" as const, name: "admin" }),
  };
  app = createApp({ config: { port: 0, baseUrl: "" }, store, guard, trash });
});
afterAll(() => app.stop());

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(new URL(`/api/v2${path}`, app.server.url), {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

test("Profiles over the API", async () => {
  expect((await call("GET", "/profiles")).body.items[0]).toEqual({
    key: "hd-primary",
    name: "HD",
    release_family: "bluray-web",
    resolution: "hd",
    any: false,
    language_rule: "primary",
    original_language: "offer",
    enabled: true,
    custom: false,
    kinds: ["movie", "series"],
  });
  const { groups } = (await call("GET", "/profiles/suggestions")).body;
  expect(groups.map((g: { name: string }) => g.name)).toEqual([
    "Bluray + WEB",
    "Remux + WEB",
    "WEB",
    "SQP",
  ]);
  const made = await call("POST", "/profiles", {
    release_family: "remux-web",
    resolution: "uhd",
    language_rule: "primary",
  });
  expect([made.status, made.body.name]).toEqual([201, "4K Remux"]);
  const copy = await call("POST", "/profiles", {
    name: "Mine",
    copy_from: made.body.key,
  });
  expect(copy.status).toBe(201);
  expect(
    (
      await call("POST", "/profiles", {
        name: "Both",
        copy_from: made.body.key,
        resolution: "hd",
      })
    ).status,
  ).toBe(422);

  const overlay = {
    min_score: 5,
    upgrade_until: null,
    movies: { cutoff: "Remux-2160p", qualities: null },
    series: { cutoff: null, qualities: null },
    movie_size: { min: null, max: 1000 },
    episode_size: { min: null, max: null },
  };
  expect(
    (await call("PATCH", `/profiles/${copy.body.key}`, { overlay })).status,
  ).toBe(200);
  const details = (await call("GET", "/profiles/details")).body.items.find(
    (d: { key: string }) => d.key === copy.body.key,
  );
  expect(details.overlay).toEqual(overlay);
  expect(details.movies).toMatchObject({ cutoff: "Remux-2160p", min_score: 5 });
  expect(details.movies.custom_formats.length).toBeGreaterThan(10);

  expect((await call("DELETE", `/profiles/${copy.body.key}`)).status).toBe(204);
  expect((await call("DELETE", "/profiles/hd-primary")).status).toBe(422);
});

test("Version defaults over the API", async () => {
  const patched = await call("PATCH", "/settings/version-defaults", {
    series: { uhd: "4k-primary" },
  });
  expect(patched.body).toEqual({
    movie: { hd: null, uhd: null },
    series: { hd: null, uhd: "4k-primary" },
    from_config_file: false,
  });
  expect((await call("GET", "/settings/version-defaults")).body).toEqual(
    patched.body,
  );
});

test("the language settings over the API", async () => {
  expect((await call("GET", "/settings/language-region")).body).toEqual({
    primary_language: "en",
    release_date_country: "US",
    from_config_file: false,
  });
  expect(
    (
      await call("PATCH", "/settings/language-region", {
        primary_language: "fr",
      })
    ).body,
  ).toMatchObject({ primary_language: "fr", release_date_country: "FR" });
  await call("PATCH", "/settings/language-region", { primary_language: "en" });
});

test("TRaSH over the API", async () => {
  const before = (
    await call("PATCH", "/settings/trash", { auto_update: false })
  ).body;
  expect(before).toMatchObject({
    auto_update: false,
    commit: embeddedSnapshot().commit,
    checked_at: null,
  });
  expect((await call("POST", "/trash/update", {})).status).toBe(202);
  app.jobs.start();
  await app.jobs.pass("trash");
  expect((await call("GET", "/settings/trash")).body.checked_at).not.toBeNull();
  const job = (await call("GET", "/jobs")).body.items.find(
    (j: { name: string }) => j.name === "trash",
  );
  expect(job.outcome.kind).toBe("up_to_date");
});
