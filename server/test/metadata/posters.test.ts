import { afterEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Posters } from "../../src/metadata/posters.ts";
import { fakeTmdb, listen, stopFakes } from "./fake.ts";

afterEach(stopFakes);

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function configDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kestrel-posters-"));
  dirs.push(dir);
  return dir;
}

const day = 24 * 60 * 60 * 1000;

/** A poster cache over an image server that can be made to fail, with a clock the test moves. */
function rig() {
  const state = { hits: 0, fail: false, now: Date.now() };
  const imageBase = listen((request) => {
    state.hits++;
    return state.fail
      ? new Response("down", { status: 500 })
      : new Response(`bytes of ${new URL(request.url).pathname}`);
  });
  const dir = configDir();
  const posters = new Posters({
    configDir: dir,
    imageBase,
    now: () => state.now,
  });
  const files = () => readdirSync(join(dir, "cache", "posters")).sort();
  return {
    state,
    dir,
    posters,
    files,
    age: (days: number) => void (state.now += days * day),
  };
}

test("a poster is cached under the config dir and fetched once", async () => {
  const fake = fakeTmdb();
  const dir = configDir();
  const posters = new Posters({ configDir: dir, imageBase: fake.imageBase });
  expect(await posters.cached("movie", 116149)).toBeNull();
  const path = await posters.ensure("movie", 116149, "/pyF.jpg");
  expect(path).toBe(join(dir, "cache", "posters", "movie-116149.jpg"));
  expect(readFileSync(path!, "utf8")).toBe("poster-bytes");
  expect(await posters.cached("movie", 116149)).toBe(path);
  await posters.ensure("movie", 116149, "/pyF.jpg");
  expect(fake.requests).toEqual(["/t/p/w342/pyF.jpg"]);
});

test("a Title without a poster has none and asks for nothing", async () => {
  const { state, posters } = rig();
  expect(await posters.ensure("movie", 77, null)).toBeNull();
  expect(state.hits).toBe(0);
});

test("a poster past 30 days is downloaded again", async () => {
  const { state, posters, age } = rig();
  await posters.ensure("movie", 1, "/a.jpg");
  age(29);
  await posters.ensure("movie", 1, "/a.jpg");
  expect(state.hits).toBe(1);
  age(2);
  await posters.ensure("movie", 1, "/a.jpg");
  expect(state.hits).toBe(2);
  age(29);
  await posters.ensure("movie", 1, "/a.jpg");
  expect(state.hits).toBe(2);
});

test("a changed poster path is downloaded again", async () => {
  const { state, posters } = rig();
  await posters.ensure("movie", 1, "/old.jpg");
  const path = await posters.ensure("movie", 1, "/new.jpg");
  expect(readFileSync(path!, "utf8")).toEndWith("/new.jpg");
  await posters.ensure("movie", 1, "/new.jpg");
  expect(state.hits).toBe(2);
});

test("a stale poster is served when the download fails, until it is six months old", async () => {
  const { state, posters, age } = rig();
  const path = await posters.ensure("movie", 1, "/a.jpg");
  state.fail = true;
  age(60);
  expect(await posters.ensure("movie", 1, "/a.jpg")).toBe(path);
  expect(await posters.cached("movie", 1)).toBe(path);
  age(130);
  await expect(posters.ensure("movie", 1, "/a.jpg")).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(await posters.cached("movie", 1)).toBeNull();
});

test("the sweep removes posters past six months and no others", async () => {
  const { posters, files, age } = rig();
  await posters.ensure("movie", 1, "/a.jpg");
  age(100);
  await posters.ensure("series", 2, "/b.jpg");
  age(100);
  await posters.sweep();
  expect(await posters.cached("series", 2)).not.toBeNull();
  expect(files().filter((f) => f.startsWith("movie-1"))).toEqual([]);
});

test("remove deletes a Title's poster and no other", async () => {
  const { posters, files } = rig();
  await posters.ensure("movie", 1, "/a.jpg");
  await posters.ensure("series", 1, "/b.jpg");
  await posters.remove("movie", 1);
  expect(files()).toEqual(["series-1.jpg", "series-1.src"]);
});

test("a poster that cannot be stored leaves no source file", async () => {
  const { dir, posters, files } = rig();
  // A non-empty directory where the image goes makes the final rename fail.
  mkdirSync(join(dir, "cache", "posters", "movie-1.jpg", "in the way"), {
    recursive: true,
  });
  await posters.ensure("movie", 1, "/a.jpg").catch(() => {});
  expect(existsSync(join(dir, "cache", "posters", "movie-1.src"))).toBe(false);
  expect(files()).toEqual(["movie-1.jpg"]);
});
