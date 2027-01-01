// The searches: the automatic one, which grabs what `decide` plans, and the manual one, which lists every Release.
import type { Store } from "../db/store.ts";
import type {
  Failure,
  Found,
  How,
  Indexers,
  Result,
} from "../indexers/indexers.ts";
import { resolutionName } from "../history/history.ts";
import { debug } from "../log.ts";
import type { Resolution } from "../profiles/service.ts";
import { needsNoUpgrade } from "../scoring/profile.ts";
import {
  type Candidate,
  decide,
  type EpisodeRef,
  fitsResolution,
  type Held,
  type Input,
  type Plan,
  overridable,
  type Rejection,
  rejections,
  type Unit,
  type Version,
} from "./decide.ts";
import {
  airedSeasons,
  episodesOf,
  inScope,
  isNarrow,
  type Scope,
  scopeWants,
  seasonsFinished,
} from "./episodes.ts";
import { type Gather, type Gathered, queryOf, scoreRelease } from "./gather.ts";
import { type By, ReleaseExpired, type Send, type Sent } from "./grab.ts";
import { namedEpisodes } from "./named.ts";
import {
  type Cache,
  type Entry,
  entryKey,
  type Group,
  releaseKey,
} from "./releases.ts";
import type { HeldFile, Subject, SubjectVersion } from "./subject.ts";
import {
  type Placeholders,
  planUnlisted,
  unlistedReasons,
} from "./unlisted.ts";
import { wants } from "../library/rules.ts";

/**
 * How long a manual search may take. Longer than the 30 s one request may, so that an indexer that does not answer is
 * reported as such, and shorter than the 60 s after which reverse proxies commonly give up on an answer.
 */
const manualDeadlineMs = 45_000;
/** How long what a manual search found answers the same search again. */
export const reuseMs = 5 * 60_000;

/** A Grab refused for the Release's rejections. */
export class Rejected extends Error {
  override name = "Rejected";
  constructor(readonly rejections: Rejection[]) {
    super(`release rejected: ${rejections.join(", ")}`);
  }
}

export interface SearchDeps {
  store: Store;
  indexers: Pick<
    Indexers,
    "priorities" | "grabsPaused" | "canSweep" | "ignoresSeason" | "enabled"
  >;
  gather: Gather;
  send: Send;
  cache: Cache;
  placeholders: Placeholders;
  /** Turns UHD on for these episodes. */
  takeIn: (
    titleId: number,
    resolution: Resolution,
    episodeIds: number[],
  ) => void;
  subjectOf: (titleId: number) => Subject | null;
  /** Keeps the Original Offers among what a search saw. */
  noteOffers: (subject: Subject, input: Input, entries: Entry[]) => void;
  recordFacts: (
    subject: Subject,
    out: Outcome,
    scope: Scope,
    upgrade: boolean,
  ) => void;
  blocked: (release: Entry["release"]) => boolean;
  /** The Pause Grabs switch: nothing is grabbed automatically while it is on. */
  grabsPaused: () => boolean;
  /** Cuts off a manual search that starts now. */
  manualDeadline?: () => AbortSignal;
  now: () => number;
}

export interface SearchOptions {
  scope?: Scope;
  /** Looks for better Releases than the files held, rather than for what is missing. */
  upgrade?: boolean;
  /** Answer from the cache where it holds a group's answer: a retry. */
  fromCache?: boolean;
  how?: How;
  /** Why it ran, for the Log. */
  why?: string;
  /** Told when the search starts and each time an indexer has answered. */
  progress?: (now: Progress) => void;
}

/** How far a running search is. */
export interface Progress {
  /** What each Version is searched for. */
  wanted: Version[];
  /** The Releases seen so far, each counted once; at the end as many as the outcome's `entries`. */
  releases: number;
}

export interface Outcome {
  /** The Versions searched for. */
  searched: number[];
  /** Whether the indexers (or the cache) were asked. */
  asked: boolean;
  /** Whether that reached the indexers. */
  queried: boolean;
  grabbed: Sent[];
  failures: Failure[];
  /** Every Release the search saw. */
  entries: Entry[];
  /** What each Version's search was for. */
  wanted: Version[];
  /** The Versions not searched because an active Grab covers all they would be searched for. */
  covered: number[];
  /** The Versions something was picked for that was not sent, as Grabs are paused. */
  heldBack: number[];
  /** Planned Grabs that could not be sent, whose units nothing else took. */
  errors: unknown[];
}

const refKey = (r: EpisodeRef) => `${r.season}:${r.episode}`;

const nameOf = ({ title }: Subject) =>
  title.year ? `${title.title} (${title.year})` : title.title;

/** How many Releases a search saw and how many each reason rejected, from the reasons per Release. */
function tally(rejected: string[][]): string {
  const counts = new Map<string, number>();
  for (const code of rejected.flat())
    counts.set(code, (counts.get(code) ?? 0) + 1);
  const reasons = [...counts]
    .sort(([, a], [, b]) => b - a)
    .map(([code, n]) => `${code} ${n}`);
  return `${rejected.length} Releases, ${rejected.filter((r) => r.length).length} rejected${reasons.length ? ` (${reasons.join(", ")})` : ""}`;
}

/** A file as `decide` sees it. */
export function heldOf(
  file: HeldFile,
  version: SubjectVersion,
  kind: "movie" | "series",
): Held {
  const fits = !file.misfit;
  const done = fits && needsNoUpgrade(version.profile, kind, file);
  return { fits, original: file.original, score: file.score ?? 0, done };
}

/** What the plans leave for the next group: listed units no plan covers. */
function leftover(
  versions: Version[],
  plans: Pick<Plan, "resolution" | "covers">[],
): Version[] {
  return versions.flatMap((v) => {
    const covered = new Set(
      plans
        .filter((p) => p.resolution === v.resolution)
        .flatMap((p) => p.covers.map(refKey)),
    );
    const units = v.units.filter((u) => !u.unlisted && !covered.has(refKey(u)));
    return units.length ? [{ resolution: v.resolution, units }] : [];
  });
}

export function createSearch({
  store: { db },
  indexers,
  gather,
  send,
  cache,
  placeholders,
  takeIn,
  subjectOf,
  noteOffers,
  recordFacts,
  blocked,
  grabsPaused,
  manualDeadline = () => AbortSignal.timeout(manualDeadlineMs),
  now,
}: SearchDeps) {
  const activeGrabs = (titleId: number) =>
    db
      .query<{ version_id: number; episode_id: number | null }, [number]>(
        `SELECT g.version_id, ge.episode_id FROM grabs g LEFT JOIN grab_episodes ge ON ge.grab_id = g.id
         WHERE g.title_id = ? AND g.version_id IS NOT NULL AND g.state NOT IN ('imported', 'failed')`,
      )
      .all(titleId);

  /** The units each named Version is searched for, and the ids of those Versions. */
  function wantedOf(
    subject: Subject,
    versionIds: number[],
    scope: Scope,
    upgrade: boolean,
  ): { searched: number[]; versions: Version[]; covered: number[] } {
    const want = upgrade ? "filled" : "wanted";
    const active = activeGrabs(subject.title.id);
    const searched: number[] = [];
    const versions: Version[] = [];
    const inFlight: number[] = [];
    for (const v of subject.versions.filter((v) => versionIds.includes(v.id))) {
      const own = active.filter((g) => g.version_id === v.id);
      let units: Unit[];
      if (subject.title.kind === "movie") {
        if (subject.title.dropped === v.resolution) continue;
        const dateless =
          !upgrade && v.state === "unreleased" && subject.awaitingRelease;
        if (v.state !== want && !dateless) continue;
        const held = upgrade && v.file ? heldOf(v.file, v, "movie") : null;
        if (own.length) {
          if (!held?.done) inFlight.push(v.id);
          continue;
        }
        searched.push(v.id);
        units = held?.done ? [] : [{ season: 0, episode: 0, held }];
      } else {
        // An Upgrade sweep leaves a Version with a Wanted episode to the search for what is missing.
        if (
          upgrade &&
          !isNarrow(scope) &&
          subject.episodes.some(
            (e) => e.cells[v.resolution]?.state === "wanted",
          )
        )
          continue;
        searched.push(v.id);
        const covered = new Set(own.map((g) => g.episode_id));
        let waits = false;
        units = subject.episodes.flatMap((e) => {
          const cell = e.cells[v.resolution]!;
          if (
            cell.state !== want ||
            (upgrade && !wants(e, v.resolution)) ||
            !inScope(scope, e)
          )
            return [];
          const held =
            upgrade && cell.file ? heldOf(cell.file, v, "series") : null;
          const { notInPacks } = cell;
          if (held?.done) return [];
          if (covered.has(e.id)) {
            waits = true;
            return [];
          }
          return [{ season: e.season, episode: e.number, held, notInPacks }];
        });
        if (waits && !units.length) inFlight.push(v.id);
      }
      if (units.length) versions.push({ resolution: v.resolution, units });
    }
    return { searched, versions, covered: inFlight };
  }

  /** Whether an Upgrade search of the Version within scope has anything to look for. */
  function upgradable(
    titleId: number,
    versionId: number,
    scope: Scope,
  ): boolean {
    const subject = subjectOf(titleId);
    if (
      !subject ||
      (subject.title.kind === "movie" && subject.title.monitored !== 1)
    )
      return false;
    return wantedOf(subject, [versionId], scope, true).versions.length > 0;
  }

  /** The groups an automatic search asks in turn: one per Indexer Priority, or everyone at once while they share one. */
  function groups(): Group[] {
    const priorities = indexers.priorities();
    return priorities.length > 1 ? priorities : ["all"];
  }

  /** The scope's search of one season: the season, with the scope's episodes of it. */
  const inSeason = (scope: Scope, season: number, subject: Subject): Scope => ({
    season,
    episodeIds: subject.episodes
      .filter((e) => e.season === season && scope.episodeIds?.includes(e.id))
      .map((e) => e.id),
  });

  const merge = (failures: Failure[], more: Failure[]) =>
    failures.push(
      ...more.filter(
        (f) =>
          !failures.some(
            (x) =>
              x.indexerId === f.indexerId &&
              x.code === f.code &&
              x.message === f.message,
          ),
      ),
    );

  /**
   * What a group has for what the Versions are missing. A Series is asked once as a whole, then season by season unless
   * the whole answer already holds an acceptable pack of that season, so that packs compete with single episodes.
   */
  async function ask(
    subject: Subject,
    scope: Scope,
    versions: Version[],
    group: Group,
    how: How,
    onFound?: (releases: Found[]) => void,
  ): Promise<Omit<Gathered, "result">> {
    const askFor = (s: Scope) =>
      gather(subject, s, group, how, undefined, onFound);
    if (subject.title.kind === "movie") return askFor({});
    const seasons = [
      ...new Set(versions.flatMap((v) => v.units.map((u) => u.season))),
    ]
      .filter((n) => n !== 0 || isNarrow(scope))
      .sort((a, b) => a - b);
    const entries: Entry[] = [];
    const failures: Failure[] = [];
    const add = (found: Gathered) => {
      entries.push(...found.entries);
      merge(failures, found.failures);
      return found.entries;
    };
    const whole =
      !isNarrow(scope) && seasons.length > 1 ? add(await askFor({})) : [];
    const hasPack = (season: number) =>
      whole.some((e) => {
        const s = e.candidate.parsed.series;
        return (
          !!s &&
          (s.multiSeason
            ? season >= s.season
            : !!s.fullSeason && s.season === season) &&
          Object.values(e.candidate.verdicts).some((v) => v.accepted)
        );
      });
    // A pack already let down some of the season's episodes: they need a Release of their own.
    const needsSingles = (season: number) =>
      versions.some((v) =>
        v.units.some((u) => u.season === season && u.notInPacks),
      );
    for (const season of seasons)
      if (!hasPack(season) || needsSingles(season))
        add(await askFor(inSeason(scope, season, subject)));
    return { entries, failures };
  }

  const unpaused = (input: Input): Input => ({
    ...input,
    candidates: input.candidates.map((c): Candidate => ({
      ...c,
      indexerGrabsPaused: indexers.grabsPaused(c.indexerId),
    })),
  });

  /**
   * Grabs what `decide` planned from the entries, giving unlisted episodes their Placeholders first. A plan whose
   * Release an active Grab already has counts as sent.
   */
  async function grabPlans(
    titleId: number,
    plans: Plan[],
    entries: Map<string, Entry>,
    by: By,
    why: string | undefined,
    signal?: AbortSignal,
  ) {
    const grabbed: Sent[] = [];
    const sent: Plan[] = [];
    const failed: { plan: Plan; error: unknown }[] = [];
    let subject = subjectOf(titleId);
    for (const plan of plans) {
      if (!subject) break;
      const entry = [...entries.values()].find(
        (e) =>
          e.candidate === plan.candidate ||
          (e.release.guid === plan.candidate.guid &&
            e.release.indexerId === plan.candidate.indexerId),
      )!;
      try {
        const places =
          subject.title.kind === "series"
            ? plan.covers.map((r) => ({ season: r.season, number: r.episode }))
            : [];
        if (placeholders(subject, entry.release.title, places))
          subject = subjectOf(titleId)!;
        const covers = new Set(plan.covers.map(refKey));
        const episodes = episodesOf(entry.candidate.parsed, subject.episodes)
          .filter((e) => covers.has(`${e.season}:${e.number}`))
          .map((e) => e.id);
        const grab = await send(
          {
            subject,
            resolution: plan.resolution,
            entry,
            copies: [...entries.values()],
            episodes,
            upgrade: plan.upgrade,
            by,
            why,
          },
          signal,
        );
        if (grab) grabbed.push(grab);
        sent.push(plan);
      } catch (error) {
        signal?.throwIfAborted();
        failed.push({ plan, error });
      }
    }
    return { grabbed, sent, failed };
  }

  /** Says at debug why a search picked what it did for each Version. */
  function logDecision(
    subject: Subject,
    versions: Version[],
    weighed: Candidate[],
    picked: Plan[],
    failed: { plan: Plan; error: unknown }[],
    seen: Map<string, Entry>,
    paused: boolean,
  ): void {
    for (const { resolution } of versions)
      debug(() => {
        const reasons = weighed.map((c) => {
          const codes: string[] = rejections(resolution, c);
          return codes.length || !c.indexerGrabsPaused
            ? codes
            : ["indexer_grabs_paused"];
        });
        const picks = picked
          .filter((p) => p.resolution === resolution)
          .map((p) => {
            const name = seen.get(releaseKey(p.candidate))?.release.title;
            const error = failed.find((f) => f.plan === p)?.error;
            return `${name} (Score ${p.candidate.verdicts[resolution]?.score})${
              error === undefined
                ? ""
                : ` but could not grab it: ${error instanceof Error ? error.message : error}`
            }`;
          });
        const fit = reasons.filter((r) => !r.length).length;
        const none = fit
          ? `none: the ${fit} that fit are no better than the files held, or hold nothing Kestrel would grab by itself`
          : "none";
        return `search: ${nameOf(subject)} in ${resolutionName(resolution)}: ${tally(reasons)}; picked ${picks.join(", ") || none}${
          paused && picks.length ? ", not grabbed as Grabs are paused" : ""
        }`;
      });
  }

  /**
   * The automatic search for some of a Title's Versions: each group of indexers is asked only while the earlier ones
   * left something with nothing to grab, and what `decide` plans from each is grabbed at once.
   */
  async function run(
    titleId: number,
    versionIds: number[],
    {
      scope = {},
      upgrade = false,
      fromCache = false,
      how = {},
      why,
      progress,
    }: SearchOptions = {},
  ): Promise<Outcome> {
    const out: Outcome = {
      searched: [],
      asked: false,
      queried: false,
      grabbed: [],
      failures: [],
      entries: [],
      wanted: [],
      covered: [],
      heldBack: [],
      errors: [],
    };
    let subject = subjectOf(titleId);
    if (!subject) return out;
    const isSeries = subject.title.kind === "series";
    const { searched, versions, covered } = wantedOf(
      subject,
      versionIds,
      scope,
      upgrade,
    );
    out.searched = searched;
    out.wanted = versions;
    out.covered = covered;
    if (!versions.length) return out;
    out.asked = true;

    const finished = seasonsFinished(subject.episodes, now());
    const seen = new Map<string, Entry>();
    const counted = new Set<string>();
    const count = (releases: Found[]) => {
      for (const r of releases) counted.add(releaseKey(r));
      progress?.({ wanted: versions, releases: counted.size });
    };
    count([]);
    const sent: Pick<Plan, "resolution" | "covers">[] = [];
    const failed: { plan: Plan; error: unknown }[] = [];
    const weighed: Candidate[] = [];
    const picked: Plan[] = [];
    let left = versions;
    // Read once, before the first Grab.
    const paused = grabsPaused();
    for (const group of groups()) {
      // The cache may never have been asked for the single episodes a pack turned out to lack.
      const asksAgain = left.some((v) => v.units.some((u) => u.notInPacks));
      let found =
        fromCache && !asksAgain
          ? (cache.answer(titleId, group)?.filter((e) => !blocked(e.release)) ??
            null)
          : null;
      if (!found) {
        out.queried = true;
        const asked = await ask(
          subject,
          scope,
          left,
          group,
          how,
          progress && count,
        );
        merge(out.failures, asked.failures);
        found = asked.entries;
      }
      const round: Input = {
        versions: left.map((v) => ({
          resolution: v.resolution,
          units: [...v.units],
        })),
        candidates: [],
        seasonsFinished: finished,
      };
      for (const e of cache.withFeed(titleId, group, found)) {
        if (seen.has(entryKey(e)) || (e.rss && blocked(e.release))) continue;
        seen.set(entryKey(e), e);
        round.candidates.push(e.candidate);
      }
      count([...seen.values()].map((e) => e.release));
      if (isSeries && !upgrade) {
        planUnlisted(round, subject, scope, now());
        // An earlier group's plans may already hold an unlisted episode.
        for (const v of round.versions)
          v.units = v.units.filter(
            (u) =>
              !u.unlisted ||
              !sent.some(
                (p) =>
                  p.resolution === v.resolution &&
                  p.covers.some((r) => refKey(r) === refKey(u)),
              ),
          );
      }
      const input = unpaused(round);
      const plans = decide(input);
      weighed.push(...input.candidates);
      picked.push(...plans);
      // While Grabs are paused nothing is sent, and what would be grabbed still counts as covered.
      if (paused) sent.push(...plans);
      else {
        const done = await grabPlans(
          titleId,
          plans,
          seen,
          "by_search",
          why,
          how.signal,
        );
        out.grabbed.push(...done.grabbed);
        sent.push(...done.sent);
        failed.push(...done.failed);
        if (done.grabbed.length) subject = subjectOf(titleId)!;
      }
      left = leftover(left, sent);
      if (!left.length) break;
    }
    logDecision(subject, versions, weighed, picked, failed, seen, paused);
    out.entries = [...seen.values()];
    if (paused)
      out.heldBack = subject.versions
        .filter((v) => picked.some((p) => p.resolution === v.resolution))
        .map((v) => v.id);
    const after = subjectOf(titleId);
    if (!after) return out;
    noteOffers(
      after,
      {
        versions,
        candidates: out.entries.map((e) => e.candidate),
        seasonsFinished: finished,
      },
      out.entries,
    );
    recordFacts(after, out, scope, upgrade);
    out.errors = failed
      .filter(
        ({ plan }) =>
          leftover(
            [
              {
                resolution: plan.resolution,
                units: plan.covers.map((r) => ({ ...r, held: null })),
              },
            ],
            sent,
          ).length,
      )
      .map((f) => f.error);
    return out;
  }

  /** One search of a Title at a time: the next one plans from what the earlier one left. */
  const busy = new Map<number, Promise<unknown>>();
  function queued<T>(titleId: number, work: () => Promise<T>): Promise<T> {
    const next = (busy.get(titleId) ?? Promise.resolve()).then(work, work);
    const settled = next.catch(() => {});
    busy.set(titleId, settled);
    void settled.then(
      () => busy.get(titleId) === settled && busy.delete(titleId),
    );
    return next;
  }
  const search = (
    titleId: number,
    versionIds: number[],
    options?: SearchOptions,
  ) => queued(titleId, () => run(titleId, versionIds, options));

  /**
   * A Grab by hand of a Release a search listed. Its rejections refuse it unless `override` is set; a blocklisted one,
   * one for the other Version and one for a season TheTVDB does not list are refused whatever it says.
   */
  async function grab(
    titleId: number,
    resolution: Resolution,
    releaseId: string,
    override = false,
    signal?: AbortSignal,
  ): Promise<Sent> {
    const entry = cache.get(releaseId);
    let subject = subjectOf(titleId);
    if (!entry || entry.titleId !== titleId || !subject)
      throw new ReleaseExpired();
    const p = entry.candidate.parsed;
    const reasons = [
      ...new Set([
        ...rejections(resolution, entry.candidate),
        ...unlistedReasons(subject, p, now()),
        ...(blocked(entry.release) ? (["blocklisted"] as const) : []),
      ]),
    ];
    if (reasons.length && (!override || !reasons.every(overridable)))
      throw new Rejected(reasons);

    const named = namedEpisodes(p);
    if (
      named &&
      placeholders(
        subject,
        entry.release.title,
        named.numbers.map((number) => ({ season: named.season, number })),
      )
    )
      subject = subjectOf(titleId)!;
    const version = subject.versions.find((v) => v.resolution === resolution)!;
    const covered = episodesOf(p, subject.episodes);
    const upgrade =
      subject.title.kind === "series"
        ? covered.some((e) => e.cells[resolution]?.state === "filled")
        : !!version.file;
    const sent = await send(
      {
        subject,
        resolution,
        entry,
        episodes: covered.map((e) => e.id),
        upgrade,
        overridden: reasons.length > 0,
        by: "by_hand",
      },
      signal,
    );
    // Someone who grabs for a Version that left it out wants it there: without this an episode's Import would turn it down.
    const leftOut = covered
      .filter(
        (e) => e.dropped === resolution || (resolution === "uhd" && !e.uhd),
      )
      .map((e) => e.id);
    if (leftOut.length || subject.title.dropped === resolution)
      takeIn(titleId, resolution, leftOut);
    return sent!;
  }

  /** What manual searches were answered in full a moment ago, by what they asked. */
  const recent = new Map<
    string,
    { at: number; asked: number; lanes: Result[][] }
  >();

  /**
   * Every Release the enabled indexers offer for a Version, best first. A Series searched without a season is asked as
   * a whole and then for each aired season, since a season-less answer holds little past the first. Chosen episodes are
   * looked for in their whole season, unless it is only one. At the deadline, or when the caller's signal ends it, the
   * list is what came in until then. Without `fresh`, the same search made a moment ago answers.
   */
  async function releases(
    titleId: number,
    resolution: Resolution,
    scope: Scope = {},
    {
      signal: left,
      fresh = false,
    }: { signal?: AbortSignal; fresh?: boolean } = {},
  ) {
    const subject = subjectOf(titleId)!;
    const isSeries = subject.title.kind === "series";
    const chosen = subject.episodes.filter(
      (e) => scope.episodeIds?.length && inScope(scope, e),
    );
    let scopes: Scope[] = [{}];
    if (chosen.length)
      scopes = [...new Set(chosen.map((e) => e.season))].map((season) =>
        inSeason(scope, season, subject),
      );
    else if (isSeries && scope.season !== undefined) scopes = [scope];
    else if (isSeries)
      scopes.push(
        ...airedSeasons(subject.episodes, now()).map((season) => ({ season })),
      );

    for (const [key, { at }] of recent)
      if (now() - at >= reuseMs) recent.delete(key);
    const enabled = indexers.enabled();
    const key = JSON.stringify([
      titleId,
      enabled,
      scopes.map((s) => queryOf(subject, s)),
    ]);
    const known = fresh ? undefined : recent.get(key);
    const deadline = manualDeadline();
    const signal = left ? AbortSignal.any([left, deadline]) : deadline;
    const asked = new Set<number>();
    const seen = new Map<string, Entry>();
    const failures: Failure[] = [];
    // Each indexer goes through the scopes on its own, so one that does not answer keeps none of the others waiting.
    const lanes = await Promise.all(
      enabled.map(async ({ id }, lane) => {
        const results: Result[] = [];
        const failed: Failure[] = [];
        for (const [i, s] of scopes.entries()) {
          const found = await gather(
            subject,
            s,
            "all",
            {
              manual: true,
              only: id,
              spread: scopes[0]!.season === undefined,
              signal,
              asked,
            },
            known?.lanes[lane]![i],
          );
          results.push(found.result);
          // One that failed before the cut-off need not be named again as unfinished.
          if (!signal.aborted || !failed.length) merge(failed, found.failures);
          for (const e of found.entries)
            if (!seen.has(entryKey(e))) seen.set(entryKey(e), e);
        }
        failures.push(...failed);
        return results;
      }),
    );
    const answer = known ?? { at: now(), asked: asked.size, lanes };
    if (!failures.length) recent.set(key, answer);
    else recent.delete(key);
    const listed = cache.withFeed(titleId, "all", [...seen.values()]);
    // What RSS matched was scored when it was read: score it as the Title stands now.
    for (const e of listed.filter((e) => e.rss)) {
      const scored = scoreRelease(
        subject,
        e.release,
        blocked(e.release),
        now(),
      );
      if (scored) e.candidate = scored.candidate;
    }
    const inScopes = ({ candidate: { parsed: p } }: Entry) =>
      scopes.some(
        (s) =>
          scopeWants(s, p, subject.episodes) &&
          // A pack of several seasons holds its first and those after it.
          (!p.series?.multiSeason || p.series.season <= (s.season ?? Infinity)),
      );
    const items = listed.filter(inScopes).map((entry) => ({
      entry,
      score: entry.candidate.verdicts[resolution]?.score ?? 0,
      fits: fitsResolution(resolution, entry.candidate)
        ? ("this_version" as const)
        : entry.candidate.classKnown
          ? ("other_version" as const)
          : ("none" as const),
      rejections: [
        ...rejections(resolution, entry.candidate),
        ...unlistedReasons(subject, entry.candidate.parsed, now()),
      ],
    }));
    debug(
      () =>
        `search by hand: ${nameOf(subject)} in ${resolutionName(resolution)}: ${tally(items.map((i) => i.rejections))}`,
    );
    items.sort(
      (a, b) =>
        Number(a.rejections.length > 0) - Number(b.rejections.length > 0) ||
        b.score - a.score ||
        b.entry.release.publishDate - a.entry.release.publishDate,
    );
    return {
      items,
      failures,
      subject,
      searchedAt: answer.at,
      indexersAsked: answer.asked,
    };
  }

  return {
    search,
    releases,
    grab,
    grabPlans,
    unpaused,
    queued,
    decide,
    upgradable,
  };
}

export type Search = ReturnType<typeof createSearch>;
