import { describe, expect, test } from "bun:test";
import {
  airsAt,
  coverageOf,
  isLongMissing,
  monitors,
  releasedOf,
  seriesState,
  stateAt,
  summariseSeasons,
  type Unit,
} from "../../src/library/rules.ts";

const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const now = at("2026-06-15");
const unit = (u: Partial<Unit> = {}): Unit => ({
  monitored: true,
  hasFile: false,
  released: at("2026-06-01"),
  addedAt: at("2026-01-01"),
  ...u,
});

describe("states", () => {
  test("a file fills, and only a monitored released Unit is Wanted, since the later of release and adding", () => {
    expect(stateAt(unit({ hasFile: true, monitored: false }), now)).toEqual({
      state: "filled",
      since: null,
    });
    expect(stateAt(unit({ monitored: false }), now).state).toBe("unmonitored");
    expect(stateAt(unit({ released: null }), now).state).toBe("unreleased");
    expect(stateAt(unit({ released: now + 1 }), now).state).toBe("unreleased");
    expect(stateAt(unit(), now)).toEqual({
      state: "wanted",
      since: at("2026-06-01"),
    });
    expect(stateAt(unit({ addedAt: at("2026-06-10") }), now)).toEqual({
      state: "wanted",
      since: at("2026-06-10"),
    });
  });

  test("Long Missing counts from the release, not the adding", () => {
    expect(
      isLongMissing(unit({ released: at("2020-01-01"), addedAt: now }), now),
    ).toBe(true);
    expect(isLongMissing(unit(), now)).toBe(false);
  });

  test("a Series Version is Wanted, else Filled, else Unreleased, else Unmonitored", () => {
    const held = unit({ hasFile: true });
    const later = unit({ released: now + 1 });
    const off = unit({ monitored: false });
    expect(seriesState([held, unit(), later], now)).toEqual({
      state: "wanted",
      since: at("2026-06-01"),
    });
    expect(seriesState([held, later], now).state).toBe("filled");
    expect(seriesState([off, later], now).state).toBe("unreleased");
    expect(seriesState([off], now).state).toBe("unmonitored");
  });

  test("coverage leaves Specials out of the totals but not out of Wanted", () => {
    const units = [
      unit({ hasFile: true }),
      unit({ grabbing: true }),
      unit({ monitored: false }),
      unit({ special: true }),
      unit({ special: true, hasFile: true }),
    ];
    expect(coverageOf(units, 7, now)).toEqual({
      episodes: 2,
      filled: 1,
      wanted: 2,
      long_missing: 0,
      unmonitored: 1,
      downloading: 1,
      downloading_long_missing: 0,
      size: 7,
    });
  });
});

describe("when an episode is released", () => {
  const clock = { time: "21:00", timezone: "America/New_York" };
  const e = (
    id: number,
    season: number,
    number: number,
    airDate: string | null,
    placeholderAt: number | null = null,
  ) => ({ id, season, number, airDate, placeholderAt });

  test("at its air time in the network zone, else the start of the day", () => {
    expect(airsAt(clock, "2026-06-01")).toBe(
      Date.parse("2026-06-02T01:00:00Z"),
    );
    expect(airsAt(clock, "2026-01-01")).toBe(
      Date.parse("2026-01-02T02:00:00Z"),
    );
    expect(
      airsAt({ time: "21:00", timezone: "Nowhere/Else" }, "2026-06-01"),
    ).toBe(at("2026-06-01"));
    expect(airsAt({ time: null, timezone: null }, "2026-06-01")).toBe(
      at("2026-06-01"),
    );
  });

  test("an undated one once a later regular episode is out; a file releases its own", () => {
    const none = { time: null, timezone: null };
    const episodes = [
      e(1, 1, 1, null),
      e(2, 1, 2, "2026-02-01"),
      e(3, 1, 3, "2099-01-01"),
      e(4, 0, 1, null),
      e(5, 2, 1, null, at("2026-03-01")),
    ];
    expect(
      releasedOf(episodes, new Map([[3, at("2026-04-01")]]), none),
    ).toEqual(
      new Map([
        [1, at("2026-02-01")],
        [2, at("2026-02-01")],
        [3, at("2026-04-01")],
        [5, at("2026-03-01")],
      ]),
    );
  });
});

test("monitoring modes, with the Specials and new-season switches", () => {
  const on = { newSeasons: true, specials: false };
  expect(monitors("all", on, 1, "2000-01-01", now)).toBe(true);
  expect(monitors("all", on, 0, "2000-01-01", now)).toBe(false);
  expect(monitors("all", { ...on, specials: true }, 0, null, now)).toBe(true);
  expect(monitors("future", on, 1, "2026-06-15", now)).toBe(true);
  expect(monitors("future", on, 1, "2026-06-14", now)).toBe(false);
  expect(monitors("future", on, 1, null, now)).toBe(true);
  expect(monitors("none", on, 1, null, now)).toBe(false);
  expect(
    monitors("all", { ...on, newSeasons: false }, 2, null, now, true),
  ).toBe(false);
});

test("the add panel summarises the seasons", () => {
  const summary = summariseSeasons(
    [
      { season: 1, aired: "2020-01-01" },
      { season: 2, aired: "2099-01-01" },
      { season: 0, aired: "2000-01-01" },
      { season: 1, aired: null },
    ],
    now,
  );
  expect(summary).toMatchObject({
    first_aired: "2020-01-01",
    last_aired: "2020-01-01",
    latest_season: 1,
  });
  expect(summary.seasons.map((s) => [s.number, s.episodes])).toEqual([
    [0, 1],
    [1, 2],
    [2, 1],
  ]);
});
