// internal/scoring: spec.go, snapshot.go, profile.go, evaluate.go and
// release/titlelanguage.go. Left out: the household Overlay (and with it size
// limits and quality ladders) and matcher.go, which only makes Go faster.
import { readdirSync, readFileSync } from "node:fs";
import { distinct, ORIGINAL, parseLanguages, parseLanguagesSeries, UNKNOWN } from "./language";
import { re, res } from "./patterns";
import { Rx } from "./rx";
import type { Kind, Language, ParsedRelease, Source } from "./types";

export interface Release {
  parsed: ParsedRelease;
  indexerLanguages?: Language[];
  indexerFlags?: number;
  size?: number;
  filename?: string;
  blocklisted?: boolean;
}
export interface Title {
  name: string;
  year: number;
  originalLanguage: Language;
  episodeTitles?: string[];
}

interface Input {
  releaseTitle: string;
  filename: string;
  group: string;
  edition: string;
  source: Source;
  resolution: number;
  modifier: string;
  languages: Language[];
  originalLang: Language;
  flags: number;
  size: number;
  year: number;
  releaseType: number;
}

interface Spec {
  impl: string;
  negate: boolean;
  required: boolean;
  test: (i: Input) => boolean;
}
export interface Format {
  id: string;
  name: string;
  scores: Record<string, number>;
  groups: { required: Spec[]; optional: Spec[] }[];
}

const COST: Record<string, number> = {
  LanguageSpecification: 2,
  ReleaseGroupSpecification: 3,
  EditionSpecification: 4,
  ReleaseTitleSpecification: 5,
};
const MODIFIERS = ["none", "regional", "screener", "rawhd", "brdisk", "remux"];
const MOVIE_SOURCES: Source[] = [
  "unknown",
  "cam",
  "telesync",
  "telecine",
  "workprint",
  "dvd",
  "tv",
  "webdl",
  "webrip",
  "bluray",
];
const SERIES_SOURCES: Source[] = ["unknown", "tv", "tvraw", "webdl", "webrip", "dvd", "bluray", "blurayraw"];
// Flags: freeleech 1, internal 2, scene 4, nuked 8
const FLAGS: Record<Kind, Record<number, number>> = {
  movie: { 1: 1, 32: 2, 128: 4, 2048: 8 },
  series: { 1: 1, 8: 2, 16: 4, 128: 8 },
};

const rxCache = new Map<string, Rx>();
const regex = (p: string) => rxCache.get(p) ?? rxCache.set(p, new Rx({ p, i: true })).get(p)!;
export const customRegexes = () => [...rxCache.values()];

function compileSpec(raw: any, kind: Kind): Spec {
  const f = raw.fields ?? {};
  const v = f.value;
  const only = (k: Kind) => {
    if (kind !== k) throw new Error(`unknown condition type ${raw.implementation} for ${kind}`);
  };
  const int = (): number => {
    if (!Number.isInteger(v)) throw new Error(`${raw.implementation} needs an integer value, got ${v}`);
    return v;
  };
  const text = (get: (i: Input) => string, present = false) => {
    const r = regex(v);
    return (i: Input) => (!present || get(i) !== "") && r.isMatch(get(i));
  };
  let test: (i: Input) => boolean;
  switch (raw.implementation) {
    case "ReleaseTitleSpecification": {
      const title = text((i) => i.releaseTitle);
      const file = text((i) => i.filename, true);
      test = (i) => title(i) || file(i);
      break;
    }
    case "ReleaseGroupSpecification":
      test = text((i) => i.group, true);
      break;
    case "EditionSpecification":
      only("movie");
      test = text((i) => i.edition);
      break;
    case "LanguageSpecification": {
      const id = int();
      const except = !!f.exceptLanguage;
      test = (i) => {
        const want = id === ORIGINAL.id && i.originalLang !== UNKNOWN ? i.originalLang.id : id;
        return i.languages.some((l) => (except ? l.id !== want : l.id === want));
      };
      break;
    }
    case "SourceSpecification": {
      const want = (kind === "movie" ? MOVIE_SOURCES : SERIES_SOURCES)[int()];
      test = (i) => i.source === want;
      break;
    }
    case "ResolutionSpecification": {
      const want = int();
      test = (i) => i.resolution === want;
      break;
    }
    case "QualityModifierSpecification": {
      only("movie");
      const want = MODIFIERS[int()];
      test = (i) => i.modifier === want;
      break;
    }
    case "IndexerFlagSpecification": {
      const mask = FLAGS[kind][int()] ?? 0;
      test = (i) => mask !== 0 && (i.flags & mask) === mask;
      break;
    }
    case "SizeSpecification":
      test = (i) => i.size > (f.min ?? 0) * 2 ** 30 && i.size <= (f.max ?? 0) * 2 ** 30;
      break;
    case "YearSpecification":
      only("movie");
      test = (i) => i.year !== 0 && i.year >= (f.min ?? 0) && i.year <= (f.max ?? 0);
      break;
    case "ReleaseTypeSpecification": {
      only("series");
      const want = int();
      test = (i) => i.releaseType === want;
      break;
    }
    default:
      throw new Error(`unknown condition type ${raw.implementation} for ${kind}`);
  }
  return { impl: raw.implementation, negate: !!raw.negate, required: !!raw.required, test };
}

/** a group of one implementation matches unless a required condition is false or all are */
const matches = (cf: Format, i: Input) => {
  const holds = (s: Spec) => s.test(i) !== s.negate;
  return cf.groups.every((g) => (g.required.length ? g.required.every(holds) : g.optional.some(holds)));
};

function compileFormat(raw: any, kind: Kind): Format {
  if (!raw.trash_id || !raw.name || !raw.specifications?.length) throw new Error(`bad custom format ${raw.name}`);
  const byImpl = new Map<string, Spec[]>();
  for (const s of raw.specifications.map((r: any) => compileSpec(r, kind)) as Spec[])
    byImpl.set(s.impl, [...(byImpl.get(s.impl) ?? []), s]);
  const groups = [...byImpl]
    .sort(([a], [b]) => (COST[a] ?? 1) - (COST[b] ?? 1))
    .map(([, specs]) => ({ required: specs.filter((s) => s.required), optional: specs.filter((s) => !s.required) }));
  return { id: raw.trash_id, name: raw.name, scores: raw.trash_scores ?? {}, groups };
}

interface App {
  formats: Map<string, Format>;
  profiles: Map<string, { id: string; scoreSet: string; minScore: number; items: string[]; qualities: string[] }>;
  groups: { isDefault: boolean; include: Set<string>; formats: { id: string; on: boolean }[] }[];
}
export type Snapshot = Record<Kind, App>;

const truthy = (v: unknown) => String(v).toLowerCase() === "true";

export function loadSnapshot(dir: string): Snapshot {
  const load = (kind: Kind, app: string): App => {
    const json = (sub: string) =>
      readdirSync(`${dir}/${app}/${sub}`)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => [f.slice(0, -5), JSON.parse(readFileSync(`${dir}/${app}/${sub}/${f}`, "utf8"))] as const);
    const formats = new Map(json("cf").map(([, raw]) => [raw.trash_id as string, compileFormat(raw, kind)]));
    const profiles: App["profiles"] = new Map(
      json("quality-profiles").map(([file, p]) => [
        file,
        {
          id: p.trash_id,
          scoreSet: p.trash_score_set ?? "",
          minScore: p.minFormatScore ?? 0,
          items: (Object.values(p.formatItems ?? {}) as string[]).sort(),
          qualities: (p.items as any[]).filter((i) => i.allowed).flatMap((i) => (i.items?.length ? i.items : [i.name])),
        },
      ]),
    );
    const groups = json("cf-groups").map(([, g]) => ({
      isDefault: truthy(g.default),
      include: new Set(Object.values(g.quality_profiles?.include ?? {}) as string[]),
      formats: (g.custom_formats as any[]).map((c) => ({ id: c.trash_id, on: !!c.required || truthy(c.default) })),
    }));
    return { formats, profiles, groups };
  };
  return { movie: load("movie", "radarr"), series: load("series", "sonarr") };
}

export interface ProfileSpec {
  uhd?: boolean;
  any?: boolean;
  family?: "bluray-web" | "remux-web" | "web" | "sqp";
  rule: "primary" | "original" | "named";
  language?: string;
  primary: string;
  originalChoice?: "reject" | "offer" | "accept";
}

export interface Profile {
  spec: ProfileSpec;
  minHeight: number;
  maxHeight: number;
  sets: Partial<Record<Kind, { minScore: number; formats: { cf: Format; score: number }[]; qualities: string[] }>>;
}

export function backingName(spec: ProfileSpec, kind: Kind): string | undefined {
  const family = spec.family ?? "bluray-web";
  if (spec.any && (family !== "bluray-web" || spec.uhd)) return;
  const movie = kind === "movie";
  const pick = (hd: string, uhd: string) => (spec.uhd ? uhd : hd);
  const inLanguage = (lang: string, variant: string): string | undefined => {
    if (lang === "English") {
      if (family === "bluray-web")
        return movie ? pick("hd-bluray-web", "uhd-bluray-web") : pick("web-1080p", "web-2160p");
      if (family === "remux-web") return pick("remux-web-1080p", "remux-web-2160p");
      if (family === "web") return pick("web-1080p", "web-2160p");
      if (movie) return pick("sqp-1-1080p", "sqp-1-2160p");
    } else if (lang === "German") {
      if (family === "bluray-web") return pick("german-hd-bluray-web", "german-uhd-bluray-web");
      if (family === "remux-web") return pick("german-hd-remux-web", "german-uhd-remux-web");
    } else if (lang === "French") {
      const p = `french-multi-${variant}`;
      if (family === "bluray-web" && movie) return pick(`${p}-hd-bluray-web`, `${p}-uhd-bluray-web`);
      if (family === "bluray-web") return pick(`${p}-bluray-web-1080p`, `${p}-bluray-web-2160p`);
      if (family === "remux-web" && movie) return pick(`${p}-hd-remux-web`, `${p}-uhd-remux-web`);
    }
    return;
  };
  if (spec.rule === "original")
    return (spec.primary === "French" ? inLanguage("French", "vo") : undefined) ?? inLanguage("English", "");
  return inLanguage(spec.rule === "named" ? spec.language! : spec.primary, "vf");
}

const SD_QUALITIES = ["SDTV", "DVD", "WEBDL-480p", "WEBRip-480p", "Bluray-480p", "Bluray-576p"];

export function profile(snap: Snapshot, spec: ProfileSpec): Profile | null {
  const family = spec.family ?? "bluray-web";
  if (spec.any && (spec.uhd || family !== "bluray-web")) return null;
  const [minHeight, maxHeight] = spec.uhd ? [2160, 2160] : spec.any ? [0, 1080] : [720, 1080];
  const out: Profile = { spec, minHeight: minHeight!, maxHeight: maxHeight!, sets: {} };
  for (const kind of ["movie", "series"] as const) {
    const app = snap[kind];
    const name = backingName(spec, kind);
    if (name === undefined) continue;
    const bp = app.profiles.get(name);
    if (!bp) return null;
    const ids = new Set(bp.items);
    for (const g of app.groups)
      if (g.isDefault && g.include.has(bp.id)) for (const f of g.formats) if (f.on) ids.add(f.id);
    const formats = [...ids].map((id) => {
      const cf = app.formats.get(id)!;
      return { cf, score: (bp.scoreSet ? cf.scores[bp.scoreSet] : undefined) ?? cf.scores.default ?? 0 };
    });
    const extra = !spec.any
      ? []
      : kind === "movie"
        ? SD_QUALITIES
        : [...SD_QUALITIES, "WEBDL-720p", "WEBRip-720p", "WEBDL-1080p", "WEBRip-1080p"];
    out.sets[kind] = { minScore: bp.minScore, formats, qualities: [...new Set([...bp.qualities, ...extra])] };
  }
  return Object.keys(out.sets).length ? out : null;
}

const normalizeMovie = (t: string) =>
  re.duplicateSpacesRegex
    .replace(re.punctuationRegex.replace(re.specialEpisodeWordRegex.replace(t, ""), " "), " ")
    .trim()
    .toLowerCase();
function normalizeEpisode(input: string): string {
  let title = input;
  for (const r of res.specialEpisodeTitleRegex) {
    const m = r.match(title);
    if (m) {
      title = m.group("episodetitle") ?? "";
      break;
    }
  }
  title = re.partRegex.replace(title, "");
  return re.duplicateSpacesRegex.replace(re.punctuationRegex.replace(title, " "), " ").trim().toLowerCase();
}

export function withoutTitleLanguages(p: ParsedRelease, titleName: string, episodeTitles: string[]): Language[] {
  const own = distinct(p.languages);
  if (p.languages.length === 0 || (p.languages.length === 1 && p.languages[0] === UNKNOWN)) return own;
  const series = p.kind === "series";
  if (series ? episodeTitles.length === 0 : titleName === "") return own;
  let tokens = series ? p.series?.releaseTokens || p.releaseTitle : p.simpleReleaseTitle || p.releaseTitle;
  const normalize = series ? normalizeEpisode : normalizeMovie;
  const read = series ? parseLanguagesSeries : parseLanguages;
  let normalized: string | undefined;
  const remove: Language[] = [];
  for (const name of series ? episodeTitles : [titleName]) {
    if (name === "") continue;
    const named = read(name);
    if (named.includes(UNKNOWN)) continue;
    normalized ??= normalize(tokens);
    const n = normalize(name);
    const at = normalized.indexOf(n);
    if (at >= 0) {
      if (at <= tokens.length) tokens = tokens.slice(0, at) + tokens.slice(at + n.length);
      remove.push(...named);
    }
  }
  if (!remove.length) return own;
  const remaining = read(tokens);
  const gone = remove.filter((l) => !remaining.includes(l));
  return gone.length ? distinct(p.languages.filter((l) => !gone.includes(l))) : own;
}

function resolveLanguages(rel: Release, title: Title): Language[] {
  let langs = rel.indexerLanguages?.length
    ? [...rel.indexerLanguages]
    : withoutTitleLanguages(rel.parsed, title.name, title.episodeTitles ?? []);
  if (!langs.length || (langs.length === 1 && langs[0] === UNKNOWN)) langs = [title.originalLanguage];
  const i = langs.indexOf(ORIGINAL);
  if (i >= 0) {
    langs.splice(i, 1);
    langs.push(langs.includes(title.originalLanguage) ? UNKNOWN : title.originalLanguage);
  }
  return langs;
}

function input(rel: Release, title: Title, languages: Language[]): Input {
  const p = rel.parsed;
  const s = p.series;
  const eps = s?.episodes?.length ?? 0;
  const abs = s?.absoluteEpisodes?.length ?? 0;
  return {
    releaseTitle: p.kind === "movie" ? p.simpleReleaseTitle : p.releaseTitle,
    filename: rel.filename ?? "",
    group: p.releaseGroup ?? "",
    edition: p.edition ?? "",
    source: p.quality.quality.source,
    resolution: p.quality.quality.resolution,
    modifier: p.quality.quality.modifier,
    languages,
    originalLang: title.originalLanguage,
    flags: rel.indexerFlags ?? 0,
    size: rel.size ?? 0,
    year: p.year || title.year,
    releaseType: !s ? 0 : eps > 1 || abs > 1 ? 2 : eps === 1 || abs === 1 ? 1 : s.fullSeason ? 3 : 0,
  };
}

const byName = (a: { name: string; id?: string }, b: { name: string; id?: string }) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : (a.id ?? "") < (b.id ?? "") ? -1 : 1;

export function matchAll(snap: Snapshot, rel: Release, title: Title): string[] {
  const i = input(rel, title, resolveLanguages(rel, title));
  return [...snap[rel.parsed.kind].formats.values()]
    .filter((cf) => matches(cf, i))
    .sort(byName)
    .map((cf) => cf.id);
}

export function evaluate(rel: Release, title: Title, p: Profile) {
  const q = rel.parsed.quality.quality;
  const set = p.sets[rel.parsed.kind];
  if (!set) return { accepted: false, score: 0, minScore: 0, matched: [], languages: [], rejections: ["resolution"] };
  const languages = resolveLanguages(rel, title);
  const i = input(rel, title, languages);
  const matched = set.formats
    .filter((f) => matches(f.cf, i))
    .map((f) => ({ id: f.cf.id, name: f.cf.name, score: f.score }))
    .sort(byName);
  const score = matched.reduce((n, m) => n + m.score, 0);

  const rejections: string[] = [];
  const h = q.resolution;
  const cls = h > 1080 ? [2160, 2160] : h > 576 ? [720, 1080] : [0, 576];
  if (h <= 0 || cls[0]! < p.minHeight || cls[1]! > p.maxHeight) rejections.push("resolution");
  if (q.id === 0 || !set.qualities.includes(q.name)) rejections.push("quality");
  rejections.push(...languageGate(p.spec, title, languages));
  if (score < set.minScore) rejections.push("below_min_score");
  if (rel.blocklisted) rejections.push("blocklisted");
  return { accepted: !rejections.length, score, minScore: set.minScore, matched, languages, rejections };
}

function languageGate(spec: ProfileSpec, title: Title, languages: Language[]): string[] {
  const has = (name: string) => languages.some((l) => l.name === name);
  const known = title.originalLanguage !== UNKNOWN;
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
