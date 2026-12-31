// A Profile's recipe resolved against a snapshot.
// For Movies and for Series it names the backing TRaSH profile, the Custom
// Formats with their scores, and the qualities, with what the household set on top.
import { qualities } from "../release/quality.ts";
import type { Kind, Quality } from "../release/types.ts";
import { classOfHeight, within } from "./resolution.ts";
import type {
  AppData,
  BackingProfile,
  CustomFormat,
  Snapshot,
} from "./snapshot.ts";

/** how TRaSH groups Releases */
export const FAMILIES = ["bluray-web", "remux-web", "web", "sqp"] as const;
export type ReleaseFamily = (typeof FAMILIES)[number];

export type AudioLanguage = "English" | "German" | "French";

/**
 * What a Profile does with a Release that has the Title's Original Language but
 * not the audio it asks for: reject it, offer it (an Original Offer, which only
 * a person accepts) or accept it like any other. New Profiles offer it.
 */
export type OriginalChoice = "reject" | "offer" | "accept";

export interface QualityPref {
  name: string;
  accepted: boolean;
}

/** bytes per Movie or per episode; 0 is no bound */
export interface SizeLimit {
  min: number;
  max: number;
}

/** what the household set on a Profile for one kind */
export interface KindOverlay {
  /** best first; replaces TRaSH's order and acceptance */
  qualities?: QualityPref[];
  /** the quality that is good enough */
  cutoff?: string;
}

export interface Overlay {
  /** replaces the TRaSH profile's minimum Score */
  minScore?: number;
  /** the Score at which a file stops being upgraded */
  upgradeUntil?: number;
  movie?: KindOverlay;
  series?: KindOverlay;
  movieSize?: SizeLimit;
  episodeSize?: SizeLimit;
}

export interface ProfileSpec {
  /** takes only 2160p */
  uhd?: boolean;
  /** takes SD too, up to 1080p */
  any?: boolean;
  family?: ReleaseFamily;
  /** require the household's Primary Language, the Title's Original Language, or one named language */
  rule: "primary" | "original" | "named";
  /** of a 'named' rule */
  language?: AudioLanguage;
  /** the household's Primary Language */
  primary: AudioLanguage;
  originalChoice?: OriginalChoice;
  overlay?: Overlay;
}

export interface FormatSet {
  /** file name of the TRaSH profile, without .json */
  backing: string;
  minScore: number;
  /** the TRaSH profile's own, whatever the household set */
  trashMinScore: number;
  formats: { cf: CustomFormat; score: number }[];
  /** the accepted quality names */
  qualities: string[];
  /** the ones TRaSH accepts */
  trashQualities: string[];
  /** every quality the Profile knows, best first */
  ladder: QualityPref[];
  cutoff: string;
}

export interface Profile {
  spec: ProfileSpec;
  minHeight: number;
  maxHeight: number;
  sets: Partial<Record<Kind, FormatSet>>;
}

export const heightBounds = (
  uhd: boolean,
  any: boolean,
): [min: number, max: number] =>
  uhd ? [2160, 2160] : any ? [0, 1080] : [720, 1080];

/**
 * The TRaSH profile that backs the recipe for a kind, or undefined when there
 * is none. It never falls back to another language, except for 'original'.
 */
export function backingName(spec: ProfileSpec, kind: Kind): string | undefined {
  const family = spec.family ?? "bluray-web";
  if (spec.any && (family !== "bluray-web" || spec.uhd)) return;
  const movie = kind === "movie";
  const pick = (hd: string, uhd: string) => (spec.uhd ? uhd : hd);
  const inLanguage = (
    lang: AudioLanguage,
    variant: "vf" | "vo",
  ): string | undefined => {
    if (lang === "English") {
      if (family === "bluray-web")
        return movie
          ? pick("hd-bluray-web", "uhd-bluray-web")
          : pick("web-1080p", "web-2160p");
      if (family === "remux-web")
        return pick("remux-web-1080p", "remux-web-2160p");
      if (family === "web") return pick("web-1080p", "web-2160p");
      if (movie) return pick("sqp-1-1080p", "sqp-1-2160p");
    } else if (lang === "German") {
      if (family === "bluray-web")
        return pick("german-hd-bluray-web", "german-uhd-bluray-web");
      if (family === "remux-web")
        return pick("german-hd-remux-web", "german-uhd-remux-web");
    } else {
      const p = `french-multi-${variant}`;
      if (family === "bluray-web")
        return movie
          ? pick(`${p}-hd-bluray-web`, `${p}-uhd-bluray-web`)
          : pick(`${p}-bluray-web-1080p`, `${p}-bluray-web-2160p`);
      if (family === "remux-web" && movie)
        return pick(`${p}-hd-remux-web`, `${p}-uhd-remux-web`);
    }
    return;
  };
  // TRaSH has a French original-audio variant for some families; else the English profile
  if (spec.rule === "original")
    return (
      (spec.primary === "French" ? inLanguage("French", "vo") : undefined) ??
      inLanguage("English", "vf")
    );
  return inLanguage(
    spec.rule === "named" ? spec.language! : spec.primary,
    "vf",
  );
}

const SD_QUALITIES = [
  "SDTV",
  "DVD",
  "WEBDL-480p",
  "WEBRip-480p",
  "Bluray-480p",
  "Bluray-576p",
];

/** HD and UHD take the TRaSH profile's qualities; Any adds SD to HD's, and for Series 720p and 1080p WEB */
export function trashQualities(
  spec: ProfileSpec,
  kind: Kind,
  backing: string[],
): string[] {
  if (!spec.any) return [...backing];
  const extra =
    kind === "movie"
      ? SD_QUALITIES
      : [
          ...SD_QUALITIES,
          "WEBDL-720p",
          "WEBRip-720p",
          "WEBDL-1080p",
          "WEBRip-1080p",
        ];
  return [...new Set([...backing, ...extra])];
}

/** as Recyclarr: every formatItems entry, plus what the default groups that include the profile switch on */
export function formatsFor(
  app: AppData,
  bp: BackingProfile,
): { cf: CustomFormat; score: number }[] {
  const ids = new Set(bp.formatItems);
  for (const g of app.groups)
    if (g.isDefault && g.include.has(bp.id))
      for (const f of g.formats) if (f.on) ids.add(f.id);
  return [...ids].map((id) => {
    const cf = app.formats.get(id)!;
    return {
      cf,
      score:
        (bp.scoreSet ? cf.scores[bp.scoreSet] : undefined) ??
        cf.scores.default ??
        0,
    };
  });
}

/** bigger is better */
function sourceRank(q: Pick<Quality, "source" | "modifier">): number {
  if (q.modifier === "remux" || q.source === "blurayraw") return 6;
  const rank: Partial<Record<Quality["source"], number>> = {
    bluray: 5,
    webdl: 4,
    webrip: 3,
    tv: 2,
    tvraw: 2,
    dvd: 1,
  };
  return rank[q.source] ?? 0;
}

/**
 * The qualities within the bounds, best first. The household's order and ticks
 * stand; what they leave out follows as TRaSH has it.
 */
export function ladder(
  kind: Kind,
  [min, max]: [number, number],
  trash: string[],
  prefs: QualityPref[] = [],
): QualityPref[] {
  const known = new Map<
    string,
    Pick<Quality, "name" | "source" | "modifier" | "resolution">
  >();
  for (const q of qualities(kind)) {
    const c = classOfHeight(q.resolution);
    if (c && within(c, min, max)) known.set(q.name, q);
  }
  for (const name of trash) {
    if (!known.has(name))
      known.set(name, {
        name,
        source: "unknown",
        modifier: "none",
        resolution: Number(/(\d{3,4})p/.exec(name)?.[1] ?? 0),
      });
  }
  const rest = [...known.values()].sort(
    (a, b) =>
      b.resolution - a.resolution ||
      sourceRank(b) - sourceRank(a) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  const out = new Map<string, QualityPref>();
  for (const p of prefs) if (!out.has(p.name)) out.set(p.name, p);
  for (const q of rest)
    if (!out.has(q.name))
      out.set(q.name, { name: q.name, accepted: trash.includes(q.name) });
  return [...out.values()];
}

/** null when no TRaSH profile backs the recipe */
export function resolveProfile(
  snap: Snapshot,
  spec: ProfileSpec,
): Profile | null {
  const family = spec.family ?? "bluray-web";
  if (spec.any && (spec.uhd || family !== "bluray-web")) return null;
  // an Original-Language Profile has no choice to make
  const resolved: ProfileSpec =
    spec.rule === "original" ? { ...spec, originalChoice: "reject" } : spec;
  const bounds = heightBounds(!!spec.uhd, !!spec.any);
  const profile: Profile = {
    spec: resolved,
    minHeight: bounds[0],
    maxHeight: bounds[1],
    sets: {},
  };
  const { overlay } = spec;
  for (const kind of ["movie", "series"] as const) {
    const backing = backingName(resolved, kind);
    if (backing === undefined) continue; // the recipe does not apply to this kind
    const app = snap.apps[kind];
    const bp = app.profiles.get(backing);
    if (!bp) return null;
    const trash = trashQualities(resolved, kind, bp.qualities);
    const steps = ladder(kind, bounds, trash, overlay?.[kind]?.qualities);
    profile.sets[kind] = {
      backing,
      minScore: overlay?.minScore ?? bp.minScore,
      trashMinScore: bp.minScore,
      formats: formatsFor(app, bp),
      qualities: steps.filter((q) => q.accepted).map((q) => q.name),
      trashQualities: trash,
      ladder: steps,
      cutoff: overlay?.[kind]?.cutoff ?? "",
    };
  }
  return Object.keys(profile.sets).length ? profile : null;
}

export const sizeLimit = (p: Profile, kind: Kind): SizeLimit =>
  (kind === "movie"
    ? p.spec.overlay?.movieSize
    : p.spec.overlay?.episodeSize) ?? { min: 0, max: 0 };

/** whether the Profile stops upgrading at all for the kind */
export const upgradesLimited = (p: Profile, kind: Kind) =>
  !!p.sets[kind]?.cutoff || p.spec.overlay?.upgradeUntil !== undefined;

/**
 * Whether a file needs no upgrade: at or above the cutoff quality (when there
 * is one) and at or above the upgrade-until Score (when there is one).
 */
export function atCutoff(
  p: Profile,
  kind: Kind,
  quality: string,
  score: number,
): boolean {
  if (!upgradesLimited(p, kind)) return false;
  const set = p.sets[kind];
  if (set?.cutoff) {
    const at = set.ladder.findIndex((q) => q.name === quality);
    const cut = set.ladder.findIndex((q) => q.name === set.cutoff);
    if (at < 0 || cut < 0 || at > cut) return false;
  }
  return score >= (p.spec.overlay?.upgradeUntil ?? score);
}

/** A stored file that fits its Profile, as Upgrades judge it. */
export interface StoredFile {
  score: number | null;
  /** Any acceptable Release replaces it: an Original Offer, or a file with an open Report. */
  original: boolean;
  /** "" when unknown. */
  quality: string;
}

/** Whether Upgrade searches leave the file alone. */
export const needsNoUpgrade = (p: Profile, kind: Kind, file: StoredFile) =>
  !file.original &&
  file.score !== null &&
  atCutoff(p, kind, file.quality, file.score);

export type CutoffState = "below" | "at";

/** Where the file stands to the Cutoff; null under a Profile with none, whose Upgrades never stop. */
export const cutoffState = (
  p: Profile,
  kind: Kind,
  file: StoredFile,
): CutoffState | null =>
  !upgradesLimited(p, kind)
    ? null
    : needsNoUpgrade(p, kind, file)
      ? "at"
      : "below";
