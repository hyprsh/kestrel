import { expect, test } from "bun:test";
import type { Proposal } from "../api/space";
import { parseQuery } from "../filter/query";
import { filterSpace, spaceQualifiers } from "./filter";

const now = Date.parse("2030-01-01T00:00:00Z");
const gb = 1024 ** 3;
const proposal = (title: string, over: Partial<Proposal>): Proposal => ({
  title_id: 1,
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
  filterSpace(list, parseQuery(query, spaceQualifiers), now).map(
    (p) => p.title + (p.season ?? ""),
  );

const all = ["Harbour", "Arrivals", "Lantern10", "Lantern2"];

test.each([
  ["", all],
  ["kind:movie", ["Harbour", "Arrivals"]],
  ["kind:series", ["Lantern10", "Lantern2"]],
  ["watched:partly,all", ["Arrivals", "Lantern10"]],
  ["size:10gb", ["Harbour", "Arrivals", "Lantern10"]],
  ["size:50gb", ["Harbour"]],
  ["here:6m", ["Harbour", "Arrivals"]],
  ["here:5y", ["Harbour"]],
  // Never played is the longest ago.
  ["unplayed:6m", all],
  ["unplayed:1y", ["Harbour", "Lantern10", "Lantern2"]],
  // An unknown release date is not old.
  ["released:1y", ["Harbour", "Lantern10", "Lantern2"]],
  ["released:5y", ["Harbour", "Lantern2"]],
  ["goes:uhd", ["Lantern2"]],
  ["goes:whole", ["Harbour", "Arrivals", "Lantern10"]],
  ["lantern", ["Lantern10", "Lantern2"]],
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

test.each([
  ["size-desc", ["Harbour", "Lantern10", "Arrivals", "Lantern2"]],
  ["size-asc", ["Lantern2", "Arrivals", "Lantern10", "Harbour"]],
  ["here-asc", ["Harbour", "Arrivals", "Lantern10", "Lantern2"]],
  ["played-asc", ["Harbour", "Lantern2", "Lantern10", "Arrivals"]],
  ["played-desc", ["Arrivals", "Lantern10", "Harbour", "Lantern2"]],
  // Unknown goes last either way.
  ["released-asc", ["Harbour", "Lantern2", "Lantern10", "Arrivals"]],
  ["released-desc", ["Lantern10", "Lantern2", "Harbour", "Arrivals"]],
  ["name-asc", ["Arrivals", "Harbour", "Lantern2", "Lantern10"]],
  ["name-desc", ["Lantern10", "Lantern2", "Harbour", "Arrivals"]],
])("sort:%p orders %p", (sort, expected) => {
  expect(kept(`sort:${sort}`)).toEqual(expected);
  expect(list.map((p) => p.title + (p.season ?? ""))).toEqual(all);
});
