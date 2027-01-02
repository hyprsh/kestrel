// Free up space's qualifiers (kind:, watched:, size:, here:, unplayed:, released:, goes:, season:, sort:) and what a parsed
// filter keeps of the suggestions, and in which order. The grammar is filter/query.ts's (parseQuery); all of it runs
// in the SPA.
import type { Proposal } from "../api/space";
import { kindQualifier, type Facet } from "../filter/qualifiers";
import { valuesOf, type Query } from "../filter/query";
import { foldText, matchFolded, type FoldedText } from "../fuzzy";

const sizes = [10, 25, 50, 100];

/** How long something has been so, in months. */
const ages = {
  "6m": { months: 6, text: "6 months" },
  "1y": { months: 12, text: "1 year" },
  "2y": { months: 24, text: "2 years" },
  "5y": { months: 60, text: "5 years" },
};

/** A filter by age; its labels name it in full, because a chip shows nothing else. */
const ageQualifier = (
  name: string,
  label: string,
  help: string,
  words: (age: string) => string,
): Facet => ({
  name,
  label,
  help,
  steps: true,
  values: Object.keys(ages),
  options: Object.fromEntries(
    Object.entries(ages).map(([v, { text }]) => [v, { label: words(text) }]),
  ),
});

/** The `sort:` values; no term is the server's order: what is large and long unwatched first. */
const sorts: Record<string, string> = {
  "size-desc": "Largest",
  "size-asc": "Smallest",
  "here-asc": "Longest on the server",
  "here-desc": "Shortest on the server",
  "played-asc": "Played longest ago",
  "played-desc": "Played most recently",
  "released-asc": "Oldest release",
  "released-desc": "Newest release",
  "name-asc": "Name A–Z",
  "name-desc": "Name Z–A",
};

export const spaceQualifiers: Facet[] = [
  kindQualifier(),
  {
    name: "watched",
    label: "Watched",
    help: "Never, partly or all of it",
    values: ["never", "partly", "all"],
    options: {
      never: { label: "Never watched" },
      partly: { label: "Partly watched" },
      all: { label: "All watched" },
    },
  },
  {
    name: "size",
    label: "Size",
    help: "What deleting it frees, at least",
    steps: true,
    values: sizes.map((n) => `${n}gb`),
    options: Object.fromEntries(
      sizes.map((n) => [`${n}gb`, { label: `At least ${n} GB` }]),
    ),
  },
  ageQualifier(
    "here",
    "On the server",
    "On the server for longer than that",
    (age) => `Here over ${age}`,
  ),
  ageQualifier(
    "unplayed",
    "Last played",
    "Not played for longer than that, or never",
    (age) => `Not played for ${age}`,
  ),
  ageQualifier(
    "released",
    "Released",
    "Released longer ago than that",
    (age) => `Released over ${age} ago`,
  ),
  {
    name: "goes",
    label: "What goes",
    help: "The whole Movie or season, or only its HD or its 4K Version",
    values: ["whole", "hd", "uhd"],
    options: {
      whole: { label: "Whole Movie or season" },
      hd: { label: "Only the HD Version" },
      uhd: { label: "Only the 4K Version" },
    },
  },
  {
    name: "season",
    label: "Seasons",
    help: "Only seasons after season 1, where all of season 1 is there and stays",
    values: ["later"],
    options: { later: { label: "All but season 1" } },
  },
  {
    name: "sort",
    label: "Sort",
    single: "Suggested first",
    help: "Order the list: size, here, played, released or name, with -asc or -desc",
    values: Object.keys(sorts),
    options: Object.fromEntries(
      Object.entries(sorts).map(([v, label]) => [v, { label }]),
    ),
  },
];

/** Whether only the seasons after season 1 are listed: what is deleted then can come back. */
export const allButFirst = (q: Query) => !!valuesOf(q, "season")?.length;

/** The order a filter asks for: "size", "here", "played", "released" or "name", null for the suggested one, and which way round. */
export function sortOf(q: Query): { sort: string | null; desc: boolean } {
  const [sort, way] = (valuesOf(q, "sort")?.[0] ?? "").split("-");
  return { sort: sort || null, desc: way === "desc" };
}

/** The instant `months` before `now`, on the month's last day where it has no such day. */
function before(now: number, months: number): number {
  const at = new Date(now);
  const day = at.getDate();
  at.setMonth(at.getMonth() - months);
  if (at.getDate() !== day) at.setDate(0);
  return at.getTime();
}

const time = (date: string | null) => (date === null ? null : Date.parse(date));

const collator = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});

/** One row of the list: a Movie, or a Series with those of its seasons that the filter keeps. */
export interface Entry {
  title_id: number;
  title: string;
  year: number | null;
  /** Whether it is a Series. One is never told from a Movie by how many items it has. */
  series: boolean;
  /** In the order of the seasons. */
  items: Proposal[];
  size: number;
}

const byName = (a: Entry, b: Entry) => collator.compare(a.title, b.title);

const day = 24 * 60 * 60 * 1000;
/** As the server weighs a suggestion: its size times the days nobody watched it. */
const weight = (p: Proposal, now: number) =>
  p.size *
  Math.max(1, (now - Date.parse(p.last_played_at ?? p.arrived_at)) / day);

/** The last play of any of them; null without one. */
export const lastPlayed = ({ items }: Entry): string | null =>
  items.reduce<string | null>(
    (last, { last_played_at: at }) =>
      at !== null && (last === null || Date.parse(at) > Date.parse(last))
        ? at
        : last,
    null,
  );

/**
 * What a sort compares; null, a release date nobody knows, goes last either way. A Series weighs what its seasons do
 * together. It was played when any of them last was, and never played is the longest ago. By the other dates it stands
 * where the first of its seasons would.
 */
const sortValue: Record<string, (e: Entry, desc: boolean) => number | null> = {
  size: (e) => e.size,
  here: (e, desc) => time(standsBy(e, "arrived_at", desc)),
  played: (e) => time(lastPlayed(e)) ?? 0,
  released: (e, desc) => midnight(standsBy(e, "released_on", desc)),
};

// A day, not an instant: it begins at midnight here, as the ages are counted.
const midnight = (date: string | null) => time(date && `${date}T00:00`);

/** The date an entry stands by in a sort: the first of its seasons' in that order. Null when none is known. */
export function standsBy(
  { items }: Entry,
  of: "arrived_at" | "released_on",
  desc: boolean,
): string | null {
  const known = items.flatMap((p) => p[of] ?? []).sort();
  return (desc ? known.at(-1) : known[0]) ?? null;
}

/** Each name folded once, however often the filter changes. */
const folded = new WeakMap<Proposal, FoldedText>();
function nameOf(p: Proposal): FoldedText {
  let name = folded.get(p);
  if (!name) folded.set(p, (name = foldText(p.title)));
  return name;
}

/** The suggestions a filter keeps, the seasons of a Series together, in its order; ties keep the suggested one. */
export function filterSpace(
  proposals: readonly Proposal[],
  q: Query,
  now: number,
): Entry[] {
  const text = foldText(q.text);
  const tests: ((p: Proposal) => boolean)[] = [];
  /** Keeps what has one of a qualifier's values. */
  const keep = (name: string, has: (p: Proposal, value: string) => boolean) => {
    for (const { values } of q.terms.filter((t) => t.name === name))
      tests.push((p) => values.some((v) => has(p, v)));
  };
  /** Keeps what happened longer ago than one of a qualifier's ages. */
  const keepOlder = (name: string, at: (p: Proposal) => number | null) => {
    const limits = Object.fromEntries(
      Object.entries(ages).map(([v, { months }]) => [v, before(now, months)]),
    );
    keep(name, (p, v) => {
      const then = at(p);
      return then !== null && then < limits[v]!;
    });
  };
  keep("kind", (p, v) => (v === "movie") === (p.season === null));
  keep("watched", (p, v) => p.watched === v);
  keep("size", (p, v) => p.size >= Number.parseInt(v) * 1024 ** 3);
  keep("goes", (p, v) => (p.copy ?? "whole") === v);
  keep("season", (p) => p.after_first);
  keepOlder("here", (p) => time(p.arrived_at));
  keepOlder("unplayed", (p) => time(p.last_played_at) ?? 0);
  // One whose release date nobody knows is not said to be old.
  keepOlder("released", (p) => midnight(p.released_on));
  if (text.s) tests.push((p) => matchFolded(text, [nameOf(p)]));

  const kept = entriesOf(
    proposals.filter((p) => tests.every((t) => t(p))),
    now,
  );
  const { sort, desc } = sortOf(q);
  const sign = desc ? -1 : 1;
  if (sort === "name") return kept.sort((a, b) => sign * byName(a, b));
  const value = sortValue[sort ?? ""];
  if (!value) return kept;
  return kept
    .map((e) => ({ e, at: value(e, desc) }))
    .sort((a, b) =>
      a.at === null || b.at === null
        ? Number(a.at === null) - Number(b.at === null)
        : sign * (a.at - b.at),
    )
    .map(({ e }) => e);
}

/** One entry per Title, in the suggested order: what is large and long unwatched, all its seasons together, first. */
function entriesOf(kept: Proposal[], now: number): Entry[] {
  const entries = new Map<number, Entry & { weight: number }>();
  for (const p of kept) {
    const { title_id, title, year, season } = p;
    let e = entries.get(title_id);
    if (!e) {
      const series = season !== null;
      e = { title_id, title, year, series, items: [], size: 0, weight: 0 };
      entries.set(title_id, e);
    }
    e.items.push(p);
    e.size += p.size;
    e.weight += weight(p, now);
  }
  for (const { items } of entries.values())
    items.sort((a, b) => (a.season ?? 0) - (b.season ?? 0));
  return [...entries.values()].sort((a, b) => b.weight - a.weight);
}
