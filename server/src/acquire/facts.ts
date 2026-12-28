// What the last search of a Version, or of one of its episodes, found.
import type { Store } from "../db/store.ts";
import { type Candidate, type Rejection, rejections } from "./decide.ts";
import { episodesOf, isNarrow, type Scope } from "./episodes.ts";
import type { Outcome } from "./search.ts";
import type { Subject } from "./subject.ts";

export type SearchEnd = "grabbed" | "nothing_fit" | "no_indexer" | "error";

/** How many of a search's Releases each rejection applied to, the most common first. */
export interface ReasonCount {
  code: Rejection;
  /** For a language rejection of Releases in one language, which. */
  detail?: string;
  count: number;
}

function reasonCounts(
  candidates: Candidate[],
  resolution: "hd" | "uhd",
): ReasonCount[] {
  const counts = new Map<string, ReasonCount>();
  for (const c of candidates) {
    for (const code of rejections(resolution, c)) {
      const languages = c.verdicts[resolution]?.languages ?? [];
      const detail =
        code === "language" && languages.length === 1
          ? languages[0]!.name
          : undefined;
      const key = `${code} ${detail ?? ""}`;
      const found =
        counts.get(key) ??
        counts
          .set(key, { code, ...(detail && { detail }), count: 0 })
          .get(key)!;
      found.count++;
    }
  }
  return [...counts.values()].sort(
    (a, b) =>
      b.count - a.count || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  );
}

/** What a search came to for a Version it searched. */
export function searchEnd(
  versionId: number,
  out: Outcome,
  enabledIndexers: number,
): SearchEnd {
  if (out.grabbed.some((g) => g.versionId === versionId)) return "grabbed";
  if (out.errors.length) return "error";
  if (!enabledIndexers) return "no_indexer";
  return out.failures.length && !out.entries.length ? "error" : "nothing_fit";
}

/** Why a search of a Version could not do its job; undefined when it grabbed or found nothing that fits. */
export function searchFailure(
  versionId: number,
  out: Outcome,
  enabledIndexers: number,
): string | undefined {
  if (!out.searched.includes(versionId)) return undefined;
  const end = searchEnd(versionId, out, enabledIndexers);
  if (end === "no_indexer") return "No indexer is enabled";
  if (end !== "error") return undefined;
  const [error] = out.errors;
  if (error === undefined) return "The indexers did not answer";
  return error instanceof Error ? error.message : String(error);
}

export function createFacts({
  store: { db },
  enabledIndexers,
  now,
}: {
  store: Store;
  enabledIndexers: () => number;
  now: () => number;
}) {
  return function record(
    subject: Subject,
    out: Outcome,
    scope: Scope,
    upgrade: boolean,
  ): void {
    const save = db.query(
      `INSERT OR REPLACE INTO searches (version_id, episode_id, at, releases, outcome, reasons, upgrade) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const byEpisode = new Map<number, Candidate[]>();
    for (const e of out.entries) {
      for (const episode of episodesOf(e.candidate.parsed, subject.episodes))
        (
          byEpisode.get(episode.id) ??
          byEpisode.set(episode.id, []).get(episode.id)!
        ).push(e.candidate);
    }
    db.transaction(() => {
      for (const versionId of out.searched) {
        const version = subject.versions.find((v) => v.id === versionId);
        if (!version) continue;
        const end = searchEnd(versionId, out, enabledIndexers());
        const write = (episodeId: number | null, candidates: Candidate[]) =>
          save.run(
            versionId,
            episodeId,
            now(),
            candidates.length,
            end,
            JSON.stringify(reasonCounts(candidates, version.resolution)),
            upgrade ? 1 : 0,
          );
        // A search narrowed to a season or episodes saw only part of the Version.
        if (!isNarrow(scope))
          write(
            null,
            out.entries.map((e) => e.candidate),
          );
        if (subject.title.kind !== "series") continue;
        const wanted = out.wanted.find(
          (v) => v.resolution === version.resolution,
        );
        for (const unit of wanted?.units ?? []) {
          const episode = subject.episodes.find(
            (e) => e.season === unit.season && e.number === unit.episode,
          );
          if (episode) write(episode.id, byEpisode.get(episode.id) ?? []);
        }
      }
    })();
  };
}
