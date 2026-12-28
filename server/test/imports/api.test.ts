import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeTmdb, stopFakes, tmdbKey } from "../metadata/fake.ts";
import { startApp } from "../support.ts";

const running: { stop(): Promise<void> }[] = [];
afterEach(async () => {
  for (const app of running.splice(0)) await app.stop();
  await stopFakes();
});

/** A server with Paddington added and a file of it on disk. */
async function start() {
  const tmdb = fakeTmdb();
  const app = startApp({
    config: {
      tmdbApiKey: tmdbKey,
      tmdbApiUrl: tmdb.apiBase,
      tmdbImageUrl: tmdb.imageBase,
    },
  });
  running.push(app);
  const call = await app.admin();
  const [one, two] = [join(app.dir, "one"), join(app.dir, "two")];
  for (const dir of [one, two]) mkdirSync(dir);
  expect(
    (await call("PATCH", "/settings/root-folders", { movies: [one, two] }))
      .status,
  ).toBe(200);
  await call("PATCH", "/settings/version-defaults", {
    movie: { hd: "hd-primary" },
  });
  const movie = (
    await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
  ).body;
  const folder = "Paddington (2014) {tmdb-116149}";
  mkdirSync(join(one, folder));
  const path = join(one, folder, "Paddington.mkv");
  writeFileSync(path, "x");
  writeFileSync(join(one, folder, "info.nfo"), "x");
  const db = app.store.db;
  db.query("UPDATE titles SET folder = ? WHERE id = ?").run(folder, movie.id);
  db.query(
    `INSERT INTO files (version_id, path, size, release_name, parsed_release, score, imported_at)
     VALUES (?, ?, 1, 'Paddington.2014.1080p.BluRay.x264-GRP', '{"kind":"movie","quality":{"quality":{"name":"Bluray-1080p"}},"releaseGroup":"GRP","languages":[]}', 0, 0)`,
  ).run(movie.versions.hd.id, path);
  return { ...app, call, movie, one, two, folder, path };
}

test("a Title’s file says what it is, and follows the Title to another Root folder", async () => {
  const { call, movie, two, folder } = await start();
  const before = (await call("GET", `/titles/${movie.id}`)).body;
  expect(before.versions.hd.file).toMatchObject({
    quality: "Bluray-1080p",
    release_group: "GRP",
    languages: [],
    custom_formats: expect.any(Array),
  });
  expect(
    (await call("PATCH", `/titles/${movie.id}`, { root_folder: "/elsewhere" }))
      .status,
  ).toBe(422);
  const moved = await call("PATCH", `/titles/${movie.id}`, {
    root_folder: two,
  });
  expect(moved.body).toMatchObject({
    root_folder: two,
    versions: { hd: { file: { path: join(two, folder, "Paddington.mkv") } } },
  });
  expect((await call("GET", "/profiles/details")).body.items[0]).toHaveProperty(
    "below_cutoff",
  );
});

test("Clean up and deleting files", async () => {
  const { call, movie, path, one, folder } = await start();
  expect((await call("POST", "/cleanup/preview")).status).toBe(200);
  const preview = (await call("POST", "/cleanup/preview", {})).body;
  expect(
    preview.categories.find((c: { key: string }) => c.key === "junk"),
  ).toMatchObject({ count: 1, default_ticked: true });
  expect(
    (
      await call("POST", "/cleanup/run", {
        preview_id: preview.preview_id,
        categories: ["junk"],
      })
    ).body,
  ).toEqual({ deleted: 1, bytes: 1, failed: 0 });
  expect(
    (
      await call("POST", "/cleanup/run", {
        preview_id: preview.preview_id,
        categories: ["junk"],
      })
    ).status,
  ).toBe(404);
  expect(
    (await call("DELETE", `/titles/${movie.id}/versions/uhd/files`)).status,
  ).toBe(404);
  const deleted = await call(
    "DELETE",
    `/titles/${movie.id}/versions/hd/files?blocklist=true`,
  );
  expect(deleted.body).toEqual({
    files: [
      {
        path,
        size: 1,
        release_name: "Paddington.2014.1080p.BluRay.x264-GRP",
        episode_ids: [],
        blocklisted: false,
      },
    ],
    not_deleted: [],
  });
  expect(existsSync(path)).toBe(false);
  expect(existsSync(join(one, folder))).toBe(true);
  expect((await call("GET", "/folder-changes")).body).toMatchObject({
    changes: [],
    expired: false,
  });
});

test("a Title is removed with its files only when asked", async () => {
  const { call, movie, path } = await start();
  expect(
    (await call("DELETE", `/titles/${movie.id}?delete_files=true`)).status,
  ).toBe(204);
  expect(existsSync(path)).toBe(false);
});

test("the statistics count the files below their cutoff, and a passed Test ends a failed refresh’s warning", async () => {
  const { call, store } = await start();
  const limit = { min: null, max: null };
  const unset = { qualities: null, cutoff: null };
  await call("PATCH", "/profiles/hd-primary", {
    overlay: {
      min_score: null,
      upgrade_until: 100000,
      movies: unset,
      series: unset,
      movie_size: limit,
      episode_size: limit,
    },
  });
  expect((await call("GET", "/stats")).body.below_cutoff).toBe(1);

  const jellyfin = Bun.serve({
    port: 0,
    fetch: () =>
      Response.json({ ProductName: "Jellyfin Server", Version: "10.10.0" }),
  });
  try {
    const server = (
      await call("POST", "/plugin-instances", {
        plugin_id: "jellyfin",
        name: "Den",
        config: { url: jellyfin.url.href, api_key: "k" },
      })
    ).body;
    store.db.run(
      `INSERT INTO health_issues (key, kind, severity, message, first_at, last_at) VALUES ('refresh_failed:${server.id}', 'refresh_failed', 'warning', 'm', 0, 0)`,
    );
    expect(
      (await call("POST", `/plugin-instances/${server.id}/test`, {})).body.ok,
    ).toBe(true);
    expect(
      (await call("GET", "/attention")).body.rows.map(
        (i: { kind: string }) => i.kind,
      ),
    ).not.toContain("refresh_failed");
  } finally {
    await jellyfin.stop(true);
  }
});
