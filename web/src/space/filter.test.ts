import { expect, test } from "bun:test";
import type { Proposal } from "../api/space";
import { parseQuery } from "../filter/query";
import { filterSpace, spaceQualifiers } from "./filter";

const now = Date.parse("2030-01-01T00:00:00Z");
const gb = 1024 ** 3;
const proposal = (title: string, over: Partial<Proposal>): Proposal => ({
  title_id: title.charCodeAt(0),
  season: null,
  copy: null,
  title,
  year: null,
  watched: "never",
  size: gb,
  files: 1,
  last_played_at: null,
  arrived_at: "2029-10-01T00:00:00Z",
  released_on: null,
  after_first: false,
  ...over,
});

const list = [
  proposal("Harbour", {
    size: 60 * gb,
    arrived_at: "2024-01-01T00:00:00Z",
    released_on: "2010-05-01",
  }),
  proposal("Arrivals", {
    size: 10 * gb,
    watched: "all",
    last_played_at: "2029-05-01T00:00:00Z",
    arrived_at: "2027-01-01T00:00:00Z",
  }),
  proposal("Lantern", {
    season: 10,
    after_first: true,
    size: 30 * gb,
    watched: "partly",
    last_played_at: "2026-01-01T00:00:00Z",
    released_on: "2028-06-01",
  }),
  proposal("Lantern", {
    season: 2,
    copy: "uhd",
    size: 5 * gb,
    released_on: "2022-06-01",
  }),
];

const kept = (query: string) =>
  filterSpace(list, parseQuery(query, spaceQualifiers), now).flatMap((e) =>
    e.items.map((p) => p.title + (p.season ?? "")),
  );

// The seasons of a Series stay together, in their order.
const all = ["Harbour", "Lantern2", "Lantern10", "Arrivals"];

test.each([
  ["", all],
  ["kind:movie", ["Harbour", "Arrivals"]],
  ["kind:series", ["Lantern2", "Lantern10"]],
  ["watched:partly,all", ["Lantern10", "Arrivals"]],
  ["size:10gb", ["Harbour", "Lantern10", "Arrivals"]],
  ["size:50gb", ["Harbour"]],
  ["here:6m", ["Harbour", "Arrivals"]],
  ["here:5y", ["Harbour"]],
  // Never played is the longest ago.
  ["unplayed:6m", all],
  ["unplayed:1y", ["Harbour", "Lantern2", "Lantern10"]],
  // An unknown release date is not old.
  ["released:1y", ["Harbour", "Lantern2", "Lantern10"]],
  ["released:5y", ["Harbour", "Lantern2"]],
  ["goes:uhd", ["Lantern2"]],
  ["goes:whole", ["Harbour", "Lantern10", "Arrivals"]],
  ["season:later", ["Lantern10"]],
  ["lantern", ["Lantern2", "Lantern10"]],
  ["lantern watched:never unplayed:5y", ["Lantern2"]],
])("%p keeps %p", (query, expected) => {
  expect(kept(query)).toEqual(expected);
});

test("six months before August 31 is the end of February", () => {
  const march = proposal("Harbour", { arrived_at: "2027-03-02T12:00:00Z" });
  const q = parseQuery("here:6m", spaceQualifiers);
  const at = (day: string) =>
    filterSpace([march], q, Date.parse(`${day}T12:00:00Z`)).length;
  expect([at("2027-08-31"), at("2027-09-03")]).toEqual([0, 1]);
});

const harbour = ["Harbour"];
const arrivals = ["Arrivals"];
const lantern = ["Lantern2", "Lantern10"];

test.each([
  // A Series weighs what its seasons do together.
  ["size-desc", [harbour, lantern, arrivals]],
  ["size-asc", [arrivals, lantern, harbour]],
  ["here-asc", [harbour, arrivals, lantern]],
  // It was played when any of its seasons last was.
  ["played-asc", [harbour, lantern, arrivals]],
  ["played-desc", [arrivals, lantern, harbour]],
  // By release it stands where the first of its seasons would; unknown goes last either way.
  ["released-asc", [harbour, lantern, arrivals]],
  ["released-desc", [lantern, harbour, arrivals]],
  ["name-asc", [arrivals, harbour, lantern]],
  ["name-desc", [lantern, harbour, arrivals]],
])("sort:%p orders %p", (sort, expected) => {
  const before = [...list];
  expect(kept(`sort:${sort}`)).toEqual(expected.flat());
  expect(list).toEqual(before);
});

test("a Series counts only the seasons the filter keeps", () => {
  const of = (query: string) =>
    filterSpace(list, parseQuery(query, spaceQualifiers), now).find(
      (e) => e.series,
    )!;
  expect(of("").size).toBe(35 * gb);
  expect(of("size:10gb").size).toBe(30 * gb);
  // Without its larger season it takes less room than Arrivals.
  expect(kept("watched:never,all sort:size-desc")).toEqual([
    "Harbour",
    "Arrivals",
    "Lantern2",
  ]);
});
