// Whether a Release suits a Profile and what it is worth, as
// Radarr and Sonarr would score it with TRaSH's Custom Formats. Pure.
import { distinct, ORIGINAL, UNKNOWN } from "../release/language.ts";
import { seriesReleaseType } from "../release/index.ts";
import { tooLong } from "../release/movie.ts";
import { withoutTitleLanguages } from "../release/titles.ts";
import type { Kind, Language, ParsedRelease } from "../release/types.ts";
import { type Input, matches } from "./conditions.ts";
import { type Profile, type ProfileSpec, sizeLimit } from "./profile.ts";
import { classOfHeight, within } from "./resolution.ts";
import type { CustomFormat, Snapshot } from "./snapshot.ts";

/** a candidate: the parsed name and what only the indexer or the disk knows */
export interface Release {
  parsed: ParsedRelease;
  /** when not empty these win over the parsed ones */
  indexerLanguages?: Language[];
  indexerFlags?: number;
  size?: number;
  filename?: string;
  blocklisted?: boolean;
}

export interface Title {
  name: string;
  year: number;
  /** UNKNOWN when the metadata does not say */
  originalLanguage: Language;
  /** of the episodes a Series release covers */
  episodeTitles?: string[];
  /** how many episodes a season pack holds; 0 or absent when not known */
  seasonEpisodes?: number;
}

export type Rejection =
  | "resolution"
  | "quality"
  | "language"
  | "original_language_unknown"
  | "original_only" // held back as an Original Offer
  | "below_min_score"
  | "size"
  | "blocklisted";

export interface MatchedFormat {
  id: string;
  name: string;
  score: number;
}

export interface Verdict {
  accepted: boolean;
  score: number;
  minScore: number;
  /** ordered by name */
  matched: MatchedFormat[];
  /** after the indexer, fallback and Original rules */
  languages: Language[];
  rejections: Rejection[];
}

/** as AggregateLanguages: the indexer's, else the name's, else the Title's Original Language */
function resolveLanguages(rel: Release, title: Title): Language[] {
  let langs = rel.indexerLanguages?.length
    ? [...rel.indexerLanguages]
    : withoutTitleLanguages(rel.parsed, title.name, title.episodeTitles ?? []);
  if (!langs.length || (langs.length === 1 && langs[0]!.id === UNKNOWN.id))
    langs = [title.originalLanguage];
  const at = langs.findIndex((l) => l.id === ORIGINAL.id);
  if (at >= 0) {
    langs.splice(at, 1);
    langs.push(
      langs.some((l) => l.id === title.originalLanguage.id)
        ? UNKNOWN
        : title.originalLanguage,
    );
  }
  return distinct(langs);
}

const RELEASE_TYPES = {
  unknown: 0,
  singleEpisode: 1,
  multiEpisode: 2,
  seasonPack: 3,
};

function inputOf(rel: Release, title: Title, languages: Language[]): Input {
  const p = rel.parsed;
  return {
    // Radarr matches conditions against the simplified title, Sonarr against the release title
    releaseTitle: p.kind === "movie" ? p.simpleReleaseTitle : p.releaseTitle,
    filename: tooLong(rel.filename ?? "") ? "" : (rel.filename ?? ""),
    group: p.releaseGroup ?? "",
    edition: p.edition ?? "",
    source: p.quality.quality.source,
    resolution: p.quality.quality.resolution,
    modifier: p.quality.quality.modifier,
    languages,
    originalLanguage: title.originalLanguage,
    flags: rel.indexerFlags ?? 0,
    size: rel.size ?? 0,
    year: p.year || title.year,
    releaseType: RELEASE_TYPES[seriesReleaseType(p.series)],
  };
}

const byName = (
  a: CustomFormat | MatchedFormat,
  b: CustomFormat | MatchedFormat,
) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1);

/** every Custom Format of the kind that matches, whatever the Profile, as Radarr's parse endpoint reports */
export function matchAll(
  snap: Snapshot,
  rel: Release,
  title: Title,
): CustomFormat[] {
  const input = inputOf(rel, title, resolveLanguages(rel, title));
  return [...snap.apps[rel.parsed.kind].formats.values()]
    .filter((cf) => matches(cf.groups, input))
    .sort(byName);
}

function languageGate(
  spec: ProfileSpec,
  title: Title,
  languages: Language[],
): Rejection[] {
  const has = (name: string) => languages.some((l) => l.name === name);
  const known = title.originalLanguage.id !== UNKNOWN.id;
  if (spec.rule === "original") {
    if (!known) return ["original_language_unknown"];
    return has(title.originalLanguage.name) ? [] : ["language"];
  }
  if (has(spec.rule === "named" ? spec.language! : spec.primary)) return [];
  if (known && has(title.originalLanguage.name)) {
    if (spec.originalChoice === "accept") return [];
    if (spec.originalChoice === "offer") return ["original_only"];
  }
  return ["language"];
}

/** how many Movies or episodes a Release holds; 0 when that is not known */
function unitsOf({ parsed }: Release, title: Title): number {
  if (parsed.kind === "movie") return 1;
  const s = parsed.series;
  if (!s || s.multiSeason) return 0;
  return s.fullSeason ? (title.seasonEpisodes ?? 0) : (s.episodes?.length ?? 0);
}

function sizeRejected(
  rel: Release,
  title: Title,
  p: Profile,
  kind: Kind,
): boolean {
  const { min, max } = sizeLimit(p, kind);
  const units = unitsOf(rel, title);
  if ((!min && !max) || !rel.size || rel.size <= 0 || units <= 0) return false;
  const each = Math.floor(rel.size / units);
  return (min > 0 && each < min) || (max > 0 && each > max);
}

export function evaluate(
  rel: Release,
  title: Title,
  profile: Profile,
): Verdict {
  const { kind } = rel.parsed;
  const set = profile.sets[kind];
  if (!set)
    return {
      accepted: false,
      score: 0,
      minScore: 0,
      matched: [],
      languages: [],
      rejections: ["resolution"],
    };
  const languages = resolveLanguages(rel, title);
  const input = inputOf(rel, title, languages);
  const matched = set.formats
    .filter((f) => matches(f.cf.groups, input))
    .map((f) => ({ id: f.cf.id, name: f.cf.name, score: f.score }))
    .sort(byName);
  const score = matched.reduce((n, m) => n + m.score, 0);

  const q = rel.parsed.quality.quality;
  const cls = classOfHeight(q.resolution);
  const rejections: Rejection[] = [];
  if (!cls || !within(cls, profile.minHeight, profile.maxHeight))
    rejections.push("resolution");
  if (q.id === 0 || !set.qualities.includes(q.name)) rejections.push("quality");
  rejections.push(...languageGate(profile.spec, title, languages));
  if (score < set.minScore) rejections.push("below_min_score");
  if (sizeRejected(rel, title, profile, kind)) rejections.push("size");
  if (rel.blocklisted) rejections.push("blocklisted");
  return {
    accepted: !rejections.length,
    score,
    minScore: set.minScore,
    matched,
    languages,
    rejections,
  };
}
