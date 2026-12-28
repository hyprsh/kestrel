import { isAbsoluteNumbering, isDaily } from "../release/index.ts";
import type { ParsedRelease } from "../release/types.ts";

/**
 * The season and episodes a single or multi-episode Series Release names; null for a Movie, a pack or a Release
 * `decide` never plans.
 */
export function namedEpisodes(
  p: ParsedRelease,
): { season: number; numbers: number[] } | null {
  const s = p.series;
  if (
    !s ||
    isAbsoluteNumbering(p) ||
    isDaily(p) ||
    s.multiSeason ||
    s.fullSeason ||
    s.partialSeason ||
    s.seasonExtra ||
    !s.episodes?.length
  )
    return null;
  return { season: s.season, numbers: s.episodes };
}
