/**
 * Indexers that ignore the season. Some answer an ID search with the same Releases whatever season it names. The host
 * notices when two season searches of one Series come back identical, and from then on asks that indexer once for the
 * whole Series, serving the season searches that follow from that answer for a while. The caller filters the Releases
 * to its season, as it does for every indexer.
 */
import type { Release, SearchQuery } from "../plugins/indexer.ts";
import type { SeasonMemory } from "./state.ts";

/** How many Releases two answers must share to be told identical: one multi-season pack can be both answers. */
const minIdentical = 3;
export const memoTtlMs = 5 * 60_000;
const maxProbes = 64;

const seriesKey = (q: SearchQuery) =>
  JSON.stringify([q.imdbId, q.tmdbId, q.tvdbId, q.text]);
const queryKey = (q: SearchQuery) =>
  JSON.stringify([q.mode, seriesKey(q), q.season, q.episode, q.categories]);

/** A whole-Series answer given a moment ago. */
export function recall(
  memory: SeasonMemory,
  query: SearchQuery,
  now: number,
): Release[] | null {
  const found = memory.memo.get(queryKey(query));
  return found && now - found.at < memoTtlMs ? [...found.releases] : null;
}

export function remember(
  memory: SeasonMemory,
  query: SearchQuery,
  releases: Release[],
  now: number,
): void {
  for (const [key, kept] of memory.memo)
    if (now - kept.at >= memoTtlMs) memory.memo.delete(key);
  memory.memo.set(queryKey(query), { at: now, releases: [...releases] });
}

/** Compares a season search's answer with the one before it for the same Series. True when it has just been found out. */
export function noteSeasonAnswer(
  memory: SeasonMemory,
  query: SearchQuery,
  releases: Release[],
): boolean {
  if (
    query.media !== "tv" ||
    query.mode !== "ids" ||
    !query.season ||
    query.episode ||
    releases.length < minIdentical ||
    memory.ignores
  )
    return false;
  const key = seriesKey(query);
  const print = releases
    .map((r) => r.guid)
    .sort()
    .join("\u0000");
  const before = memory.probes.get(key);
  if (before && before.season !== query.season && before.print === print) {
    memory.ignores = true;
    memory.probes.clear();
    return true;
  }
  if (memory.probes.size >= maxProbes) memory.probes.clear();
  memory.probes.set(key, { season: query.season, print });
  return false;
}
