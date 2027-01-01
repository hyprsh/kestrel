// The Library's qualifiers (kind:, is:, resolution:, profile:, sort:) and what a parsed filter keeps
// of GET /titles. The grammar is filter/query.ts's (parseQuery); all of it runs in the SPA. The state
// tabs above the list are `is:` written for you: a tab sets the one `is:` term, All takes it out.
import type { TitleRow } from "../api/queries";
import { foldText, matchFolded, type FoldedText } from "../fuzzy";
import {
  parseQuery,
  withoutTerm,
  withValue,
  type Query,
  type Term,
} from "../filter/query";
import {
  kindQualifier,
  resolutionQualifier,
  type Facet,
} from "../filter/qualifiers";
import { slotVersions } from "./slots";
import { shownState } from "../ui/slotState";
import { parseCode, splitCode } from "./episodeCode";

/** A Profile as the filter needs it: Versions name it by key, people by name. */
type Profile = { key: string; name: string };

const states = [
  "wanted",
  "filled",
  "downloading",
  "unmonitored",
  "not_out_yet",
] as const;

/** Old links: `is:unreleased` is now `is:not_out_yet`. */
const stateAliases: Record<string, string> = { unreleased: "not_out_yet" };

/** The state of a Version (the API's word) that an `is:` value names: Not out yet is `unreleased` there. */
const versionState = (v: string) =>
  (stateAliases[v] ?? v) === "not_out_yet" ? "unreleased" : v;

/** A Profile as the menu offers it: its name, and a line saying what it takes. */
type ProfileChoice = { name: string; description?: string };

/** How the list can be ordered, each way round. A bare key (`sort:name`) runs its `first` way. */
const sortKeys = {
  added: { first: "desc", asc: "Oldest added", desc: "Newest added" },
  name: { first: "asc", asc: "Name A–Z", desc: "Name Z–A" },
  year: { first: "desc", asc: "Oldest year", desc: "Newest year" },
  size: { first: "desc", asc: "Smallest", desc: "Largest" },
  wanted_since: {
    first: "asc",
    asc: "Wanted longest",
    desc: "Wanted shortest",
  },
} as const;

type SortKey = keyof typeof sortKeys;
type Sort = { key: SortKey; dir: "asc" | "desc" };

/** The `sort:` values the menu offers; no term is Added, newest first. Wanted longest keeps its old value, `wanted_since`, so bookmarks still work. */
const sortValues = [
  "added-asc",
  "name-asc",
  "name-desc",
  "year-desc",
  "year-asc",
  "size-desc",
  "size-asc",
  "wanted_since",
  "wanted_since-desc",
] as const;

/** A `sort:` value as a key and a direction; no value is the default, Added, newest first. */
function sortOf(value: string | undefined): Sort {
  const [key, dir] = (value ?? "").split("-");
  if (!(key in sortKeys)) return { key: "added", dir: "desc" };
  const k = key as SortKey;
  return {
    key: k,
    dir: dir === "asc" || dir === "desc" ? dir : sortKeys[k].first,
  };
}

/** The words for an order, as the Sort menu and the phone's count line say it. */
const sortLabel = (s: Sort) => sortKeys[s.key][s.dir];

/** The order a parsed filter asks for. */
const sortOfQuery = (q: Query): Sort =>
  sortOf(q.terms.find((t) => t.name === "sort")?.values[0]);

/** The Library's qualifiers, given the Profiles to offer. `is:` has no menu: the state tabs set it. */
export function libraryQualifiers(
  profiles: readonly ProfileChoice[],
  /** Whether Music is on; it is not offered while it is off. */
  music = false,
): Facet[] {
  return [
    {
      ...kindQualifier(true),
      label: "Kind",
      help: music
        ? "Movies, Series, YouTube channels or albums"
        : "Movies, Series or YouTube channels",
      values: ["movie", "series", "youtube", ...(music ? ["music"] : [])],
      options: {
        movie: { label: "Movies" },
        series: { label: "Series" },
        youtube: { label: "YouTube" },
        ...(music && { music: { label: "Music" } }),
      },
    },
    {
      name: "is",
      help: "Titles with a Version in that state, or Long Missing",
      values: [...states, "long_missing", ...Object.keys(stateAliases)],
      excludable: true,
      options: {
        wanted: {
          label: "Wanted",
          description: "No file, or one that no longer fits its Profile",
        },
        filled: { label: "Filled", description: "Has a file" },
        downloading: {
          label: "Downloading",
          description: "A Grab is on its way",
        },
        unmonitored: {
          label: "Not monitored",
          description: "Not searched for",
        },
        not_out_yet: {
          label: "Not out yet",
          description: "Release or air date still to come",
        },
        long_missing: {
          label: "Long Missing",
          description: "Wanted for more than 90 days",
        },
      },
    },
    resolutionQualifier({
      label: "Version",
      help: "Titles with an HD or a 4K Version",
      excludable: true,
    }),
    {
      name: "profile",
      label: "Profile",
      help: "Titles with a Version under that Profile, by name; quote names with spaces",
      suggestions: profiles.map((p) => p.name),
      excludable: true,
      options: Object.fromEntries(
        profiles.map((p) => [p.name, { description: p.description }]),
      ),
    },
    {
      name: "sort",
      label: "Sort",
      single: sortLabel(sortOf(undefined)),
      help: "Order the list: added, name, year, size or wanted_since (the longest Wanted first), with -asc or -desc to turn it round",
      values: sortValues,
      options: Object.fromEntries(
        sortValues.map((v) => [v, { label: sortLabel(sortOf(v)) }]),
      ),
    },
  ];
}

/** The states the Filter menu offers (and a phone's rows), in order: each is an `is:` value, All is none. */
export const stateTabs = [
  { value: "all", label: "All" },
  { value: "wanted", label: "Wanted" },
  { value: "long_missing", label: "Long Missing" },
  { value: "downloading", label: "Downloading" },
  { value: "not_out_yet", label: "Not out yet" },
  { value: "unmonitored", label: "Not monitored" },
] as const;

export type StateTab = (typeof stateTabs)[number]["value"];

/** The tab a query is on: All without an `is:` term, a tab for one `is:` term of its value, none ('') for anything else. */
export function tabOf(q: Query): StateTab | "" {
  const is = q.terms.filter((t) => t.name === "is");
  if (is.length === 0) return "all";
  const [t] = is;
  if (is.length > 1 || t.excluded || t.values.length !== 1) return "";
  return (
    stateTabs.find(
      (s) => s.value === (stateAliases[t.values[0]] ?? t.values[0]),
    )?.value ?? ""
  );
}

/** The query on another tab: every `is:` term goes, and a tab other than All adds its own. Other terms and text stay. */
export function withTab(
  text: string,
  tab: StateTab,
  qualifiers: readonly Facet[],
): string {
  let out = text;
  for (;;) {
    const i = parseQuery(out, qualifiers).terms.reduce(
      (last, t, j) => (t.name === "is" ? j : last),
      -1,
    );
    if (i < 0) break;
    out = withoutTerm(out, i, qualifiers);
  }
  return tab === "all" ? out : withValue(out, "is", tab, qualifiers);
}

/** The tabs over the posters: everything, one kind, or what is Wanted. The Filter menu has the other states. */
export const segments = [
  { value: "all", label: "All" },
  { value: "movie", label: "Movies" },
  { value: "series", label: "Series" },
  { value: "youtube", label: "YouTube" },
  { value: "music", label: "Music" },
  { value: "wanted", label: "Wanted" },
] as const;

export type Segment = (typeof segments)[number]["value"];

/** The segments that are a `kind:` term. */
const kinds = ["movie", "series", "youtube", "music"] as const;

/** The segment a query is on, "" for a filter none of them stands for. */
export function segmentOf(q: Query): Segment | "" {
  const kind = q.terms.filter((t) => t.name === "kind");
  if (kind.length === 0) {
    const tab = tabOf(q);
    return tab === "all" || tab === "wanted" ? tab : "";
  }
  const [t] = kind;
  if (kind.length > 1 || t.excluded || t.values.length !== 1) return "";
  if (q.terms.some((x) => x.name === "is")) return "";
  return kinds.find((k) => k === t.values[0]) ?? "";
}

/** The term a segment writes, "" for All. */
export const segmentTerm = (segment: Segment | "") =>
  segment === "wanted"
    ? "is:wanted"
    : kinds.some((k) => k === segment)
      ? `kind:${segment}`
      : "";

/** The query on another segment: every `kind:` and `is:` term goes, and the segment adds its own. */
export function withSegment(
  text: string,
  segment: Segment,
  qualifiers: readonly Facet[],
): string {
  let out = withTab(text, "all", qualifiers);
  for (;;) {
    const i = parseQuery(out, qualifiers).terms.findIndex(
      (t) => t.name === "kind",
    );
    if (i < 0) break;
    out = withoutTerm(out, i, qualifiers);
  }
  const term = segmentTerm(segment);
  // In front, so a phone's field can leave it out and keep what is typed as it is typed.
  return [term, out.trim()].filter(Boolean).join(" ");
}

/** Whether a Title has one value of a qualifier. A `profile:` value is a name or a key, in any case. `grabbing` holds the Titles with a Grab on its way. */
function has(
  r: TitleRow,
  name: string,
  v: string,
  profiles: readonly Profile[],
  grabbing: ReadonlySet<number>,
): boolean {
  switch (name) {
    case "kind":
      return r.kind === v;
    case "is": {
      if (v === "downloading" && grabbing.has(r.id)) return true;
      if (v === "unmonitored") return !r.monitored; // the Title's flag, whatever its files say
      const slots = slotVersions(r);
      if (v === "long_missing") {
        for (let i = 0; i < slots.length; i++)
          if (slots[i].long_missing) return true;
        return false;
      }
      const want = versionState(v);
      for (let i = 0; i < slots.length; i++)
        if (shownState(slots[i].state, r.monitored) === want) return true;
      return false;
    }
    case "resolution":
      return (v === "hd" || v === "uhd") && r.versions[v] !== null;
    case "profile": {
      const lower = v.toLowerCase();
      const slots = slotVersions(r);
      for (let i = 0; i < slots.length; i++) {
        const key = slots[i].profile_key;
        if (key.toLowerCase() === lower) return true;
        for (let j = 0; j < profiles.length; j++)
          if (
            profiles[j].key === key &&
            profiles[j].name.toLowerCase() === lower
          )
            return true;
      }
      return false;
    }
  }
  return true;
}

/** Whether a Title matches one term: any of its values, or none of them when excluded. */
function test(
  r: TitleRow,
  t: Term,
  profiles: readonly Profile[],
  grabbing: ReadonlySet<number>,
): boolean {
  const any = t.values.some((v) => has(r, t.name, v, profiles, grabbing));
  return t.excluded ? !any : any;
}

/** Titles without the value (no year, not Wanted) go last whichever way the list runs. */
function nullsLast<T>(
  a: T | null,
  b: T | null,
  cmp: (a: T, b: T) => number,
): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return cmp(a, b);
}

const collator = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});
const cmpAscii = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function comparer({ key, dir }: Sort): (a: TitleRow, b: TitleRow) => number {
  const sign = dir === "asc" ? 1 : -1;
  switch (key) {
    case "name":
      return (a, b) => sign * collator.compare(a.title, b.title);
    case "year":
      return (a, b) => nullsLast(a.year, b.year, (x, y) => sign * (x - y));
    case "size":
      return (a, b) => sign * (a.size - b.size);
    case "wanted_since":
      return (a, b) =>
        nullsLast(
          a.wanted_since,
          b.wanted_since,
          (x, y) => sign * cmpAscii(x, y),
        );
    case "added":
      return (a, b) => sign * cmpAscii(a.added_at, b.added_at);
  }
}

/**
 * The name part of the filter's free text: "harbour s2e5" looks for "harbour" (the code, which finds an episode or season,
 * is not part of a Title's name). A bare code names no Series, so it matches nothing (null), and the list does not fill
 * with every Series' S01E01.
 */
function nameOf(text: string): string | null {
  if (parseCode(text)) return null;
  return splitCode(text)?.name ?? text;
}

/** Each row's names folded once, however often the filter changes: the rows are new objects only when `/titles` is fetched again. */
const foldedNames = new WeakMap<TitleRow, FoldedText[]>();
function namesOf(r: TitleRow): FoldedText[] {
  let f = foldedNames.get(r);
  if (!f) {
    f =
      r.primary_title === r.title
        ? [foldText(r.title)]
        : [foldText(r.title), foldText(r.primary_title)];
    foldedNames.set(r, f);
  }
  return f;
}

/**
 * Whether a row's names match `text`, remembered for the rows and text of the last call: the list and the tab counts filter the
 * same rows by the same text one after the other, and a name that does not match costs a typo search.
 */
let lastNamed: {
  rows: readonly TitleRow[];
  text: string;
  matches: Map<TitleRow, boolean>;
} | null = null;
function namesMatching(
  rows: readonly TitleRow[],
  text: string,
): (r: TitleRow) => boolean {
  if (text === "") return () => true;
  if (!lastNamed || lastNamed.rows !== rows || lastNamed.text !== text)
    lastNamed = { rows, text, matches: new Map() };
  const { matches } = lastNamed;
  const folded = foldText(text);
  if (folded.s === "") return () => true;
  return (r) => {
    let m = matches.get(r);
    if (m === undefined) matches.set(r, (m = matchFolded(folded, namesOf(r))));
    return m;
  };
}

/**
 * The Titles a parsed filter keeps, in the order it asks for: every term must match, and `sort:` orders rather than filters.
 * `grabbing` holds the Titles with a Grab on its way, which `is:downloading` keeps. Ties keep the Library's order, newest first.
 */
export function filterLibrary(
  rows: readonly TitleRow[],
  q: Query,
  profiles: readonly Profile[],
  grabbing: ReadonlySet<number> = new Set(),
): TitleRow[] {
  const filters = q.terms.filter((t) => t.name !== "sort");
  const text = nameOf(q.text);
  if (text === null) return [];
  const named = namesMatching(rows, text);
  const kept = rows.filter(
    (r) => filters.every((t) => test(r, t, profiles, grabbing)) && named(r),
  );
  const sort = sortOfQuery(q);
  // The Library comes newest first: the default order needs no sort, and keeps a Title added in the same second where it was.
  return sort.key === "added" && sort.dir === "desc"
    ? kept
    : kept.sort(comparer(sort));
}

/**
 * How many Titles each state tab would show: the filter's other terms and its text apply, its `is:` terms do not,
 * so a count says what a click on its tab leaves.
 */
export function tabCounts(
  rows: readonly TitleRow[],
  q: Query,
  profiles: readonly Profile[],
  grabbing: ReadonlySet<number>,
): Record<StateTab, number> {
  const base = filterLibrary(
    rows,
    {
      ...q,
      terms: q.terms.filter((t) => t.name !== "is" && t.name !== "sort"),
    },
    profiles,
    grabbing,
  );
  let wanted = 0;
  let long_missing = 0;
  let downloading = 0;
  let not_out_yet = 0;
  let unmonitored = 0;
  for (let i = 0; i < base.length; i++) {
    const r = base[i];
    if (!r.monitored) unmonitored++;
    let hasW = false;
    let hasLM = false;
    let hasD = grabbing.has(r.id);
    let hasNOY = false;
    const slots = slotVersions(r);
    for (let j = 0; j < slots.length; j++) {
      const s = slots[j];
      if (s.long_missing) hasLM = true;
      const st = shownState(s.state, r.monitored);
      if (st === "wanted") hasW = true;
      else if (st === "downloading") hasD = true;
      else if (st === "unreleased") hasNOY = true;
    }
    if (hasW) wanted++;
    if (hasLM) long_missing++;
    if (hasD) downloading++;
    if (hasNOY) not_out_yet++;
  }
  return {
    all: base.length,
    wanted,
    long_missing,
    downloading,
    not_out_yet,
    unmonitored,
  };
}
