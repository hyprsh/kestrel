import { describe, expect, test } from "bun:test";
import { DeclaredError } from "../../src/plugins/instances.ts";
import { builtins } from "../../src/plugins/registry.ts";
import { createInstances } from "../../src/plugins/instances.ts";
import { testStore } from "../fakes.ts";

const sab = {
  pluginId: "sabnzbd",
  name: "SABnzbd",
  config: { url: "http://sab:8080", api_key: "secret" },
};
const indexer = (name: string) => ({
  pluginId: "newznab",
  name,
  config: { url: "http://indexer.example", api_key: "secret" },
});

const problems = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (
      error as { extra: { errors: { field: string; code: string }[] } }
    ).extra.errors.map((e) => `${e.field} ${e.code}`);
  }
  return [];
};

const setup = (now = () => 1000) =>
  createInstances(testStore(), builtins(), now);

test("creates with defaults and validates", () => {
  const instances = setup();
  expect(instances.create(sab)).toMatchObject({
    contract: "download_client.v1",
    enabled: true,
    priority: 0,
    lastCheck: null,
    config: {
      movie_category: "movies",
      tv_category: "tv",
      music_category: "music",
    },
  });
  expect(
    problems(() =>
      instances.create({ pluginId: "nope", name: "x", config: {} }),
    ),
  ).toEqual(["plugin_id invalid"]);
  expect(
    problems(() =>
      instances.create({
        pluginId: "newznab",
        name: " ",
        config: { url: "x", grabs_per_day: 1.5, zz: 1 },
      }),
    ),
  ).toEqual([
    "name required",
    "config.url invalid",
    "config.api_key required",
    "config.grabs_per_day invalid",
    "config.zz unknown",
  ]);
});

test("allows one enabled download client and many indexers", () => {
  const instances = setup();
  instances.create(sab);
  expect(problems(() => instances.create(sab))).toEqual(["enabled conflict"]);
  const second = instances.create({ ...sab, enabled: false });
  expect(
    problems(() => instances.update(second.id, { enabled: true })),
  ).toEqual(["enabled conflict"]);
  instances.create(indexer("a"));
  instances.create(indexer("b"));
  expect(instances.enabled("indexer.v1")).toHaveLength(2);
});

test("keeps, replaces and clears a secret, and never shows one", () => {
  const instances = setup();
  const { id } = instances.create(sab);
  expect(
    instances.update(id, { config: { movie_category: "films" } }).config,
  ).toMatchObject({ api_key: "secret", movie_category: "films" });
  expect(
    instances.update(id, { config: { api_key: "new", movie_category: null } })
      .config,
  ).toMatchObject({ api_key: "new", movie_category: "movies" });
  expect(
    problems(() => instances.update(id, { config: { api_key: null } })),
  ).toEqual(["config.api_key required"]);
  expect(instances.publicConfig(instances.get(id))).toEqual({
    config: {
      url: "http://sab:8080",
      movie_category: "movies",
      tv_category: "tv",
      music_category: "music",
    },
    secretsSet: ["api_key"],
  });
});

test("lays a form over the stored config", () => {
  const instances = setup();
  const { id } = instances.create(sab);
  expect(
    instances.resolve("sabnzbd", id, { url: "http://other" }, true).connection
      .config,
  ).toMatchObject({ url: "http://other", api_key: "secret" });
  expect(
    instances.resolve("sabnzbd", null, {}, false).connection.config,
  ).toEqual({
    movie_category: "movies",
    tv_category: "tv",
    music_category: "music",
  });
  expect(problems(() => instances.resolve("sabnzbd", null, {}, true))).toEqual([
    "config.url required",
    "config.api_key required",
  ]);
  expect(problems(() => instances.resolve("newznab", id, {}, false))).toEqual([
    "plugin_id invalid",
  ]);
});

test("deletes, never reuses an id, and says when there is none", () => {
  const instances = setup();
  const { id } = instances.create(sab);
  instances.delete(id);
  expect(instances.create({ ...sab, enabled: false }).id).toBeGreaterThan(id);
  expect(() => instances.get(id)).toThrow("not_found");
  expect(() => instances.delete(id)).toThrow("not_found");
});

test("keeps the latest check, and the latency of the last test", async () => {
  let now = 1000;
  const instances = setup(() => now);
  const { id } = instances.create(sab);
  const { plugin, connection } = instances.resolve(
    "sabnzbd",
    id,
    undefined,
    true,
  );
  await instances.test(
    {
      ...plugin,
      manifest: plugin.manifest,
      test: async () => ({ message: "ok" }),
    },
    connection,
    true,
  );
  const first = instances.get(id).lastCheck!;
  expect(first).toMatchObject({ at: 1000, ok: true, code: "" });
  expect(first.latencyMs).toBeGreaterThan(0);
  now = 2000;
  instances.observe(id, new Error("down"));
  expect(instances.get(id).lastCheck).toEqual({
    at: 2000,
    ok: false,
    code: "unavailable",
    message: "down",
    latencyMs: first.latencyMs,
  });
});

describe("the Config File", () => {
  test("creates, takes over by name, updates in place and deletes", () => {
    const instances = setup();
    const ui = instances.create(indexer("Geek"));
    const mine = instances.create(indexer("Mine"));
    const [geek, other] = instances.declare([
      { ...indexer("Geek"), priority: 3 },
      { ...indexer("Other"), enabled: false },
    ]);
    expect(geek).toMatchObject({ id: ui.id, declared: true, priority: 3 });
    expect([
      instances.enabledByFile(geek!),
      instances.enabledByFile(other!),
    ]).toEqual([false, true]);
    expect(instances.declare([indexer("Geek")]).map((i) => i.id)).toEqual([
      ui.id,
    ]);
    expect(instances.list().map((i) => i.id)).toEqual(
      [ui.id, mine.id].sort(
        (a, b) => instances.get(a).priority - instances.get(b).priority,
      ),
    );
  });

  test("refuses changes to what it declares, but for an enabled it leaves out", () => {
    const instances = setup();
    const [geek] = instances.declare([indexer("Geek")]);
    expect(() => instances.update(geek!.id, { name: "x" })).toThrow(
      "declared in the Config File",
    );
    expect(() => instances.delete(geek!.id)).toThrow(
      "declared in the Config File",
    );
    expect(() => instances.create(indexer("Geek"))).toThrow(
      "declared in the Config File",
    );
    expect(instances.update(geek!.id, { enabled: false }).enabled).toBe(false);
    expect(instances.declare([indexer("Geek")])[0]!.enabled).toBe(false);
    instances.declare([{ ...indexer("Geek"), enabled: true }]);
    expect(() => instances.update(geek!.id, { enabled: false })).toThrow(
      "declared in the Config File",
    );
    instances.undeclare();
    expect(instances.update(geek!.id, { name: "x" })).toMatchObject({
      declared: false,
    });
  });

  test("checks what it declares and writes nothing when one is wrong", () => {
    const instances = setup();
    instances.create(sab);
    expect(() =>
      instances.declare([
        { pluginId: "sabnzbd", name: "Other", config: sab.config },
      ]),
    ).toThrow(DeclaredError);
    expect(() =>
      instances.declare([indexer("Twice"), indexer("Twice ")]),
    ).toThrow("declared twice");
    // Two that leave enabled out count against the cap too.
    expect(() =>
      instances.declare([
        { ...sab, name: "A" },
        { ...sab, name: "B" },
      ]),
    ).toThrow("only 1 download_client.v1");
    expect(() =>
      instances.declare([
        indexer("Fine"),
        { pluginId: "newznab", name: "Bad", config: {} },
      ]),
    ).toThrow('"Bad": config.url: URL is required');
    expect(() =>
      instances.declare([
        { pluginId: "newznab", name: "SABnzbd", config: indexer("x").config },
      ]),
    ).toThrow("is a sabnzbd instance");
    expect(instances.list()).toHaveLength(1);
    // Switching the client over in one file is fine.
    instances.declare([sab]);
    instances.declare([{ ...sab, name: "New" }]);
    expect(instances.list().map((i) => i.name)).toEqual(["New"]);
  });
});
