import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  fakeTmdb,
  fakeTvdb,
  stopFakes,
  tmdbKey,
  tvdbKey,
} from "../metadata/fake.ts";
import { deadUrl, tempDir } from "../fakes.ts";
import { startApp } from "../support.ts";

const running: { stop(): Promise<void> }[] = [];
afterEach(async () => {
  for (const app of running.splice(0)) await app.stop();
  await stopFakes();
});

async function start(config: Record<string, unknown> = {}) {
  const tmdb = fakeTmdb();
  const tvdb = fakeTvdb();
  const app = startApp({
    config: {
      tmdbApiKey: tmdbKey,
      tvdbApiKey: tvdbKey,
      tmdbApiUrl: tmdb.apiBase,
      tmdbImageUrl: tmdb.imageBase,
      tvdbApiUrl: tvdb.apiBase,
      ...config,
    },
  });
  running.push(app);
  const call = await app.admin();
  await call("PATCH", "/settings/version-defaults", {
    movie: { hd: "hd-primary" },
    series: { hd: "hd-primary" },
  });
  return { ...app, call };
}

describe("Needs attention and the Health screen", () => {
  test("a failing download client shows as failing, and its test clears it", async () => {
    const { call, app, dir } = await start();
    mkdirSync(join(dir, "media", "movies"), { recursive: true });
    mkdirSync(join(dir, "media", "tv"));
    const added = await call("POST", "/plugin-instances", {
      plugin_id: "sabnzbd",
      name: "Sab",
      config: { url: deadUrl(), api_key: "k" },
    });
    expect(added.status).toBe(201);
    await app.jobs.pass("health");
    const status = (await call("GET", "/system/status")).body;
    expect(status.download_client).toMatchObject({
      state: "failing",
      name: "Sab",
      instance_id: added.body.id,
    });
    expect(status.disks.length).toBe(3);
    expect(status.database).toMatchObject({ backups: 0, last_backup_at: null });
    expect(
      status.services.map((s: { name: string; key: string }) => [
        s.name,
        s.key,
      ]),
    ).toEqual([
      ["TMDB", "own"],
      ["TheTVDB", "own"],
    ]);
    expect(status.trash.auto_update).toBe(true);
  });

  test("a failed Test of an indexer is not an outage", async () => {
    const { call } = await start();
    const indexer = await call("POST", "/plugin-instances", {
      plugin_id: "newznab",
      name: "Geek",
      config: { url: deadUrl(), api_key: "k" },
    });
    expect(indexer.status).toBe(201);
    await call("POST", `/plugin-instances/${indexer.body.id}/test`, {});
    const status = (await call("GET", "/system/status")).body;
    expect(status.indexers).toMatchObject([
      { name: "Geek", state: "ok", search_used: 0, median_ms: null },
    ]);
  });

  test("a Title gone upstream is a row until it is kept as is", async () => {
    const { call, app, store } = await start();
    const added = await call("POST", "/titles", {
      kind: "movie",
      tmdb_id: 116149,
    });
    store.db
      .query(
        "UPDATE titles SET tmdb_id = 999999, refreshed_at = 0 WHERE id = ?",
      )
      .run(added.body.id);
    await app.jobs.pass("refresh");
    const attention = (await call("GET", "/attention")).body;
    const row = attention.rows.find(
      (r: { kind: string }) => r.kind === "title_gone_upstream",
    );
    expect(row).toMatchObject({
      severity: "warning",
      subject: { title_id: added.body.id },
    });
    expect(row.actions.map((a: { key: string }) => a.key)).toEqual([
      "remove",
      "keep",
    ]);
    expect(attention.long_missing).toMatchObject({
      count: 1,
      items: [{ title: "Paddington", resolution: "hd" }],
    });
    expect(
      (await call("POST", `/attention/${row.id}/dismiss`, {})).status,
    ).toBe(409);
    expect(
      (await call("POST", "/attention/health-999/dismiss", {})).status,
    ).toBe(404);
    await call("PATCH", `/titles/${added.body.id}`, { metadata_frozen: true });
    expect(
      (await call("GET", "/attention")).body.rows.filter(
        (r: { kind: string }) => r.kind === "title_gone_upstream",
      ),
    ).toEqual([]);
  });

  test("statistics answer for each range and refuse another", async () => {
    const { call, dir } = await start();
    await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 });
    await call("PATCH", "/settings/root-folders", {
      movies: [dir],
      series: [join(dir)],
    });
    const stats = (await call("GET", "/stats?range=7d")).body;
    expect(stats).toMatchObject({
      range: "7d",
      wanted: { count: 1, long_missing: 1 },
      library: { titles: 1 },
      download_client: { state: "none" },
      below_cutoff: 0,
    });
    expect(stats.grabs.per_day).toHaveLength(7);
    expect(stats.storage.disks).toHaveLength(2);
    expect((await call("GET", "/stats")).body.range).toBe("30d");
    expect((await call("GET", "/stats?range=1d")).status).toBe(422);
  });

  test("About, and the switch that also stops the TRaSH check", async () => {
    const { call } = await start();
    expect((await call("GET", "/about")).body).toMatchObject({
      version: "dev",
      license: "GPL-3.0-only",
      update: null,
      checked_at: null,
      check_github_updates: true,
    });
    expect(
      (
        await call("PATCH", "/settings/updates", {
          check_github_updates: false,
        })
      ).body,
    ).toEqual({ check_github_updates: false, from_config_file: false });
    const jobs = (await call("GET", "/jobs")).body.items;
    for (const name of ["trash", "updates"])
      expect(
        jobs.find((j: { name: string }) => j.name === name).disabled_by,
      ).toBe("github_check");
  });

  test("the Config File declares the update check", async () => {
    const tmp = join(tempDir(), "config.yaml");
    await Bun.write(tmp, "check_github_updates: false\n");
    const { call } = await start({ configFile: tmp });
    expect((await call("GET", "/settings/updates")).body).toEqual({
      check_github_updates: false,
      from_config_file: true,
    });
    expect(
      (await call("PATCH", "/settings/updates", { check_github_updates: true }))
        .status,
    ).toBe(409);
  });
});
