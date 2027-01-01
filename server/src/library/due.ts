// When a Version is next searched. `search_state` has a row per Movie Version and per season of a Series Version;
// what is Wanted is worked out from stored data here, as everywhere.
import type { Store } from "../db/store.ts";
import { releasedOn } from "../metadata/release-dates.ts";
import { type Trigger, triggerNow } from "../history/trigger.ts";
import type { ReleaseDate } from "../metadata/types.ts";
import type { Profiles } from "../profiles/service.ts";
import {
  clockOf,
  episodeColumns,
  type EpisodeRecord,
  holdings,
  movieReleased,
  type TitleRecord,
  type VersionRecord,
} from "./records.ts";
import {
  longMissingMs,
  releasedOf,
  stateAt,
  type Unit,
  wants,
} from "./rules.ts";

const day = 24 * 60 * 60 * 1000;
/** How long a Filled Version waits between Upgrade searches. */
export const upgradeEveryMs = 30 * day;
/** How often a Long Missing Version is searched, forever. */
const longMissingEveryMs = 30 * day;
/** How often a Movie with no release date anywhere is searched. */
const datelessEveryMs = 7 * day;
/** When a search that could not finish is tried again; it doubles with each in a row. */
export const retryAfterMs = 15 * 60_000;
/** A Version that became Wanted this long after its content came out goes the slow way from the start. */
const oldAfterMs = 30 * day;

/**
 * When a Wanted row searched at `searched` is searched next. `recency` is how recently its content came out, `since`
 * when it became Wanted. Recent: after one, three and seven days, then weekly, then every 30 days once Long Missing.
 * Old: once more a day later, then every 30 days. It never gives up.
 */
export function nextMissing(
  recency: number,
  since: number,
  searched: number,
): number {
  if (since - recency > oldAfterMs)
    return searched - since < day ? since + day : searched + longMissingEveryMs;
  for (const after of [day, 3 * day, 7 * day])
    if (searched - since < after) return since + after;
  return (
    searched +
    (searched - recency <= longMissingMs ? 7 * day : longMissingEveryMs)
  );
}

/** Since when a row's units are Wanted, the latest of them; null when none is. */
function wantedSince(units: Unit[], at: number): number | null {
  let since: number | null = null;
  for (const u of units) {
    const unit = stateAt(u, at);
    if (unit.state === "wanted") since = Math.max(since ?? 0, unit.since!);
  }
  return since;
}

/** When a row is next searched, null for never. A Wanted episode that aired after the last search restarts the early cadence. */
function dueAt({
  state,
  since,
  dateless,
}: {
  state: Pick<State, "next_missing_at" | "last_missing_at">;
  since: number | null;
  dateless: boolean;
}): number | null {
  if ((since === null && !dateless) || state.next_missing_at === null)
    return null;
  if (
    since !== null &&
    state.last_missing_at !== null &&
    since > state.last_missing_at
  )
    return Math.min(state.next_missing_at, since + day);
  return state.next_missing_at;
}

/**
 * When a Version is next searched for what it is missing, from its `search_state` rows and its Units; a time that has
 * passed is due now. Any row that comes due searches for all the Version wants. Null when that is nothing: a Grab in
 * flight is fetching it, or only Specials are Wanted, which are never searched on their own.
 */
export function nextSearch(
  states: Pick<State, "season" | "next_missing_at" | "last_missing_at">[],
  units: (Unit & { season: number | null })[],
  at: number,
): number | null {
  if (
    !units.some(
      (u) => !u.special && !u.grabbing && stateAt(u, at).state === "wanted",
    )
  )
    return null;
  const times = states.flatMap(
    (state) =>
      dueAt({
        state,
        since: wantedSince(
          units.filter((u) => u.season === state.season),
          at,
        ),
        dateless: false,
      }) ?? [],
  );
  return times.length ? Math.min(...times) : null;
}

/** Who asked for a search that would not have been due yet, and with what. */
export interface Asked {
  trigger: Trigger;
  why: string;
}

export interface Due {
  versionId: number;
  titleId: number;
  /** Never searched: its search is the one on add, which the daily budget's 80 % stop does not hold back. */
  fresh: boolean;
  /** The Wanted episodes of a Series Version; 0 for a Movie, and left out of an Upgrade's. */
  episodes?: number;
  /** The seasons it is due for; left out of an Upgrade's. */
  seasons?: number[];
  /** Set when it is due because someone asked. */
  asked?: Asked;
}

interface State {
  id: number;
  version_id: number;
  season: number | null;
  next_missing_at: number | null;
  last_missing_at: number | null;
  next_upgrade_at: number | null;
  last_upgrade_at: number | null;
  fresh: number;
  missing_failures: number;
}

interface Row {
  state: State;
  titleId: number;
  /** Null when nothing is Wanted: for a season, when the latest of its Wanted episodes became so. */
  since: number | null;
  /** The season's Wanted episodes. */
  episodes?: number;
  /** A Movie with no release date anywhere that does not yet count as released. */
  dateless: boolean;
  recency: number;
  /** The Version as a whole is Filled, so it is up for Upgrades. */
  filled: boolean;
}

export function createDue({
  store: { db },
  profiles,
  now = Date.now,
}: {
  store: Store;
  profiles: Pick<Profiles, "region">;
  now?: () => number;
}) {
  /**
   * Who made a Version due, and the time that set. It counts only while a row is still due at that very time, so a
   * search made meanwhile ends it. Kept in memory: after a restart what still waits reads as the schedule's.
   */
  const askedFor = new Map<number, Asked & { at: number }>();

  /** Every row of the monitored Titles, or of one, with what the Version is like at `at`. */
  function rows(at: number, titleId?: number): Row[] {
    const where = titleId === undefined ? "" : " AND v.title_id = ?";
    const states = db
      .query<State & { title_id: number }, number[]>(
        `SELECT s.*, v.title_id FROM search_state s JOIN versions v ON v.id = s.version_id WHERE 1${where} ORDER BY s.id`,
      )
      .all(...(titleId === undefined ? [] : [titleId]));
    const country = profiles.region().release_date_country;
    const out: Row[] = [];
    for (const [id, own] of Map.groupBy(states, (s) => s.title_id)) {
      const title = db
        .query<TitleRecord, [number]>("SELECT * FROM titles WHERE id = ?")
        .get(id)!;
      const isSeries = title.kind === "series";
      if (!isSeries && title.monitored !== 1) continue;
      const versions = db
        .query<VersionRecord, [number]>(
          "SELECT * FROM versions WHERE title_id = ?",
        )
        .all(id);
      const dates = db
        .query<ReleaseDate, [number]>(
          "SELECT country, type, date, certification FROM title_release_dates WHERE title_id = ?",
        )
        .all(id);
      const episodes = isSeries
        ? db
            .query<EpisodeRecord, [number]>(
              `SELECT ${episodeColumns} FROM episodes WHERE title_id = ?`,
            )
            .all(id)
        : [];
      const { held, filed } = holdings(db, { titleId: id });
      const released = releasedOf(episodes, filed, clockOf(title));
      for (const version of versions) {
        if (title.dropped === version.resolution) continue;
        const states = own.filter((s) => s.version_id === version.id);
        if (!isSeries) {
          const released = movieReleased(dates, country, title.release_seen_at);
          const hasFile = !!db
            .query("SELECT 1 FROM files WHERE version_id = ? AND misfit = 0")
            .get(version.id);
          const { state, since } = stateAt(
            { monitored: true, hasFile, released, addedAt: version.added_at },
            at,
          );
          const dateless =
            state === "unreleased" &&
            !releasedOn(dates, country) &&
            (title.release_seen_at === null || title.release_seen_at > at);
          for (const s of states)
            out.push({
              state: s,
              titleId: id,
              since,
              dateless,
              recency: released ?? since ?? 0,
              filled: state === "filled",
            });
          continue;
        }
        const units: (Unit & { season: number })[] = episodes.map((e) => ({
          season: e.season,
          monitored: wants(e, version.resolution),
          hasFile: held.has(`${version.id}:${e.id}`),
          released: released.get(e.id) ?? null,
          addedAt: version.added_at,
        }));
        const wanted = units.some((u) => stateAt(u, at).state === "wanted");
        const filled = !wanted && units.some((u) => u.hasFile);
        for (const s of states) {
          const own = units.filter((u) => u.season === s.season);
          const since = wantedSince(own, at);
          let aired = 0;
          let episodes = 0;
          for (const u of own) {
            if (u.released !== null && u.released <= at)
              aired = Math.max(aired, u.released);
            if (stateAt(u, at).state === "wanted") episodes++;
          }
          out.push({
            state: s,
            titleId: id,
            since,
            episodes,
            dateless: false,
            recency: aired || since || 0,
            filled,
          });
        }
      }
    }
    return out;
  }

  /** The Versions due a search for what they are missing, the most recently released first. */
  function missing(at = now()): Due[] {
    const all = rows(at);
    const due = all.filter((r) => {
      const next = dueAt(r);
      return next !== null && next <= at;
    });
    // A search asks for all a Version wants, not only the seasons that came due.
    const wanted = Map.groupBy(
      all.filter((r) => r.since !== null),
      (r) => r.state.version_id,
    );
    const byVersion = Map.groupBy(due, (r) => r.state.version_id);
    for (const [versionId, { at }] of askedFor)
      if (
        !byVersion.get(versionId)?.some((r) => r.state.next_missing_at === at)
      )
        askedFor.delete(versionId);
    return [...byVersion]
      .map(([versionId, own]) => ({
        versionId,
        titleId: own[0]!.titleId,
        asked: askedFor.get(versionId),
        fresh: own.every(
          (r) => r.state.fresh === 1 && r.state.last_missing_at === null,
        ),
        recency: Math.max(...own.map((r) => r.recency)),
        episodes: (wanted.get(versionId) ?? []).reduce(
          (n, r) => n + (r.episodes ?? 0),
          0,
        ),
        seasons: (wanted.get(versionId) ?? []).flatMap((r) =>
          r.state.season === null ? [] : [r.state.season],
        ),
      }))
      .sort((a, b) => b.recency - a.recency)
      .map(({ recency: _, ...d }) => d);
  }

  /** The Filled Versions due an Upgrade search, the one searched longest ago first. */
  function upgrades(limit: number, at = now()): Due[] {
    const due = rows(at).filter(
      (r) =>
        r.filled &&
        r.state.next_upgrade_at !== null &&
        r.state.next_upgrade_at <= at,
    );
    return [...Map.groupBy(due, (r) => r.state.version_id)]
      .map(([versionId, own]) => ({
        versionId,
        titleId: own[0]!.titleId,
        fresh: false,
        last: Math.min(...own.map((r) => r.state.last_upgrade_at ?? 0)),
        next: Math.min(...own.map((r) => r.state.next_upgrade_at!)),
      }))
      .sort((a, b) => a.last - b.last || a.next - b.next)
      .slice(0, limit)
      .map(({ last: _, next: __, ...d }) => d);
  }

  /**
   * A Version was searched for what it is missing at `at`: each Wanted row (of the seasons given, else all) moves on. A
   * search that could not finish is tried again soon; a finished one also counts as the Version's Upgrade search.
   */
  function searchedMissing(
    versionId: number,
    titleId: number,
    at: number,
    failed: boolean,
    seasons?: number[],
  ): void {
    for (const r of rows(at, titleId)) {
      const { state } = r;
      if (
        state.version_id !== versionId ||
        (r.since === null && !r.dateless) ||
        (seasons && !seasons.includes(state.season!))
      )
        continue;
      let next = r.dateless
        ? at + datelessEveryMs
        : nextMissing(r.recency, r.since!, at);
      const failures = failed ? state.missing_failures + 1 : 0;
      if (failed)
        next = Math.min(
          next,
          at + retryAfterMs * 2 ** Math.min(failures - 1, 20),
        );
      db.query(
        "UPDATE search_state SET last_missing_at = ?, next_missing_at = ?, missing_failures = ?, fresh = 0 WHERE id = ?",
      ).run(at, next, failures, state.id);
      if (!failed)
        db.query(
          "UPDATE search_state SET next_upgrade_at = ? WHERE id = ?",
        ).run(at + upgradeEveryMs, state.id);
    }
  }

  function searchedUpgrade(
    versionId: number,
    at: number,
    failed: boolean,
  ): void {
    db.query(
      "UPDATE search_state SET last_upgrade_at = ?, next_upgrade_at = ? WHERE version_id = ?",
    ).run(at, at + (failed ? retryAfterMs : upgradeEveryMs), versionId);
  }

  /** Makes every Wanted row, of these Titles or of all, due now, and says which rows those are. */
  function makeDue(at: number, titleIds?: number[]): Row[] {
    const found = rows(at).filter(
      (r) => r.since !== null && (!titleIds || titleIds.includes(r.titleId)),
    );
    // One that waits already keeps its time, and with it who asked.
    for (const r of found)
      db.query(
        "UPDATE search_state SET next_missing_at = ?1 WHERE id = ?2 AND (next_missing_at IS NULL OR next_missing_at > ?1)",
      ).run(at, r.state.id);
    return found;
  }

  /** A search of all that is Wanted, of these Titles or of all, asked for now; how many Versions that is per Title. */
  function searchWanted(titleIds?: number[]): Map<number, number> {
    const at = now();
    const found = makeDue(at, titleIds);
    const trigger = triggerNow();
    const isDue = (r: Row) => (dueAt(r) ?? Infinity) <= at;
    if (trigger)
      for (const [versionId, own] of Map.groupBy(
        found,
        (r) => r.state.version_id,
      ))
        // Its search was due anyway.
        if (!own.some(isDue))
          askedFor.set(versionId, {
            at,
            trigger,
            why: titleIds
              ? "asked for: a bulk search"
              : "asked for: Search All Wanted",
          });
    return new Map(
      [...Map.groupBy(found, (r) => r.titleId)].map(([id, own]) => [
        id,
        new Set(own.map((r) => r.state.version_id)).size,
      ]),
    );
  }

  /** Makes due now what was searched since `since`, while nothing could be grabbed. */
  function searchedSince(since: number): void {
    makeDue(now());
    db.query(
      "UPDATE search_state SET next_upgrade_at = ? WHERE last_upgrade_at >= ?",
    ).run(now(), since);
  }

  return {
    missing,
    upgrades,
    searchedMissing,
    searchedUpgrade,
    searchWanted,
    searchedSince,
  };
}

export type Schedule = ReturnType<typeof createDue>;
