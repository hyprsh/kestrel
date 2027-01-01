// Free up space's qualifiers (kind:, watched:, size:, here:, unplayed:, released:, goes:, sort:) and what a parsed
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

/** The order a filter asks for: "size", "here", "played", "released" or "name"; null for the suggested one. */
export const sortOf = (q: Query): string | null =>
  valuesOf(q, "sort")?.[0]?.split("-")[0] ?? null;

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

const byName = (a: Proposal, b: Proposal) =>
  collator.compare(a.title, b.title) || (a.season ?? 0) - (b.season ?? 0);

/** What a sort compares. Never played is the longest ago; null, a release date nobody knows, goes last either way. */
const sortValue: Record<string, (p: Proposal) => number | null> = {
  size: (p) => p.size,
  here: (p) => time(p.arrived_at),
  played: (p) => time(p.last_played_at) ?? 0,
  // A day, not an instant: it begins at midnight here, as the ages are counted.
  released: (p) => time(p.released_on && `${p.released_on}T00:00`),
};

/** Each name folded once, however often the filter changes. */
const folded = new WeakMap<Proposal, FoldedText>();
function nameOf(p: Proposal): FoldedText {
  let name = folded.get(p);
  if (!name) folded.set(p, (name = foldText(p.title)));
  return name;
}

/** The suggestions a filter keeps, in its order; ties keep the suggested one. */
export function filterSpace(
  proposals: readonly Proposal[],
  q: Query,
  now: number,
): Proposal[] {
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
  keepOlder("here", sortValue.here!);
  keepOlder("unplayed", sortValue.played!);
  // One whose release date nobody knows is not said to be old.
  keepOlder("released", sortValue.released!);
  if (text.s) tests.push((p) => matchFolded(text, [nameOf(p)]));

  const kept = proposals.filter((p) => tests.every((test) => test(p)));
  const [key, way] = (valuesOf(q, "sort")?.[0] ?? "").split("-");
  const sign = way === "desc" ? -1 : 1;
  if (key === "name") return kept.sort((a, b) => sign * byName(a, b));
  const value = sortValue[key!];
  if (!value) return kept;
  return kept
    .map((p) => ({ p, at: value(p) }))
    .sort((a, b) =>
      a.at === null || b.at === null
        ? Number(a.at === null) - Number(b.at === null)
        : sign * (a.at - b.at),
    )
    .map(({ p }) => p);
}
