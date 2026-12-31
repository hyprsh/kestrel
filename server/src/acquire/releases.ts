// The Releases searches found, scored and held for a while so that one can be grabbed by its id.
import type { Store } from "../db/store.ts";
import type { Found } from "../indexers/indexers.ts";
import { languageByName, parse, UNKNOWN } from "../release/index.ts";
import type { Kind, ParsedRelease } from "../release/types.ts";
import { Flag } from "../scoring/conditions.ts";
import { evaluate, type Title as ScoringTitle } from "../scoring/evaluate.ts";
import { classOfHeight } from "../scoring/resolution.ts";
import type { Candidate } from "./decide.ts";
import type { Subject } from "./subject.ts";

/** How long a search's Releases stay grabbable: a Grab by hand and a retry pick from this cache. */
export const cacheTtlMs = 6 * 60 * 60 * 1000;

/** The indexers one round of a search asks: those of one Indexer Priority, or all of them. */
export type Group = number | "all";

export const inGroup = (group: Group, e: Entry) =>
  group === "all" || e.release.indexerPriority === group;

export interface Entry {
  /** Names the Release in the cache. */
  id: string;
  titleId: number;
  at: number;
  release: Found;
  candidate: Candidate;
  /** An RSS read matched it to the Title; it came from no search. */
  rss?: boolean;
}

/** One Release, whichever order the search met it in. */
export const releaseKey = (r: Pick<Found, "indexerId" | "guid">) =>
  `${r.indexerId} ${r.guid}`;
export const entryKey = (e: Entry) => releaseKey(e.release);

/** Radarr's rule for one Release posted to two indexers: the same name, within two minutes and two megabytes. */
export const sameRelease = (
  a: { name: string; at: number; size: number },
  b: { name: string; at: number; size: number },
) =>
  a.name === b.name &&
  Math.abs(a.at - b.at) <= 120_000 &&
  Math.abs(a.size - b.size) <= 2 << 20;

interface Blocked {
  release_name: string;
  indexer_id: number | null;
  guid: string;
  published_at: number;
  size: number;
}

/** The same indexer's GUID, the same name posted at the same time, or the same Release on another indexer. */
export function createBlocked({ db }: Store) {
  return (r: Found): boolean =>
    db
      .query<Blocked, [number, string, string]>(
        "SELECT release_name, indexer_id, guid, published_at, size FROM blocklist WHERE (indexer_id = ? AND guid = ?) OR release_name = ?",
      )
      .all(r.indexerId, r.guid, r.title)
      .some((b) => {
        // Known by its name alone, as a reported file that came from no Grab is: any Release of that name is it.
        if (b.indexer_id === null && !b.published_at && !b.size)
          return b.release_name === r.title;
        if (b.indexer_id === r.indexerId)
          return (
            b.guid === r.guid ||
            (b.release_name === r.title && b.published_at === r.publishDate)
          );
        return sameRelease(
          { name: b.release_name, at: b.published_at, size: b.size },
          { name: r.title, at: r.publishDate, size: r.size },
        );
      });
}

/** Null for a name that cannot be read. */
export function parsed(name: string, kind: Kind): ParsedRelease | null {
  try {
    return parse(name, kind) ?? null;
  } catch {
    return null;
  }
}

const flags = (r: Found) =>
  (r.scene ? Flag.scene : 0) | (r.nuked ? Flag.nuked : 0);

/** Scores a parsed Release under the Profile of every Version of the Title. */
export function entryFor(
  subject: Subject,
  release: Found,
  p: ParsedRelease,
  title: ScoringTitle,
  blocked: boolean,
  at: number,
): Entry {
  const scored = {
    parsed: p,
    indexerLanguages: release.languages
      .map(languageByName)
      .filter((l) => l !== UNKNOWN),
    indexerFlags: flags(release),
    size: release.size,
    blocklisted: blocked,
  };
  const verdicts: Candidate["verdicts"] = {};
  for (const v of subject.versions)
    verdicts[v.resolution] = evaluate(scored, title, v.profile);
  return {
    id: crypto.randomUUID(),
    titleId: subject.title.id,
    at,
    release,
    candidate: {
      guid: release.guid,
      indexerId: release.indexerId,
      parsed: p,
      classKnown: classOfHeight(p.quality.quality.resolution) !== null,
      verdicts,
      publishedAt: release.publishDate,
      size: release.size,
      indexerPriority: release.indexerPriority,
    },
  };
}

export function createCache(now: () => number) {
  const entries = new Map<string, Entry>();
  /** When each group was last searched for a Title, so that an empty answer counts too. */
  const asked = new Map<number, Map<Group, number>>();
  const fresh = (at: number) => now() - at < cacheTtlMs;

  function prune(): void {
    for (const [id, e] of entries) if (!fresh(e.at)) entries.delete(id);
    for (const [title, groups] of asked) {
      for (const [group, at] of groups) if (!fresh(at)) groups.delete(group);
      if (!groups.size) asked.delete(title);
    }
  }

  const of = (titleId: number) =>
    [...entries.values()]
      .filter((e) => e.titleId === titleId && fresh(e.at))
      .sort((a, b) => a.at - b.at);

  return {
    /** What a search of the group found for a Title. */
    put(titleId: number, group: Group, found: Entry[]): void {
      prune();
      for (const e of found) entries.set(e.id, e);
      (asked.get(titleId) ?? asked.set(titleId, new Map()).get(titleId)!).set(
        group,
        now(),
      );
    },

    /** What an RSS read matched to a Title. A feed is no full answer, and a Release already held is kept as it is. */
    putFeed(titleId: number, found: Entry[]): void {
      prune();
      const have = new Set(of(titleId).map(entryKey));
      for (const e of found) {
        if (have.has(entryKey(e))) continue;
        have.add(entryKey(e));
        entries.set(e.id, { ...e, rss: true });
      }
    },

    get(id: string): Entry | undefined {
      const e = entries.get(id);
      return e && fresh(e.at) ? e : undefined;
    },

    of,

    /** `found` with what RSS matched to the Title in this group added. */
    withFeed(titleId: number, group: Group, found: Entry[]): Entry[] {
      const have = new Set(found.map(entryKey));
      return [
        ...found,
        ...of(titleId).filter(
          (e) => e.rss && inGroup(group, e) && !have.has(entryKey(e)),
        ),
      ];
    },

    /** The group's answer for a Title as a search gave it, or null when the cache does not hold one. */
    answer(titleId: number, group: Group): Entry[] | null {
      const searched = of(titleId).filter((e) => !e.rss);
      const held = searched.filter((e) => inGroup(group, e));
      const when = asked.get(titleId);
      const has =
        searched.length > 0 &&
        (group === "all" ||
          held.length > 0 ||
          [group, "all" as const].some(
            (g) => when?.has(g) && fresh(when.get(g)!),
          ));
      return has ? held : null;
    },

    /** Scoring changed: what is held was judged by the old rules. */
    clear(): void {
      entries.clear();
      asked.clear();
    },
  };
}

export type Cache = ReturnType<typeof createCache>;
