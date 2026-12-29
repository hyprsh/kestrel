// Watch-ahead: a Series Request asks for one season at a time. Once anyone on the household's Silo has played 2
// episodes of the newest season it holds, the next season is added. Every pass decides from the Request's seasons and
// the plays stored, so a pass that missed or failed loses nothing.
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import type { Requests } from "./requests.ts";

/** How many different episodes of the newest season must have been played before the next one is added. */
const watched = 2;

export interface WatchAheadDeps {
  store: Store;
  history: History;
  requests: Requests;
  /** The name of the Silo instance set for Watch-ahead; null switches it off. */
  instance: () => string | null;
  kickSearch: () => void;
}

export function createWatchAhead({
  store: { db },
  history,
  requests,
  instance,
  kickSearch,
}: WatchAheadDeps) {
  /** Adds seasons for as long as the newest one has been played enough and TheTVDB lists a later one. */
  function advance(
    { id, titleId, seasons }: ReturnType<Requests["watchAheads"]>[number],
    since: number,
  ): number {
    let newest = Math.max(0, ...seasons); // Specials never count
    let added = 0;
    while (newest > 0) {
      const played = db
        .query<{ n: number }, [number, number, number]>(
          "SELECT count(DISTINCT p.episode) AS n FROM plays p JOIN titles t ON t.tvdb_id = p.tvdb_id WHERE t.id = ? AND p.kind = 'episode' AND p.season = ? AND p.completed = 1 AND p.ended_at >= ?",
        )
        .get(titleId, newest, since)!.n;
      if (played < watched) break;
      const next = db
        .query<{ number: number }, [number, number]>(
          "SELECT number FROM seasons WHERE title_id = ? AND number > ? ORDER BY number LIMIT 1",
        )
        .get(titleId, newest)?.number;
      if (next === undefined) break; // TheTVDB lists no later season yet: a later pass adds it
      requests.addSeason(id, titleId, next);
      history.record({
        kind: "watch_ahead",
        titleId,
        requestId: id,
        message: `Watch-ahead added season ${next}`,
        trigger: { kind: "rule", actor: null, via: "watch ahead" },
        reason: `watch ahead: season ${next} is the next after the one being watched`,
      });
      newest = next;
      added++;
    }
    return added;
  }

  return function pass(): void {
    const asks = instance() ? requests.watchAheads() : [];
    if (!asks.length) return;
    // Plays from before the oldest Watch-ahead Request do not count for it.
    const since = Math.min(...asks.map((a) => a.createdAt));
    const added = asks.reduce((sum, ask) => sum + advance(ask, since), 0);
    if (added) kickSearch();
  };
}
