import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  bridgeLookup,
  tvdbIdOf,
  type BridgedDetails,
} from "../../src/metadata/bridge.ts";
import { Tmdb } from "../../src/metadata/tmdb.ts";
import {
  Tvdb,
  type TvdbCandidate,
  type TvdbProvider,
} from "../../src/metadata/tvdb.ts";
import { fakeTmdb, fakeTvdb, tmdbKey, tvdbKey, stopFakes } from "./fake.ts";

afterEach(stopFakes);

function setup() {
  const tmdb = new Tmdb({ key: () => tmdbKey, baseUrl: fakeTmdb().apiBase });
  const tvdb = new Tvdb({ key: () => tvdbKey, baseUrl: fakeTvdb().apiBase });
  return { tmdb, tvdb };
}

const details = (over: Partial<BridgedDetails>): BridgedDetails => ({
  tvdbId: null,
  imdbId: null,
  title: "",
  originalTitle: "",
  year: null,
  country: null,
  ...over,
});

const down = () => Promise.reject(new Error("TheTVDB is down"));

/** A TheTVDB with no IMDb links whose title search finds `hits`, for any query or for `query` only. */
const searching = (hits: TvdbCandidate[], query?: string): TvdbProvider =>
  ({
    seriesByImdb: async () => null,
    searchSeries: async (asked: string) =>
      !query || asked === query ? hits : [],
  }) as unknown as TvdbProvider;

const daughter = details({
  title: "The Wrong Daughter",
  originalTitle: "Die falsche Tochter",
  year: 2026,
  country: "DE",
});
const hit = (over: Partial<TvdbCandidate>): TvdbCandidate => ({
  id: 485709,
  name: "Die falsche Tochter",
  aliases: [],
  year: 2026,
  country: "deu",
  ...over,
});

test("finds the id from TMDB's own, then by IMDb id, without searching titles", async () => {
  const { tmdb, tvdb } = setup();
  const searchless = {
    seriesByImdb: tvdb.seriesByImdb.bind(tvdb),
    searchSeries: down,
  } as unknown as TvdbProvider;
  expect(
    await tvdbIdOf(
      searchless,
      details({ tvdbId: 81189, title: "Breaking Bad", year: 2008 }),
    ),
  ).toBe(81189);
  expect(await tvdbIdOf(searchless, await tmdb.series(7001))).toBe(300001);
  expect(await tvdbIdOf(tvdb, details({}))).toBeNull();
});

describe("a title search never guesses", () => {
  test.each<[string, TvdbCandidate[], Partial<BridgedDetails>, number | null]>([
    [
      "the same name, year and country",
      [
        hit({ id: 401234, name: "Die Tochter", year: 2019 }),
        hit({ name: "Die Falsche Tochter!" }),
      ],
      {},
      485709,
    ],
    [
      "TMDB's English name",
      [hit({ id: 1, name: "the wrong daughter", country: null })],
      {},
      1,
    ],
    [
      "a TheTVDB alias or translation",
      [
        hit({
          id: 2,
          name: "Ina",
          aliases: ["Die falsche Tochter"],
          year: 2025,
        }),
      ],
      {},
      2,
    ],
    ["a country only one side names", [hit({})], { country: null }, 485709],
    ["the same series twice", [hit({}), hit({})], {}, 485709],
    ["two series of the name", [hit({}), hit({ id: 3, year: 2027 })], {}, null],
    ["a year two off", [hit({ year: 2024 })], {}, null],
    ["no year on TheTVDB", [hit({ year: null })], {}, null],
    ["no year on TMDB", [hit({})], { year: null }, null],
    ["another country", [hit({ country: "aut" })], {}, null],
    ["another name", [hit({ name: "Die falsche Tochter 2" })], {}, null],
    ["no hits", [], {}, null],
  ])("%s", async (_, hits, over, want) => {
    expect(await tvdbIdOf(searching(hits), { ...daughter, ...over })).toBe(
      want,
    );
  });

  test("asks by TMDB's name when the original name finds nothing", async () => {
    expect(
      await tvdbIdOf(
        searching([hit({ name: "The Wrong Daughter" })], "The Wrong Daughter"),
        daughter,
      ),
    ).toBe(485709);
  });

  test("an outage is an error, not a missing series", async () => {
    const tvdb = { searchSeries: down } as unknown as TvdbProvider;
    await expect(tvdbIdOf(tvdb, daughter)).rejects.toThrow("down");
  });
});

test("a lookup bridges every series and says why one has no id", async () => {
  const { tmdb, tvdb } = setup();
  const bridged = await bridgeLookup(
    tmdb,
    tvdb,
    [1396, 7001, 9001, 424242, 342798],
  );
  expect(bridged.get(1396)).toEqual({ tvdbId: 81189, reason: null });
  expect(bridged.get(7001)).toEqual({ tvdbId: 300001, reason: null });
  expect(bridged.get(342798)).toEqual({ tvdbId: 485709, reason: null });
  expect(bridged.get(9001)).toEqual({ tvdbId: null, reason: "not_on_tvdb" });
  expect(bridged.get(424242)).toEqual({ tvdbId: null, reason: "not_on_tvdb" }); // vanished from TMDB
});

test("a TheTVDB outage greys a result out instead of failing the lookup", async () => {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const { tmdb } = setup();
  const bridged = await bridgeLookup(
    tmdb,
    { seriesByImdb: down, searchSeries: down } as unknown as TvdbProvider,
    [7001, 342798],
  );
  expect(bridged.get(7001)).toEqual({
    tvdbId: null,
    reason: "tvdb_unavailable",
  });
  expect(bridged.get(342798)).toEqual({
    tvdbId: null,
    reason: "tvdb_unavailable",
  });
  warn.mockRestore();
});

test("a TMDB failure fails the lookup", async () => {
  const tmdb = new Tmdb({ key: () => "wrong", baseUrl: fakeTmdb().apiBase });
  await expect(bridgeLookup(tmdb, setup().tvdb, [1396])).rejects.toMatchObject({
    code: "auth",
  });
});
