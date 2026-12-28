import { afterEach, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createFolderFeed } from "../../src/imports/folder-feed.ts";
import { createMediaRefresher } from "../../src/imports/refresher.ts";
import { createInstances } from "../../src/plugins/instances.ts";
import type { Change, MediaServer } from "../../src/plugins/media-server.ts";
import {
  createRegistry,
  type Plugin,
  PluginError,
} from "../../src/plugins/plugin.ts";
import { tempDir, testStore } from "../fakes.ts";

const running: { stop(): Promise<void> }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) await r.stop();
});

/** A media server in memory; `answer` may throw. */
function rig(
  answer: (changes: Change[], call: number) => void | Promise<void> = () => {},
) {
  const store = testStore();
  const calls: Change[][] = [];
  let aborted = false;
  const plugin: MediaServer = {
    manifest: {
      id: "server",
      name: "Server",
      contract: "media_server.v1",
      version: "1",
      fields: [],
    },
    test: async () => ({ message: "ok" }),
    refresh: async (_, changes, signal) => {
      calls.push(changes);
      await answer(changes, calls.length);
      aborted ||= !!signal?.aborted;
    },
  };
  const instances = createInstances(store, createRegistry<Plugin>([plugin]));
  instances.create({
    pluginId: "server",
    name: "Den",
    priority: 1,
    config: {},
  });
  const feed = createFolderFeed(store);
  const issues = new Set<string>();
  const refresher = createMediaRefresher({
    instances,
    feed,
    health: {
      raise: (i) => void issues.add(i.key),
      clear: (k) => void issues.delete(k),
    },
    delayMs: 5,
    retryBaseMs: 1,
  });
  running.push(refresher);
  return { refresher, calls, feed, issues, cut: () => aborted };
}

test("changes to one folder within the delay are told once, and recorded in the feed", async () => {
  const { refresher, calls, feed } = rig();
  const folder = join(tempDir(), "A");
  mkdirSync(folder);
  const start = feed.changes().next_marker;
  refresher.changed(folder);
  refresher.changed(folder);
  refresher.changed(`${folder}-gone`);
  expect(calls).toEqual([]);
  await Bun.sleep(20);
  await refresher.flush();
  expect(calls).toEqual([
    [
      { path: folder, kind: "modified" },
      { path: `${folder}-gone`, kind: "deleted" },
    ],
  ]);
  expect(feed.changes(start).changes.map((c) => c.kind)).toEqual([
    "created",
    "deleted",
  ]);
});

test("many folders go in batches, and a rate limited server hears every one", async () => {
  const { refresher, calls } = rig((_, call) => {
    if (call === 1)
      throw new PluginError("rate_limited", "later", { retryAfterMs: 1 });
  });
  for (let i = 0; i < 120; i++) refresher.changed(`/x/${i}`);
  await refresher.flush();
  expect(calls.length).toBe(4);
  expect(Math.max(...calls.map((c) => c.length))).toBe(50);
  expect(new Set(calls.flat().map((c) => c.path)).size).toBe(120);
});

test("what changed just before a shutdown is still told", async () => {
  let told = 0;
  const { refresher, cut } = rig(async () => {
    await Bun.sleep(5);
    told++;
  });
  refresher.changed("/x/a");
  await refresher.stop();
  expect([told, cut()]).toEqual([1, false]);
});

test("a failing server is a warning until it takes a change", async () => {
  let broken = true;
  const { refresher, issues } = rig(() => {
    if (broken) throw new PluginError("unavailable", "down");
  });
  refresher.changed("/x/a");
  await refresher.flush();
  expect([...issues]).toEqual([expect.stringMatching(/^refresh_failed:/)]);
  broken = false;
  refresher.changed("/x/a");
  await refresher.flush();
  expect(issues.size).toBe(0);
});
