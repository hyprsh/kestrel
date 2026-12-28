import { afterEach, expect, test } from "bun:test";
import { seriesIn, Tvdb, type TvdbOptions } from "../../src/metadata/tvdb.ts";
import { fakeTvdb, listen, tvdbKey, stopFakes } from "./fake.ts";

afterEach(stopFakes);

function setup(key = tvdbKey, options: Partial<TvdbOptions> = {}) {
  const fake = fakeTvdb();
  return {
    fake,
    tvdb: new Tvdb({ key: () => key, baseUrl: fake.apiBase, ...options }),
  };
}

test("a series in aired order, across pages", async () => {
  const { fake, tvdb } = setup();
  const series = await tvdb.series(81189);
  expect(series).toMatchObject({
    id: 81189,
    name: "Breaking Bad",
    status: "ended",
    network: "AMC",
    airTime: "21:00",
    airTimezone: "America/New_York",
  });
  expect(series.aliases).toHaveLength(2);
  expect(series.aliases[0]).toBe("Breaking Bad - Total verhext");
  expect(series.episodes).toHaveLength(8);
  expect(series.episodes[0]).toMatchObject({
    id: 900001,
    season: 0,
    number: 1,
    name: "Good Cop Bad Cop",
    aired: "2009-02-17",
  });
  expect(series.episodes[1]!.overview).toBe("A chemistry teacher cooks.");
  expect(series.episodes[6]!.aired).toBeNull();
  expect(fake.requests).toEqual([
    "POST /v4/login",
    "GET /v4/series/81189/extended?short=true",
    "GET /v4/series/81189/episodes/official?page=0",
    "GET /v4/series/81189/episodes/official?page=1",
  ]);
});

test("no air time without a known network country", async () => {
  const series = await setup().tvdb.series(300001);
  expect(series).toMatchObject({ airTime: null, airTimezone: null });
});

test("logs in once, also for calls at the same time", async () => {
  const { fake, tvdb } = setup();
  await Promise.all([tvdb.series(300001), tvdb.series(300001)]);
  await tvdb.series(300001);
  expect(fake.state.logins).toBe(1);
  expect(fake.state.apiKeys).toEqual([tvdbKey]);
});

test("logs in again when the token is refused, once for all waiting calls", async () => {
  const { fake, tvdb } = setup();
  await tvdb.series(300001);
  fake.expireTokens();
  await Promise.all([tvdb.series(300001), tvdb.series(300001)]);
  expect(fake.state.logins).toBe(2);
});

test("logs in again when the token is old", async () => {
  let now = Date.now();
  const { fake, tvdb } = setup(tvdbKey, { now: () => now });
  await tvdb.series(300001);
  now += 26 * 24 * 60 * 60 * 1000;
  await tvdb.series(300001);
  expect(fake.state.logins).toBe(2);
});

test("errors", async () => {
  await expect(setup("wrong").tvdb.series(81189)).rejects.toMatchObject({
    code: "auth",
  });
  await expect(setup("").tvdb.series(81189)).rejects.toMatchObject({
    code: "auth",
  });
  await expect(setup().tvdb.series(424242)).rejects.toMatchObject({
    code: "not_found",
  });
});

test("resolves an IMDb id to a series", async () => {
  const { tvdb } = setup();
  expect(await tvdb.seriesByImdb("tt7777777")).toBe(300001);
  expect(await tvdb.seriesByImdb("tt0000000")).toBeNull();
});

test("searches series by title", async () => {
  const { fake, tvdb } = setup();
  const hits = await tvdb.searchSeries("Die falsche Tochter");
  expect(hits).toHaveLength(2);
  expect(hits[0]).toMatchObject({
    id: 485709,
    name: "Die falsche Tochter",
    year: 2026,
    country: "deu",
  });
  expect(hits[0]!.aliases).toContain("Falsche Tochter");
  expect(hits[0]!.aliases).toContain("The Wrong Daughter");
  expect(fake.requests.at(-1)).toBe(
    "GET /v4/search?query=Die+falsche+Tochter&type=series",
  );
  expect(await tvdb.searchSeries("Nothing Like It")).toEqual([]);
});

test("updates follow the pages", async () => {
  const { fake, tvdb } = setup();
  const ids = await tvdb.updates(new Date(1_789_000_000_000));
  expect(ids).toHaveLength(3);
  expect([ids[0], ids[2]]).toEqual([81189, 5001]);
  expect(
    fake.requests.some(
      (r) =>
        r.includes("/v4/updates?") &&
        r.includes("since=1789000000") &&
        r.includes("type=series"),
    ),
  ).toBe(true);
});

test("episode titles in the Primary Language, the original standing in", async () => {
  const { tvdb } = setup();
  const german = await seriesIn(tvdb, 81189, "de");
  const translated = await tvdb.episodeNames(81189, "de");
  expect(translated.size).toBeGreaterThan(0);
  for (const e of german.episodes)
    expect(e.primaryName).toBe(translated.get(e.id) ?? e.name);
});

test("a series already in the Primary Language asks for no translation", async () => {
  const { fake, tvdb } = setup();
  const series = await seriesIn(tvdb, 81189, "en");
  expect(series.episodes.every((e) => e.primaryName === e.name)).toBe(true);
  expect(fake.requests.some((r) => r.includes("/official/"))).toBe(false);
});

test("a translation TheTVDB does not have leaves the original title", async () => {
  const series = await seriesIn(setup().tvdb, 300001, "fr");
  expect(series.episodes.every((e) => e.primaryName === e.name)).toBe(true);
});

test("translations that cannot be fetched fail nothing else", async () => {
  const { fake, tvdb } = setup();
  fake.state.translationsDown = true;
  const series = await seriesIn(tvdb, 81189, "de");
  expect(series.episodes).toHaveLength(8);
  expect(series.episodes.every((e) => e.primaryName === null)).toBe(true);
});

test("an answer without the record is unavailable, not an empty series", async () => {
  const answering = (data: unknown) =>
    new Tvdb({
      key: () => "k",
      baseUrl: listen(() =>
        Response.json({ data: { token: "t", ...(data as object) } }),
      ),
    });
  await expect(answering({}).series(1)).rejects.toMatchObject({
    code: "unavailable",
  });
  await expect(
    answering({ id: 1, episodes: "none" }).series(1),
  ).rejects.toMatchObject({ code: "unavailable" });
});

test("the caller's abort ends the wait for a login", async () => {
  const tvdb = new Tvdb({
    key: () => "k",
    baseUrl: listen(() => new Promise<Response>(() => {})),
  });
  await expect(
    tvdb.searchSeries("q", AbortSignal.timeout(50)),
  ).rejects.toMatchObject({ name: "TimeoutError" });
});
