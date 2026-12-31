// The Log's line for a search of one Version. The web reads the message's scope, resolution and result, and `data`.
import type { Store } from "../db/store.ts";
import { type History, resolutionName } from "../history/history.ts";
import type { Scope } from "./episodes.ts";
import type { SearchEnd } from "./facts.ts";

export interface Searched {
  /** Who searched: "Searched", "Searched by hand". */
  said: string;
  titleId: number;
  versionId: number;
  scope?: Scope;
  why: string;
  /** What it came to, in words; a search that threw has `failure` in its place. */
  tail?: string;
  failure?: string;
  /** Every Release the search saw. Left out where it threw. */
  releases?: number;
  grabbed: number;
  /** Something was picked that was not sent, as Grabs are paused. */
  heldBack?: boolean;
  result: SearchEnd;
}

const two = (n: number) => String(n).padStart(2, "0");

export function createSearchLog({
  store: { db },
  history,
}: {
  store: Store;
  history: History;
}) {
  /** `S05`, `S01E02`, or empty for the whole Title. */
  function scopeName(scope: Scope = {}): string {
    const [only, more] = scope.episodeIds ?? [];
    if (only !== undefined && more === undefined) {
      const e = db
        .query<{ season: number; number: number }, [number]>(
          "SELECT season, number FROM episodes WHERE id = ?",
        )
        .get(only);
      if (e) return `S${two(e.season)}E${two(e.number)}`;
    }
    return scope.season === undefined ? "" : `S${two(scope.season)}`;
  }

  return ({
    said,
    titleId,
    versionId,
    scope,
    why,
    tail,
    failure,
    releases,
    grabbed,
    heldBack,
    result,
  }: Searched): void => {
    const version = db
      .query<{ resolution: "hd" | "uhd" }, [number]>(
        "SELECT resolution FROM versions WHERE id = ?",
      )
      .get(versionId);
    if (!version) return;
    const label = scopeName(scope);
    const where = `${said}${label ? ` for ${label}` : ""} in ${resolutionName(version.resolution)}`;
    history.record({
      kind: "search",
      titleId,
      versionId,
      message:
        failure === undefined
          ? `${where}: ${tail}`
          : `${where} and failed: ${failure}`,
      reason: why,
      data: {
        scope: label,
        resolution: version.resolution,
        releases,
        grabbed,
        held_back: heldBack || undefined,
        result,
      },
    });
  };
}

export type SearchLog = ReturnType<typeof createSearchLog>;
