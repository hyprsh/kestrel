// The RSS sweep: matches the indexers' feeds against the Library and grabs what `decide` picks.
import type { Store } from "../db/store.ts";
import type { Failure, Found, Indexers } from "../indexers/indexers.ts";
import type { Input, Unit, Version } from "./decide.ts";
import { seasonsFinished } from "./episodes.ts";
import { scoreRelease } from "./gather.ts";
import type { Sent } from "./grab.ts";
import { normalize } from "./names.ts";
import { type Cache, type Entry, entryKey, parsed } from "./releases.ts";
import { heldOf, type Search } from "./search.ts";
import type { Subject } from "./subject.ts";
import { planUnlisted } from "./unlisted.ts";
import { titlesOf } from "./wrongshow.ts";
import { wants } from "../library/rules.ts";

export interface RssDeps {
  store: Store;
  indexers: Pick<Indexers, "rss">;
  searches: Pick<Search, "grabPlans" | "unpaused" | "queued" | "decide">;
  cache: Cache;
  subjectOf: (titleId: number) => Subject | null;
  noteOffers: (subject: Subject, input: Input, entries: Entry[]) => void;
  blocked: (release: Found) => boolean;
  markReleaseSeen: (titleId: number) => void;
  grabsPaused: () => boolean;
  now: () => number;
}

interface Named {
  id: number;
  kind: "movie" | "series";
  year: number | null;
  imdb_id: string | null;
  tmdb_id: number | null;
  tvdb_id: number | null;
}

export function createRss({
  store: { db },
  indexers,
  searches,
  cache,
  subjectOf,
  noteOffers,
  blocked,
  markReleaseSeen,
  grabsPaused,
  now,
}: RssDeps) {
  /** The feed's Releases by the monitored Titles they name or carry the ID of. */
  function match(feed: Found[]): Map<number, Found[]> {
    const titles = db
      .query<Named & { name: string }, []>(
        `WITH monitored AS (SELECT * FROM titles t WHERE (t.kind = 'movie' AND t.monitored = 1)
                              OR (t.kind = 'series' AND EXISTS (SELECT 1 FROM episodes e WHERE e.title_id = t.id AND e.monitored = 1)))
         SELECT id, kind, year, imdb_id, tmdb_id, tvdb_id, name FROM (
           SELECT *, title AS name FROM monitored UNION SELECT *, original_title FROM monitored UNION SELECT *, primary_title FROM monitored
           UNION SELECT m.*, a.alias FROM monitored m JOIN title_aliases a ON a.title_id = m.id)`,
      )
      .all();
    const byName = new Map<string, Named[]>();
    for (const t of titles) {
      const key = `${t.kind} ${normalize(t.name)}`;
      const list = byName.get(key) ?? byName.set(key, []).get(key)!;
      if (!list.some((x) => x.id === t.id)) list.push(t);
    }
    const all = new Map(titles.map((t) => [t.id, t]));

    const out = new Map<number, Found[]>();
    for (const release of feed) {
      const kind = release.media === "tv" ? "series" : "movie";
      const p = parsed(release.title, kind);
      if (!p) continue;
      const hits = new Set<number>();
      for (const name of titlesOf(p)) {
        for (const t of byName.get(`${kind} ${normalize(name)}`) ?? []) {
          if (
            kind === "movie" &&
            p.year &&
            t.year &&
            Math.abs(p.year - t.year) > 1
          )
            continue;
          hits.add(t.id);
        }
      }
      for (const t of all.values()) {
        if (t.kind !== kind) continue;
        if (
          (release.imdbId && release.imdbId === t.imdb_id) ||
          (kind === "movie"
            ? release.tmdbId && release.tmdbId === t.tmdb_id
            : release.tvdbId && release.tvdbId === t.tvdb_id)
        )
          hits.add(t.id);
      }
      // A Movie name without a year that fits several Titles (a remake) is a guess.
      if (kind === "movie" && !p.year && hits.size > 1) continue;
      for (const id of hits)
        (out.get(id) ?? out.set(id, []).get(id)!).push(release);
    }
    return out;
  }

  /** What each Version of a Title would take: anything that improves on it, released or not. */
  function versionsOf(subject: Subject): Version[] {
    const active = db
      .query<{ version_id: number; episode_id: number | null }, [number]>(
        `SELECT g.version_id, ge.episode_id FROM grabs g LEFT JOIN grab_episodes ge ON ge.grab_id = g.id
         WHERE g.title_id = ? AND g.version_id IS NOT NULL AND g.state NOT IN ('imported', 'failed')`,
      )
      .all(subject.title.id);
    return subject.versions.flatMap((v) => {
      if (subject.title.dropped === v.resolution) return [];
      const own = active.filter((g) => g.version_id === v.id);
      let units: Unit[];
      if (subject.title.kind === "movie") {
        units = own.length
          ? []
          : [
              {
                season: 0,
                episode: 0,
                held: v.file ? heldOf(v.file, v, "movie") : null,
              },
            ];
      } else {
        const covered = new Set(own.map((g) => g.episode_id));
        units = subject.episodes.flatMap((e) => {
          const cell = e.cells[v.resolution]!;
          if (!wants(e, v.resolution) || covered.has(e.id)) return [];
          return [
            {
              season: e.season,
              episode: e.number,
              notInPacks: cell.notInPacks,
              held:
                cell.state === "filled" && cell.file
                  ? heldOf(cell.file, v, "series")
                  : null,
            },
          ];
        });
      }
      return units.length ? [{ resolution: v.resolution, units }] : [];
    });
  }

  async function forTitle(
    titleId: number,
    releases: Found[],
    signal?: AbortSignal,
  ): Promise<{ grabbed: Sent[]; errors: unknown[] }> {
    const subject = subjectOf(titleId);
    if (!subject) return { grabbed: [], errors: [] };
    const at = now();
    if (subject.awaitingRelease) markReleaseSeen(titleId);
    const versions = versionsOf(subject);
    if (!versions.length) return { grabbed: [], errors: [] };
    const entries = new Map<string, Entry>();
    for (const release of releases) {
      const entry = scoreRelease(subject, release, blocked(release), at);
      if (entry) entries.set(entryKey(entry), entry);
    }
    const found = [...entries.values()];
    cache.putFeed(titleId, found);
    const input: Input = {
      versions,
      candidates: found.map((e) => e.candidate),
      seasonsFinished: seasonsFinished(subject.episodes, at),
    };
    noteOffers(subject, input, found);
    if (grabsPaused()) return { grabbed: [], errors: [] };
    const round: Input = {
      ...input,
      versions: versions.map((v) => ({ ...v, units: [...v.units] })),
    };
    if (subject.title.kind === "series") planUnlisted(round, subject, {}, at);
    const done = await searches.grabPlans(
      titleId,
      searches.decide(searches.unpaused(round)),
      entries,
      "by_rss",
      undefined,
      signal,
    );
    return { grabbed: done.grabbed, errors: done.failed.map((f) => f.error) };
  }

  /** One read of every feed. An active Grab's units are left alone, so the same feed again changes nothing. */
  return async function sync(
    signal?: AbortSignal,
  ): Promise<{ grabbed: Sent[]; failures: Failure[]; errors: unknown[] }> {
    const { releases, failures } = await indexers.rss({ signal });
    const grabbed: Sent[] = [];
    const errors: unknown[] = [];
    for (const [titleId, own] of releases.length ? match(releases) : []) {
      signal?.throwIfAborted();
      try {
        const done = await searches.queued(titleId, () =>
          forTitle(titleId, own, signal),
        );
        grabbed.push(...done.grabbed);
        errors.push(...done.errors);
      } catch (error) {
        signal?.throwIfAborted();
        errors.push(error);
      }
    }
    return { grabbed, failures, errors };
  };
}
