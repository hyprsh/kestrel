// Release names, parsed the way Radarr and Sonarr do it (ported from their
// parsers, GPL-3.0). Movie names go through Radarr v5.28.0.10274, Series names
// through Sonarr v4.0.20.3014. Custom Formats are written against what those two
// report, so match them rather than improve on them.
import {
  parseLanguages as languagesOf,
  parseLanguagesSeries as seriesLanguagesOf,
  UNKNOWN,
} from "./language.ts";
import { parseMedia as mediaOf } from "./media.ts";
import {
  parseMovie,
  parseMoviePath,
  releaseGroup as movieGroup,
  tooLong,
} from "./movie.ts";
import { re } from "./patterns.ts";
import { parseQuality as qualityOf } from "./quality.ts";
import {
  parseSeries,
  parseSeriesPath,
  releaseGroupSeries as seriesGroup,
} from "./series.ts";
import type { Kind, ParsedRelease, SeriesInfo } from "./types.ts";

export {
  isoOf,
  lang,
  languageByIso,
  languageByName,
  ORIGINAL,
  UNKNOWN,
} from "./language.ts";
export { MAX_NAME_LENGTH } from "./movie.ts";
export * from "./titles.ts";
export { qualities } from "./quality.ts";
export type * from "./types.ts";

// Names come from outside and a running RegExp cannot be stopped, so every way in
// from here reads nothing from a name over MAX_NAME_LENGTH.
const capped = (name: string) => (tooLong(name) ? "" : name);
export const parseQuality = (kind: Kind, name: string) =>
  qualityOf(kind, capped(name));
export const parseMedia = (name: string) => mediaOf(capped(name));
export const parseLanguages = (name: string) =>
  tooLong(name) ? [UNKNOWN] : languagesOf(name);
export const parseLanguagesSeries = (name: string) =>
  tooLong(name) ? [UNKNOWN] : seriesLanguagesOf(name);
export const releaseGroup = (name: string) => movieGroup(capped(name));
export const releaseGroupSeries = (name: string) => seriesGroup(capped(name));

const withMedia = (p: ParsedRelease | null, name: string) =>
  p && Object.assign(p, mediaOf(name.trim()));

/** null when the name is not a release of that kind */
export const parse = (name: string, kind: Kind) =>
  withMedia(
    kind === "movie" ? parseMovie(name, false) : parseSeries(name),
    name,
  );

/** parse for a folder name: a Movie folder may start with the year */
export const parseFolder = (name: string, kind: Kind) =>
  withMedia(
    kind === "movie" ? parseMovie(name, true) : parseSeries(name),
    name,
  );

/** the file name first, then the directory with it, then the directory; "/" separates */
export function parsePath(path: string, kind: Kind) {
  const file = path.slice(path.lastIndexOf("/") + 1);
  // codecs and audio may be named by the directory, so they are read from the whole path when it is short enough
  const media = [path, file].find((name) => !tooLong(name)) ?? "";
  return withMedia(
    kind === "movie" ? parseMoviePath(path) : parseSeriesPath(path),
    media,
  );
}

/** a MULTi token; Radarr does not turn it into a language, scoring does */
export const hasMultipleLanguages = (title: string) =>
  !tooLong(title) && re.multiRegex.isMatch(title);

/** "1234567" or "tt1234567" as "tt1234567"; "" when it is no IMDb id */
export function normalizeImdbId(id: string): string {
  if (!re.normalizeImdbRegex.isMatch(id) || id.length <= 2) return "";
  return `tt${id.replaceAll("tt", "").padStart(7, "0")}`;
}

export type SeriesReleaseType =
  "unknown" | "singleEpisode" | "multiEpisode" | "seasonPack";

export function seriesReleaseType(
  s: SeriesInfo | undefined,
): SeriesReleaseType {
  const episodes = s?.episodes?.length ?? 0;
  const absolute = s?.absoluteEpisodes?.length ?? 0;
  if (episodes > 1 || absolute > 1) return "multiEpisode";
  if (episodes === 1 || absolute === 1) return "singleEpisode";
  return s?.fullSeason ? "seasonPack" : "unknown";
}

export const isDaily = (p: ParsedRelease) => !!p.series?.airDate;
export const isAbsoluteNumbering = (p: ParsedRelease) =>
  (p.series?.absoluteEpisodes?.length ?? 0) > 0;

/** a name that may be a special: no usable season and episode, a "Special" flag, or episode 0 */
export function isPossibleSpecialEpisode(p: ParsedRelease): boolean {
  const s = p.series;
  if (!s) return false;
  const noTitle = (p.titles[0] ?? "").trim() === "";
  const episodes = s.episodes ?? [];
  return (
    (!s.airDate && noTitle && (episodes.length === 0 || s.season === 0)) ||
    (!noTitle && !!s.special) ||
    (episodes.length === 1 && episodes[0] === 0)
  );
}

/** episode 0 of a season other than 0 */
export const isPossibleSceneSeasonSpecial = (p: ParsedRelease) =>
  !!p.series &&
  p.series.season !== 0 &&
  p.series.episodes?.length === 1 &&
  p.series.episodes[0] === 0;
