// The Library's rules, worked out from stored data whenever they are needed and never stored: when something counts as
// released, what state a Version is in, and what a monitoring mode monitors. Times are Unix milliseconds, days are
// `YYYY-MM-DD`.

export type SeriesMonitor = "all" | "future" | "none";
export type VersionState =
  "wanted" | "filled" | "downloading" | "unmonitored" | "unreleased";

/**
 * Whether a Series' Version of this resolution wants the episode: UHD can be left out episode by episode, and Free up
 * space can have dropped either.
 */
export const wants = (
  e: { monitored: number; uhd: number; dropped: "hd" | "uhd" | null },
  resolution: "hd" | "uhd",
): boolean =>
  e.monitored === 1 &&
  e.dropped !== resolution &&
  (resolution === "hd" || e.uhd === 1);

/** How long a Version stays Wanted before it is Long Missing. */
export const longMissingMs = 90 * 24 * 60 * 60 * 1000;

/** One thing a Version can hold or lack: a Movie, or one episode of a Series. */
export interface Unit {
  monitored: boolean;
  hasFile: boolean;
  /** When it came out, null while unknown or not yet. */
  released: number | null;
  addedAt: number;
  /** A Grab in flight covers it. */
  grabbing?: boolean;
  /** An episode of season 0. Episode totals leave Specials out; a monitored one still counts as Wanted. */
  special?: boolean;
}

/** A Unit's state, and for a Wanted one since when: the later of its release and the Version's adding. */
export function stateAt(
  u: Unit,
  now: number,
): { state: VersionState; since: number | null } {
  if (u.hasFile) return { state: "filled", since: null };
  if (!u.monitored) return { state: "unmonitored", since: null };
  if (u.released === null || u.released > now)
    return { state: "unreleased", since: null };
  return { state: "wanted", since: Math.max(u.addedAt, u.released) };
}

/** Counted from the release, not from the adding: a Title added long after it came out is Long Missing at once. */
export const isLongMissing = (u: Unit, now: number) =>
  stateAt(u, now).state === "wanted" && now - u.released! > longMissingMs;

/** A Series Version's state: Wanted if any episode is, else Filled if it holds a file, else whether something is to air. */
export function seriesState(
  units: Unit[],
  now: number,
): { state: VersionState; since: number | null } {
  let since: number | null = null;
  let held = false;
  let unreleased = false;
  for (const u of units) {
    held ||= u.hasFile;
    const s = stateAt(u, now);
    if (s.state === "wanted") since = Math.min(since ?? s.since!, s.since!);
    else unreleased ||= s.state === "unreleased";
  }
  if (since !== null) return { state: "wanted", since };
  return {
    state: held ? "filled" : unreleased ? "unreleased" : "unmonitored",
    since: null,
  };
}

/**
 * How far a Series Version is filled. `filled`, `downloading`, `long_missing` less `downloading_long_missing`, the rest
 * of `wanted` and `unmonitored` are disjoint and add up to the released regular episodes and the Wanted Specials.
 */
export function coverageOf(units: Unit[], size: number, now: number) {
  const c = {
    episodes: 0,
    filled: 0,
    wanted: 0,
    long_missing: 0,
    unmonitored: 0,
    downloading: 0,
    downloading_long_missing: 0,
    size,
  };
  for (const u of units) {
    const { state } = stateAt(u, now);
    if (state === "filled" && !u.special) {
      c.filled++;
      c.episodes++;
    } else if (state === "wanted") {
      c.wanted++;
      if (!u.special) c.episodes++;
      const long = isLongMissing(u, now);
      if (long) c.long_missing++;
      if (u.grabbing) {
        c.downloading++;
        if (long) c.downloading_long_missing++;
      }
    } else if (
      state === "unmonitored" &&
      !u.special &&
      u.released !== null &&
      u.released <= now
    ) {
      c.unmonitored++;
    }
  }
  return c;
}

/** A Series Version's regular episodes: those holding a file, and those that have aired or hold one. */
export function episodeTotals(
  units: Unit[],
  now: number,
): { have: number; aired: number } {
  let have = 0;
  let aired = 0;
  for (const u of units) {
    if (u.special) continue;
    if (u.hasFile) have++;
    if (u.hasFile || (u.released !== null && u.released <= now)) aired++;
  }
  return { have, aired };
}

export const dayStart = (day: string): number => Date.parse(`${day}T00:00:00Z`);
export const dayOf = (at: number): string =>
  new Date(at).toISOString().slice(0, 10);

/** The time of day a Series' episodes air at, in its network's zone. Without both, an episode airs at its day's start. */
export interface AirClock {
  time: string | null;
  timezone: string | null;
}

export function airsAt(clock: AirClock, day: string): number {
  if (clock.time && clock.timezone && /^\d\d:\d\d$/.test(clock.time)) {
    try {
      return Temporal.PlainDateTime.from(
        `${day}T${clock.time}`,
      ).toZonedDateTime(clock.timezone).epochMilliseconds;
    } catch {
      // A zone or time that cannot be read counts as none.
    }
  }
  return dayStart(day);
}

export interface AiredEpisode {
  id: number;
  season: number;
  number: number;
  airDate: string | null;
  placeholderAt: number | null;
}

const earliest = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b);

/**
 * When each episode of one Series counts as released. One with an air date is released at it, a Placeholder Episode when
 * it was made. One with neither is released once a later regular episode is out. A file releases its episode at its
 * import when that came first: it proves the episode is out. `filed` holds each episode's earliest import.
 */
export function releasedOf(
  episodes: AiredEpisode[],
  filed: Map<number, number>,
  clock: AirClock,
): Map<number, number> {
  const order = episodes.toSorted(
    (a, b) => a.season - b.season || a.number - b.number,
  );
  const out = new Map<number, number>();
  let later: number | null = null; // the earliest moment an episode after this one was out
  for (let i = order.length - 1; i >= 0; i--) {
    const e = order[i]!;
    const aired = e.airDate ? airsAt(clock, e.airDate) : null;
    const own: number | null =
      e.placeholderAt ?? aired ?? (e.season > 0 ? later : null);
    const file = filed.get(e.id) ?? null;
    const released = earliest(own, file);
    if (released !== null) out.set(e.id, released);
    if (e.season > 0)
      later = earliest(later, earliest(earliest(aired, e.placeholderAt), file));
  }
  return out;
}

/**
 * Whether the mode monitors an episode applied now. Specials follow it only when the Series' switch is on, and a season
 * the Series did not have only when new seasons are. An episode airing today counts as future: days carry no time.
 */
export function monitors(
  mode: SeriesMonitor,
  options: { newSeasons: boolean; specials: boolean },
  season: number,
  airDate: string | null,
  now: number,
  newSeason = false,
): boolean {
  if (newSeason && !options.newSeasons) return false;
  if (season === 0 && !options.specials) return false;
  return (
    mode === "all" ||
    (mode === "future" && (airDate === null || airDate >= dayOf(now)))
  );
}

/** The seasons of a provider's episodes, as the add panel lists them, Specials first. */
export function summariseSeasons(
  episodes: { season: number; aired: string | null }[],
  now: number,
) {
  const today = dayOf(now);
  const seasons = new Map<
    number,
    {
      number: number;
      episodes: number;
      first_aired: string | null;
      last_aired: string | null;
    }
  >();
  let first: string | null = null;
  let last: string | null = null;
  let latest: number | null = null;
  for (const { season, aired } of episodes) {
    const s = seasons.get(season) ?? {
      number: season,
      episodes: 0,
      first_aired: null,
      last_aired: null,
    };
    seasons.set(season, s);
    s.episodes++;
    if (!aired) continue;
    if (!s.first_aired || aired < s.first_aired) s.first_aired = aired;
    if (!s.last_aired || aired > s.last_aired) s.last_aired = aired;
    if (season === 0) continue;
    if (!first || aired < first) first = aired;
    if (aired > today) continue;
    if (!last || aired > last) last = aired;
    latest = Math.max(latest ?? season, season);
  }
  return {
    first_aired: first,
    last_aired: last,
    latest_season: latest,
    seasons: [...seasons.values()].sort((a, b) => a.number - b.number),
  };
}

/** Where a provider lists two episodes at one place, the one with the lower id is kept, so every refresh keeps the same. */
export function oncePerPlace<
  E extends { id: number; season: number; number: number },
>(episodes: E[]): E[] {
  const places = new Map<string, E>();
  for (const e of episodes.toSorted((a, b) => a.id - b.id))
    if (!places.has(`${e.season}:${e.number}`))
      places.set(`${e.season}:${e.number}`, e);
  return [...places.values()].sort(
    (a, b) => a.season - b.season || a.number - b.number,
  );
}

/** How far past the last episode TheTVDB lists in a season a Placeholder Episode may be added. */
export const placeholderLimit = 2;

/**
 * Whether the episodes a Release names that the Series lacks may get Placeholder Episodes. `not_listed`: one is in a
 * season TheTVDB lists but does not qualify, which a Grab by hand may override. `season_not_listed`: nothing overrides.
 */
export type Unlisted = "qualifies" | "not_listed" | "season_not_listed";

/**
 * The episodes of `season`, among `numbers`, that the Series has neither listed nor as Placeholder Episodes, and whether
 * they all qualify for one: the season is listed and monitored, the mode monitors a new episode of it, and the number is
 * past the season's last listed one by at most the limit. TheTVDB is only behind after its last episode, so a gap below
 * it does not qualify.
 */
export function unlistedOf(
  series: {
    mode: SeriesMonitor;
    specials: boolean;
    seasons: { number: number; monitored: boolean }[];
  },
  episodes: { season: number; number: number; placeholder: boolean }[],
  season: number,
  numbers: number[],
  now: number,
): { numbers: number[]; why: Unlisted } {
  const inSeason = episodes.filter((e) => e.season === season);
  const listed = inSeason.filter((e) => !e.placeholder).map((e) => e.number);
  const last = Math.max(0, ...listed);
  const monitored =
    series.seasons.some((s) => s.number === season && s.monitored) &&
    monitors(
      series.mode,
      { newSeasons: true, specials: series.specials },
      season,
      null,
      now,
    );
  const missing = [...new Set(numbers)].filter(
    (n) => !inSeason.some((e) => e.number === n),
  );
  let why: Unlisted = "qualifies";
  if (missing.length && !listed.length) why = "season_not_listed";
  else if (
    missing.some((n) => !monitored || n <= last || n > last + placeholderLimit)
  )
    why = "not_listed";
  return { numbers: missing, why };
}
