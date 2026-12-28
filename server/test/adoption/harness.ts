// A server over fake providers and a fake ffprobe, with its Root folders in a temporary directory.
import { afterEach, expect } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { clip, type Clip, prober, write } from "../imports/harness.ts";
import {
  fakeTmdb,
  fakeTvdb,
  stopFakes,
  tmdbKey,
  tvdbKey,
} from "../metadata/fake.ts";
import { startApp } from "../support.ts";

export { clip, type Clip };

const running: { stop(): Promise<void> }[] = [];
afterEach(async () => {
  for (const app of running.splice(0)) await app.stop();
  await stopFakes();
});

export async function start() {
  const tmdb = fakeTmdb();
  const tvdb = fakeTvdb();
  const app = startApp({
    config: {
      tmdbApiKey: tmdbKey,
      tmdbApiUrl: tmdb.apiBase,
      tmdbImageUrl: tmdb.imageBase,
      tvdbApiKey: tvdbKey,
      tvdbApiUrl: tvdb.apiBase,
    },
    prober,
  });
  running.push(app);
  const call = await app.admin();
  const movies = join(app.dir, "movies");
  const tv = join(app.dir, "tv");
  for (const dir of [movies, tv]) mkdirSync(dir);
  expect(
    (
      await call("PATCH", "/settings/root-folders", {
        movies: [movies],
        series: [tv],
      })
    ).status,
  ).toBe(200);
  const defaults = {
    movie: { hd: "hd-primary", uhd: "4k-primary" },
    series: { hd: "hd-primary" },
  };
  expect(
    (await call("PATCH", "/settings/version-defaults", defaults)).status,
  ).toBe(200);

  /** A video at a path below the Movie Root folder. */
  const movie = (path: string, c: Clip = {}) =>
    write(join(movies, path), clip(c));
  const episode = (path: string, c: Clip = {}) =>
    write(join(tv, path), clip({ minutes: 47, ...c }));

  /** Waits for the scan or commit under way, then reads the plan. */
  async function settled() {
    await app.app.adoption.wait();
    return (await call("GET", "/adoption")).body;
  }
  async function scan() {
    expect((await call("POST", "/adoption/scan", {})).status).toBe(202);
    return settled();
  }
  const rows = async (query = ""): Promise<any[]> =>
    (await call("GET", `/adoption/rows${query}`)).body.items;
  const rowOf = async (entry: string, query = "") =>
    (await rows(query)).find((r) => r.entry.endsWith(entry));
  async function commit(monitor?: string) {
    const { revision } = (await call("GET", "/adoption")).body;
    expect(
      (await call("POST", "/adoption/commit", { revision, monitor })).status,
    ).toBe(202);
    return settled();
  }
  const titles = async (): Promise<any[]> =>
    (await call("GET", "/titles")).body.items;

  return {
    ...app,
    call,
    movies,
    tv,
    movie,
    episode,
    settled,
    scan,
    rows,
    rowOf,
    commit,
    titles,
    tmdb,
    tvdb,
  };
}
