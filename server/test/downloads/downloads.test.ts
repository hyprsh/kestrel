import { expect, test } from "bun:test";
import { createDownloads, NoClient } from "../../src/downloads/downloads.ts";
import type {
  DownloadClient,
  Item,
} from "../../src/plugins/download-client.ts";
import { createInstances } from "../../src/plugins/instances.ts";
import {
  createRegistry,
  type Plugin,
  PluginError,
} from "../../src/plugins/plugin.ts";
import { testStore } from "../fakes.ts";

function rig(keep: () => string[] = () => ["/media"]) {
  const calls: unknown[][] = [];
  const fake = { down: false };
  const run = <T>(value: T, ...call: unknown[]) => {
    calls.push(call);
    if (fake.down) throw new PluginError("unavailable", "down");
    return Promise.resolve(value);
  };
  const client: DownloadClient = {
    manifest: {
      id: "fake",
      name: "Fake",
      contract: "download_client.v1",
      version: "1",
      fields: [
        { key: "movie_category", label: "Movie category", type: "text" },
        { key: "tv_category", label: "Series category", type: "text" },
      ],
    },
    test: () => run({ message: "ok" }, "test"),
    add: (_, request) => run("job1", "add", request.category, request.filename),
    list: (_, category) =>
      run([{ clientId: `in-${category}` } as Item], "list", category),
    remove: (conn, id, data) => run(null, "remove", id, data, conn.keep),
  };
  const instances = createInstances(
    testStore(),
    createRegistry<Plugin>([client]),
  );
  const downloads = createDownloads({ instances, keep });
  const add = (config: Record<string, unknown> = {}) =>
    instances.create({ pluginId: "fake", name: "Client", config }).id;
  return { calls, fake, instances, downloads, add };
}

const job = {
  kind: "movie" as const,
  name: "Release",
  nzb: new Uint8Array([1]),
};

test("hands a job to the enabled client in its category", async () => {
  const t = rig();
  const id = t.add({ tv_category: "shows" });
  expect(await t.downloads.add(job)).toEqual({
    instanceId: id,
    clientId: "job1",
    category: "movies",
  });
  expect(await t.downloads.add({ ...job, kind: "series" })).toMatchObject({
    category: "shows",
  });
});

test("without a client, adding fails and listing and pinging find nothing", async () => {
  const t = rig();
  await expect(t.downloads.add(job)).rejects.toBeInstanceOf(NoClient);
  expect(await t.downloads.list()).toEqual([]);
  expect(await t.downloads.ping()).toBe(false);
});

test("lists both categories once each, and records how the call went", async () => {
  const t = rig();
  const id = t.add();
  expect(
    (await t.downloads.list()).map((l) => [l.instanceId, l.item.clientId]),
  ).toEqual([
    [id, "in-movies"],
    [id, "in-tv"],
  ]);
  expect(t.instances.get(id).lastCheck).toMatchObject({ ok: true });
  t.fake.down = true;
  await expect(t.downloads.ping()).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(t.instances.get(id).lastCheck).toMatchObject({
    ok: false,
    message: "down",
  });
  t.instances.update(id, {
    config: { movie_category: "all", tv_category: "all" },
  });
  t.fake.down = false;
  expect(await t.downloads.list()).toHaveLength(1);
});

test("tells the client where the Library is only when data goes, and stops when it cannot", async () => {
  const t = rig();
  const id = t.add();
  await t.downloads.remove(id, "job1", true);
  await t.downloads.remove(id, "job2", false);
  expect(t.calls).toEqual([
    ["remove", "job1", true, ["/media"]],
    ["remove", "job2", false, undefined],
  ]);
  const unknown = rig(() => {
    throw new Error("no Root folders");
  });
  await expect(
    unknown.downloads.remove(unknown.add(), "job1", true),
  ).rejects.toThrow("no Root folders");
  expect(unknown.calls).toEqual([]);
});
