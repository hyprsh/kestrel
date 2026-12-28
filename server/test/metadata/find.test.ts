import { afterEach, expect, test } from "bun:test";
import { find } from "../../src/metadata/find.ts";
import { fold } from "../../src/metadata/fold.ts";
import { Tmdb } from "../../src/metadata/tmdb.ts";
import { fakeTmdb, tmdbKey, stopFakes } from "./fake.ts";

afterEach(stopFakes);

function setup() {
  const fake = fakeTmdb();
  const tmdb = new Tmdb({ key: () => tmdbKey, baseUrl: fake.apiBase });
  const ids = async (query: string) =>
    (await find(tmdb, query)).results.map((r) => r.tmdbId);
  const asked = () =>
    fake.requests.map((r) =>
      new URL(r, "http://fake").searchParams.get("query"),
    );
  return { tmdb, ids, asked };
}

test("ranks the titles that match the query first", async () => {
  // TMDB lists Dune: Part Two first; both Movies named just Dune match better, in TMDB's order.
  expect(await setup().ids("dune")).toEqual([438631, 841, 693134, 1290938]);
});

test("falls back to the query without its trailing year and ranks by it", async () => {
  const { ids, asked } = setup();
  expect((await ids("Dune 1984")).slice(0, 2)).toEqual([841, 438631]);
  expect((await ids("dune (2021)"))[0]).toBe(438631);
  expect(asked()).toEqual(["Dune 1984", "dune", "dune (2021)", "dune"]);
});

test("searches a year that is part of a title", async () => {
  const { ids, asked } = setup();
  expect(await ids("Blade Runner 2049")).toEqual([335984, 78]);
  expect(asked()).toEqual(["Blade Runner 2049"]);
  expect(await ids("blade runner 1982")).toEqual([78, 335984]);
});

test("names the best result when it differs a lot from the query", async () => {
  const { tmdb } = setup();
  expect((await find(tmdb, "jurrasic prak")).didYouMean).toBe("Jurassic Park");
  for (const query of [
    "jurassic park",
    "Jurassic",
    "paddington",
    "dune 2021",
    "padington",
    "casablanca",
  ]) {
    expect((await find(tmdb, query)).didYouMean).toBeNull();
  }
});

test("asks once more with a folded query when TMDB finds nothing", async () => {
  const { tmdb, asked } = setup();
  expect((await find(tmdb, "Amélie!")).results.map((r) => r.title)).toEqual([
    "Amelie",
  ]);
  expect((await find(tmdb, "Casablanca")).results).toEqual([]);
  expect((await find(tmdb, "Casa-Blanca")).results).toEqual([]);
  // One retry at most, and none when folding changes nothing but case.
  expect(asked()).toEqual([
    "Amélie!",
    "amelie",
    "Casablanca",
    "Casa-Blanca",
    "casa blanca",
  ]);
});

test("keeps only what the caller wants", async () => {
  const { results } = await find(
    setup().tmdb,
    "paddington",
    (r) => r.kind === "series",
  );
  expect(results.map((r) => r.tmdbId)).toEqual([61814]);
});

test("folding", () => {
  expect(fold("Amélie & the Spider-Man's")).toBe("amelie and the spider mans");
});
