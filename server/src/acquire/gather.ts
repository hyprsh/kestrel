// Asking the indexers for a Title, keeping the Releases that are about it and scoring them.
import type {
  Failure,
  Found,
  How,
  Indexers,
  Query,
  Result,
} from "../indexers/indexers.ts";
import type { Title as ScoringTitle } from "../scoring/evaluate.ts";
import {
  episodesOf,
  resolveDaily,
  type Scope,
  scopeWants,
} from "./episodes.ts";
import { normalize } from "./names.ts";
import {
  type Cache,
  type Entry,
  entryFor,
  type Group,
  parsed,
} from "./releases.ts";
import type { Subject } from "./subject.ts";
import { titlesOf, wrongShow } from "./wrongshow.ts";
import { fitsResolution } from "./decide.ts";

export interface Gathered {
  entries: Entry[];
  failures: Failure[];
  /** What the indexers answered, which `gather` can read again. */
  result: Result;
}

export interface GatherDeps {
  indexers: Pick<Indexers, "search" | "searchGroup" | "markFit">;
  cache: Cache;
  blocked: (r: Result["releases"][number]) => boolean;
  markReleaseSeen: (titleId: number) => void;
  now: () => number;
}

/** A scoped search asks for the season, and for the episode when the scope names exactly one. */
function scopeQuery(
  scope: Scope,
  subject: Subject,
): Pick<Query, "season" | "episode"> {
  if (scope.season === undefined) return {};
  const only =
    scope.episodeIds?.length === 1
      ? subject.episodes.find(
          (e) => e.id === scope.episodeIds![0] && e.season === scope.season,
        )
      : undefined;
  return { season: String(scope.season), episode: only && String(only.number) };
}

/** What the indexers are asked for a Title within a scope. */
export function queryOf(subject: Subject, scope: Scope): Query {
  const { title } = subject;
  const isSeries = title.kind === "series";
  return {
    media: isSeries ? "tv" : "movie",
    imdbId: title.imdb_id ?? undefined,
    titles: subject.searchNames,
    ...(isSeries
      ? { tvdbId: title.tvdb_id ?? undefined, ...scopeQuery(scope, subject) }
      : {
          tmdbId: title.tmdb_id ?? undefined,
          year: title.year ?? undefined,
        }),
  };
}

/**
 * One Release as the Title sees it: parsed, scored under every Version's Profile and, for a Series, checked for being
 * another show. Null for a name that cannot be read or, for a Series, a daily episode nothing answers to.
 */
export function scoreRelease(
  subject: Subject,
  release: Found,
  blocked: boolean,
  at: number,
  orig = parsed(release.title, subject.title.kind),
): Entry | null {
  const { title, episodes } = subject;
  if (!orig) return null;
  const scoring: ScoringTitle = {
    name: title.title,
    year: title.year ?? 0,
    originalLanguage: subject.originalLanguage,
  };
  if (title.kind === "movie")
    return entryFor(subject, release, orig, scoring, blocked, at);
  const p = resolveDaily(orig, episodes);
  if (!p) return null;
  const s = p.series;
  const held = episodesOf(p, episodes);
  const entry = entryFor(
    subject,
    release,
    p,
    {
      ...scoring,
      episodeTitles:
        s && !s.fullSeason ? held.map((e) => e.name).filter(Boolean) : [],
      seasonEpisodes: s?.fullSeason && !s.multiSeason ? held.length : 0,
    },
    blocked,
    at,
  );
  const why = wrongShow(subject, release.byId, orig, p, at);
  if (why.length) {
    for (const verdict of Object.values(entry.candidate.verdicts))
      Object.assign(verdict, {
        accepted: false,
        rejections: [...verdict.rejections, ...why],
      });
  }
  return entry;
}

export function createGather({
  indexers,
  cache,
  blocked,
  markReleaseSeen,
  now,
}: GatherDeps) {
  return async function gather(
    subject: Subject,
    scope: Scope,
    group: Group,
    how: How = {},
    /** An earlier answer to the same question, read again as the Title stands now instead of asking the indexers. */
    known?: Result,
    /** Told what each indexer found for the scope as soon as it has answered. */
    onFound?: (entries: Entry[]) => void,
  ): Promise<Gathered> {
    const { title, episodes } = subject;
    const isSeries = title.kind === "series";
    const query = queryOf(subject, scope);
    const named = (names: string[]) =>
      names.some((t) => subject.names.has(normalize(t)));
    /** The Release scored, or null when it is not about the Title or not within the scope. */
    function read(release: Found, block: boolean): Entry | null {
      const orig = parsed(release.title, title.kind);
      if (!orig) return null;
      // A text hit may be some other Title; a Movie's year may be off by one.
      if (!release.byId) {
        if (
          isSeries
            ? !named(titlesOf(orig))
            : !named(orig.titles) ||
              (orig.year && title.year && Math.abs(orig.year - title.year) > 1)
        )
          return null;
      }
      const entry = scoreRelease(subject, release, block, now(), orig);
      return entry &&
        (!isSeries || scopeWants(scope, entry.candidate.parsed, episodes))
        ? entry
        : null;
    }

    /** What was read for `onFound`, so that nothing is scored twice. */
    const early = new Map<Found, { entry: Entry | null; block: boolean }>();
    const asking: How = onFound
      ? {
          ...how,
          answered(releases) {
            for (const r of releases) {
              const block = blocked(r);
              early.set(r, { entry: read(r, block), block });
            }
            onFound(releases.flatMap((r) => early.get(r)!.entry ?? []));
          },
        }
      : how;
    const result =
      known ??
      (group === "all"
        ? await indexers.search(query, asking)
        : await indexers.searchGroup(query, group, asking));

    const found: Entry[] = [];
    const at = now();
    for (const release of result.releases) {
      const block = blocked(release);
      const before = early.get(release);
      // It may have been blocklisted while the other indexers were still answering.
      const entry =
        before?.block === block ? before.entry : read(release, block);
      if (entry) found.push(Object.assign(entry, { at }));
    }

    // A Movie with no release date counts as released once any Release for it is seen.
    if (found.length && subject.awaitingRelease) markReleaseSeen(title.id);
    const fitting = new Set(
      found
        .filter((e) =>
          subject.versions.some(
            (v) =>
              e.candidate.classKnown &&
              fitsResolution(v.resolution, e.candidate),
          ),
        )
        .map((e) => e.release.indexerId),
    );
    indexers.markFit(result.searches, fitting);
    cache.put(title.id, group, found);
    return { entries: found, failures: result.failures, result };
  };
}

export type Gather = ReturnType<typeof createGather>;
