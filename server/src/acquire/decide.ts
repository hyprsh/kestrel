// Which Releases to grab: from the Versions a Title wants filled, what each holds and the scored candidates. Pure, so
// manual search, search on add, RSS and the sweep all decide alike.
import type { Resolution } from "../profiles/service.ts";
import { isAbsoluteNumbering, isDaily } from "../release/index.ts";
import type { ParsedRelease } from "../release/types.ts";
import type {
  Rejection as ScoringRejection,
  Verdict,
} from "../scoring/evaluate.ts";

/** How much higher a Release must score than a fitting file to replace it. It never applies to a misfit. */
export const minUpgradeFormatScore = 1;

/** `other_resolution`: the Release is for the other Version. Never overridable. */
export type Rejection =
  | ScoringRejection
  | "other_resolution"
  | "season_not_listed"
  | "episode_not_listed"
  | "year_outside_run"
  | "alias_only"
  | "episode_title_mismatch";

export type ScoredVerdict = Omit<Verdict, "rejections"> & {
  rejections: Rejection[];
};

export const overridable = (r: Rejection) =>
  r !== "blocklisted" && r !== "other_resolution" && r !== "season_not_listed";

/** One episode. A Movie's one unit is season 0, episode 0. */
export interface EpisodeRef {
  season: number;
  episode: number;
}

/** A file a Version already has for a unit. */
export interface Held {
  /** false for a misfit, which any fitting Release replaces whatever the Scores. */
  fits: boolean;
  score: number;
  /** From an accepted Original Offer, or named by a Report: any acceptable Release replaces it. */
  original?: boolean;
  /** At its Profile's cutoff: nothing upgrades it. */
  done?: boolean;
}

/** Something a Version wants a file for: the Movie, or a monitored, released episode. Missing when `held` is null. */
export interface Unit extends EpisodeRef {
  held: Held | null;
  /** An episode TheTVDB does not list yet that qualifies for a Placeholder Episode. */
  unlisted?: boolean;
  /** A season pack grabbed for it did not hold it: only a Release that names the episode can fill it. */
  notInPacks?: boolean;
}

export interface Version {
  resolution: Resolution;
  units: Unit[];
}

export interface Candidate {
  /** guid and indexerId name the Release; they are only passed on. */
  guid: string;
  indexerId: number;
  parsed: ParsedRelease;
  /** The resolution class is SD, HD or UHD, so a Profile that does not take it means the Release is for another. */
  classKnown: boolean;
  /** The verdict under the Profile of each Version the Title has. */
  verdicts: Partial<Record<Resolution, ScoredVerdict>>;
  publishedAt: number;
  size: number;
  /** Lower wins. */
  indexerPriority: number;
  /** The indexer's Grabs are paused: skipped. */
  indexerGrabsPaused?: boolean;
  /** Names an unlisted episode that may not get a Placeholder Episode: it then plans only its listed ones. */
  unqualified?: boolean;
}

export interface Input {
  versions: Version[];
  candidates: Candidate[];
  /** Seasons that have finished airing: only for those is a season pack preferred over single episodes. */
  seasonsFinished?: Set<number>;
}

export interface Plan {
  resolution: Resolution;
  candidate: Candidate;
  /** The units the Grab improves, in order. */
  covers: EpisodeRef[];
  pack: boolean;
  /** It replaces a fitting file. */
  upgrade: boolean;
}

/** Whether the Release's resolution is one the Version's Profile takes. */
export function fitsResolution(resolution: Resolution, c: Candidate): boolean {
  const v = c.verdicts[resolution];
  return !!v && !v.rejections.includes("resolution");
}

/** Why the candidate cannot go to this Version. */
export function rejections(resolution: Resolution, c: Candidate): Rejection[] {
  if (!fitsResolution(resolution, c) && c.classKnown)
    return ["other_resolution"];
  return c.verdicts[resolution]?.rejections ?? [];
}

interface Option {
  c: Candidate;
  score: number;
  pack: boolean;
  refs: EpisodeRef[];
}

const key = (r: EpisodeRef) => `${r.season}:${r.episode}`;
const compareRef = (a: EpisodeRef, b: EpisodeRef) =>
  a.season - b.season || a.episode - b.episode;

/** Whether the candidate can fill anything for the Version, and what it covers. */
function eligible(
  c: Candidate,
  resolution: Resolution,
  units: Map<string, Unit>,
): Option | null {
  const verdict = c.verdicts[resolution];
  if (c.indexerGrabsPaused || !verdict?.accepted) return null;
  const s = c.parsed.series;
  let refs: EpisodeRef[];
  if (!s) refs = [{ season: 0, episode: 0 }];
  else if (
    isAbsoluteNumbering(c.parsed) ||
    isDaily(c.parsed) ||
    s.multiSeason ||
    s.partialSeason ||
    s.seasonExtra
  )
    return null;
  else if (s.fullSeason)
    refs = [...units.values()].filter((u) => u.season === s.season);
  else
    refs = (s.episodes ?? []).map((episode) => ({ season: s.season, episode }));
  const pack = !!s?.fullSeason;
  // Only units the Version wants count; an unlisted one only for a Release that names it and whose unlisted ones qualify.
  refs = refs.filter((r) => {
    const unit = units.get(key(r));
    if (!unit || (pack && !unit.held && unit.notInPacks)) return false;
    return !(unit.unlisted && (pack || c.unqualified));
  });
  return refs.length
    ? { c, score: verdict.score, pack, refs: refs.sort(compareRef) }
    : null;
}

/** Best first: Score, then indexer priority, then the newer post, then the larger size. */
const rank = (a: Option, b: Option) =>
  b.score - a.score ||
  a.c.indexerPriority - b.c.indexerPriority ||
  b.c.publishedAt - a.c.publishedAt ||
  b.c.size - a.c.size ||
  (a.c.guid < b.c.guid ? -1 : a.c.guid > b.c.guid ? 1 : 0);

/**
 * The Upgrade threshold and the no-downgrade rule: the units that improve, or null when the option must not be used. A
 * release that fills a missing or misfit unit is worth having even when it scores below another held file, since the
 * Import takes only the units it improves. One that fills nothing is refused for scoring below a held file.
 */
function gains(
  score: number,
  refs: EpisodeRef[],
  units: Map<string, Unit>,
): { improved: EpisodeRef[]; upgrade: boolean } | null {
  const improved: EpisodeRef[] = [];
  let upgrade = false;
  let fills = false;
  let loses = false;
  for (const r of refs) {
    const held = units.get(key(r))!.held;
    if (!held || !held.fits) {
      improved.push(r);
      fills = true;
    } else if (
      held.original ||
      (!held.done && score >= held.score + minUpgradeFormatScore)
    ) {
      improved.push(r);
      upgrade = true;
    } else if (!held.done && score < held.score) loses = true;
  }
  if ((loses && !fills) || !improved.length) return null;
  return { improved, upgrade };
}

function decideSeason(
  resolution: Resolution,
  units: Map<string, Unit>,
  options: Option[],
  season: number,
  finished: boolean,
): Plan[] {
  // Single and multi-episode releases, best first, each unit planned once.
  const singles: Plan[] = [];
  const planned = new Map<string, number>();
  for (const o of options) {
    if (o.pack || o.refs[0]!.season !== season) continue;
    const refs = o.refs.filter((r) => !planned.has(key(r)));
    const gained = refs.length ? gains(o.score, refs, units) : null;
    if (!gained) continue;
    for (const r of gained.improved) planned.set(key(r), o.score);
    singles.push({
      resolution,
      candidate: o.c,
      covers: gained.improved,
      pack: false,
      upgrade: gained.upgrade,
    });
  }
  // The best pack that is valid for this season.
  for (const o of options) {
    if (!o.pack || o.refs[0]!.season !== season) continue;
    const gained = gains(o.score, o.refs, units);
    if (!gained) continue;
    const pack: Plan[] = [
      {
        resolution,
        candidate: o.c,
        covers: gained.improved,
        pack: true,
        upgrade: gained.upgrade,
      },
    ];
    // Before the season has aired a pack is only a fallback for when no single episode can be had.
    if (!finished) return singles.length ? singles : pack;
    // A single episode that scores higher than the pack beats it.
    return gained.improved.some(
      (r) => (planned.get(key(r)) ?? -Infinity) > o.score,
    )
      ? singles
      : besidePack(units, pack, singles);
  }
  return singles;
}

/** Next to a pack, the single episodes for those it is known not to hold. */
function besidePack(
  units: Map<string, Unit>,
  pack: Plan[],
  singles: Plan[],
): Plan[] {
  return [
    ...pack,
    ...singles.filter((s) =>
      s.covers.some((r) => units.get(key(r))!.notInPacks),
    ),
  ];
}

/**
 * The Grabs to make, per Version in input order and then by first covered unit. The highest Score wins at once. Once a
 * season has finished airing a pack is preferred unless a single episode scores higher for some episode it would
 * improve. Absolute-numbered, daily, multi-season and partial packs are not planned.
 */
export function decide({
  versions,
  candidates,
  seasonsFinished,
}: Input): Plan[] {
  return versions.flatMap(({ resolution, units: wanted }) => {
    const units = new Map(wanted.map((u) => [key(u), u]));
    const options = candidates
      .flatMap((c) => eligible(c, resolution, units) ?? [])
      .sort(rank);
    const seasons = [...new Set(wanted.map((u) => u.season))].sort(
      (a, b) => a - b,
    );
    return seasons
      .flatMap((season) =>
        decideSeason(
          resolution,
          units,
          options,
          season,
          seasonsFinished?.has(season) ?? false,
        ),
      )
      .sort((a, b) => compareRef(a.covers[0]!, b.covers[0]!));
  });
}
