// Which of a Series' episodes a Release is about.
import { isDaily } from "../release/index.ts";
import type { ParsedRelease } from "../release/types.ts";
import type { SubjectEpisode } from "./subject.ts";

/** A search narrowed to a season, or to episodes of it. */
export interface Scope {
  season?: number;
  episodeIds?: number[];
}

export const isNarrow = (s: Scope) =>
  s.season !== undefined || !!s.episodeIds?.length;

export const inScope = (s: Scope, e: { id: number; season: number }) =>
  (s.season === undefined || e.season === s.season) &&
  (!s.episodeIds?.length || s.episodeIds.includes(e.id));

/** The episodes a Series Release holds that the library knows; none for a Movie. */
export function episodesOf(
  p: ParsedRelease,
  episodes: SubjectEpisode[],
): SubjectEpisode[] {
  const s = p.series;
  if (!s) return [];
  return episodes.filter((e) =>
    s.multiSeason
      ? e.season >= s.season
      : e.season === s.season &&
        (s.fullSeason || !!s.episodes?.includes(e.number)),
  );
}

/** Turns a release that names an air date into the episode that aired that day; null when no single one did. */
export function resolveDaily(
  p: ParsedRelease,
  episodes: SubjectEpisode[],
): ParsedRelease | null {
  if (!isDaily(p)) return p;
  const [match, more] = episodes.filter((e) => e.airDate === p.series!.airDate);
  return match && !more
    ? {
        ...p,
        series: {
          ...p.series!,
          season: match.season,
          episodes: [match.number],
          airDate: undefined,
        },
      }
    : null;
}

/** Whether a Series Release is about the scoped season and episodes. */
export function scopeWants(
  scope: Scope,
  p: ParsedRelease,
  episodes: SubjectEpisode[],
): boolean {
  const s = p.series;
  if (scope.season === undefined || !s || s.multiSeason) return true;
  if (s.season !== scope.season) return false;
  if (!scope.episodeIds?.length || s.fullSeason) return true;
  return episodes.some(
    (e) =>
      scope.episodeIds!.includes(e.id) &&
      e.season === s.season &&
      !!s.episodes?.includes(e.number),
  );
}

/** Every regular season that has an episode out. */
export const airedSeasons = (episodes: SubjectEpisode[], now: number) =>
  [
    ...new Set(
      episodes
        .filter(
          (e) => e.season !== 0 && e.released !== null && e.released <= now,
        )
        .map((e) => e.season),
    ),
  ].sort((a, b) => a - b);

/** The seasons whose every episode is released: only for those is a pack preferred. */
export function seasonsFinished(
  episodes: SubjectEpisode[],
  now: number,
): Set<number> {
  const open = new Set(
    episodes
      .filter((e) => e.released === null || e.released > now)
      .map((e) => e.season),
  );
  return new Set(episodes.map((e) => e.season).filter((n) => !open.has(n)));
}
