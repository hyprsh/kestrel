import { afterEach, expect, test } from "bun:test";
import {
  embeddedKeys,
  Keys,
  type KeyOverrides,
  type OverrideStore,
} from "../../src/metadata/keys.ts";
import { Tmdb } from "../../src/metadata/tmdb.ts";
import { fakeTmdb, tmdbKey, stopFakes } from "./fake.ts";

afterEach(stopFakes);

function memory(initial: KeyOverrides = {}): OverrideStore {
  let stored = initial;
  return { read: () => stored, write: (next) => void (stored = next) };
}

test("the UI override beats the environment, which beats the embedded key", () => {
  const overrides = memory({ tmdb_api_key: "ui-key" });
  const env = { tmdb: "env-key" };
  const embedded = { tmdb: "embedded-key" };
  const keys = new Keys({ overrides, env, embedded });
  expect(keys.key("tmdb")).toBe("ui-key");
  overrides.write({ tmdb_api_key: "" }); // cleared in the UI: falls through
  expect(keys.key("tmdb")).toBe("env-key");
  env.tmdb = "";
  expect(keys.key("tmdb")).toBe("embedded-key");
  expect(new Keys({ overrides }).key("tmdb")).toBe("");
  expect(embeddedKeys()).toEqual({ tmdb: "", tvdb: "" }); // a build from source carries none
});

test("the client sends the key the precedence chose", async () => {
  const fake = fakeTmdb();
  const keys = new Keys({
    overrides: memory(),
    env: { tmdb: "env-key" },
    embedded: { tmdb: tmdbKey },
  });
  const tmdb = new Tmdb({ key: () => keys.key("tmdb"), baseUrl: fake.apiBase });
  await expect(tmdb.search("paddington")).rejects.toMatchObject({
    code: "auth",
  });
  keys.setOverrides({ tmdb: tmdbKey });
  await tmdb.search("paddington");
  expect(fake.keys).toEqual(["env-key", tmdbKey]);
});

test("overrides are written and cleared, one provider at a time", () => {
  const keys = new Keys({
    overrides: memory(),
    env: { tmdb: "env-key", tvdb: "tvdb-env" },
  });
  expect(keys.overridden()).toEqual({ tmdb: false, tvdb: false });
  keys.setOverrides({ tmdb: "ui-tmdb" });
  expect(keys.overridden()).toEqual({ tmdb: true, tvdb: false });
  expect([keys.key("tmdb"), keys.key("tvdb")]).toEqual(["ui-tmdb", "tvdb-env"]);
  keys.setOverrides({ tmdb: "", tvdb: "ui-tvdb" });
  expect([keys.key("tmdb"), keys.key("tvdb")]).toEqual(["env-key", "ui-tvdb"]);
  expect(keys.overridden()).toEqual({ tmdb: false, tvdb: true });
});

test("says whose key each provider uses: the user's own, the project's or none", () => {
  const overrides = memory();
  const env: { tmdb?: string } = {};
  const embedded = { tmdb: "built-in", tvdb: "built-in" };
  const keys = new Keys({ overrides, env, embedded });
  expect([keys.origin("tmdb"), keys.origin("tvdb")]).toEqual([
    "project",
    "project",
  ]);
  env.tmdb = "env-key";
  keys.setOverrides({ tvdb: "ui-tvdb" });
  expect([keys.origin("tmdb"), keys.origin("tvdb")]).toEqual(["own", "own"]);
  keys.setOverrides({ tvdb: "" });
  expect([keys.origin("tmdb"), keys.origin("tvdb")]).toEqual([
    "own",
    "project",
  ]);
  expect(new Keys({}).origin("tmdb")).toBeNull();
});
