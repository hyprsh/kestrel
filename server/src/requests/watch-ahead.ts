import { markRef } from "../plugins/media-server.ts";
// Watch-ahead: a Series Request asks for one season at a time. Once anyone on the household's Silo has played 2
// episodes of the newest season it holds, the next season is added. Every pass decides from the Request's seasons and
// the plays stored, so a pass that missed or failed loses nothing. The seasons Free up space deleted as "all but season
// 1" come back by the same rule.
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import type { Returns } from "../space/returns.ts";
import type { Requests } from "./requests.ts";

/** How many different episodes of the newest season must have been played before the next one is added. */
const watched = 2;

export interface WatchAheadDeps {
  store: Store;
  history: History;
  requests: Requests;
  returns: Pick<Returns, "next" | "isWaiting" | "bringBack">;
  /** The name of the Silo instance set for Watch-ahead; null switches it off. */
  instance: () => string | null;
  /** Whether Watch-ahead is the household's choice too, and not only a single Request's: then deleted seasons come back. */
  on: () => boolean;
  kickSearch: () => void;
}

export function createWatchAhead({
  store: { db },
  history,
  requests,
  returns,
  instance,
  on,
  kickSearch,
}: WatchAheadDeps) {
  const trigger = { kind: "rule", actor: null, via: "watch ahead" } as const;

  /** How many different episodes of a season were played on the named Silo since then. */
  const playedSince = (
    titleId: number,
    season: number,
    since: number,
    name: string,
  ) =>
    db
      .query<{ n: number }, [number, number, number, string]>(
        `SELECT count(DISTINCT p.episode) AS n FROM plays p JOIN titles t ON t.tvdb_id = p.tvdb_id WHERE t.id = ? AND p.kind = 'episode' AND p.season = ? AND p.completed = 1 AND p.ref NOT LIKE '${markRef}%' AND p.ended_at >= ? AND p.instance_id = (SELECT id FROM plugin_instances WHERE name = ?)`,
      )
      .get(titleId, season, since, name)!.n;

  /** Brings back the next deleted season after one that has been played enough, at most one of each Series. */
  async function bringBack(name: string): Promise<number> {
    const back = new Set<number>();
    for (const { titleId, season, since, after } of returns.next()) {
      if (back.has(titleId)) continue;
      if (playedSince(titleId, after, since, name) < watched) continue;
      if (!(await returns.bringBack(titleId, season))) continue;
      history.record({
        kind: "watch_ahead",
        titleId,
        message: `Watch-ahead brought back season ${season}`,
        trigger,
        reason: `watch ahead: season ${season} was deleted to free up space, and season ${after} is being watched`,
      });
      back.add(titleId);
    }
    return back.size;
  }

  /** Adds seasons for as long as the newest one has been played enough and TheTVDB lists a later one. */
  function advance(
    { id, titleId, seasons }: ReturnType<Requests["watchAheads"]>[number],
    first: number,
    name: string,
  ): number {
    let newest = Math.max(0, ...seasons); // Specials never count
    let added = 0;
    while (newest > 0) {
      const played = playedSince(titleId, newest, first, name);
      if (played < watched) break;
      const next = db
        .query<{ number: number }, [number, number]>(
          "SELECT number FROM seasons WHERE title_id = ? AND number > ? ORDER BY number LIMIT 1",
        )
        .get(titleId, newest)?.number;
      if (next === undefined) break; // TheTVDB lists no later season yet: a later pass adds it
      if (returns.isWaiting(titleId, next)) break; // Deleted since: older plays do not bring it back
      requests.addSeason(id, titleId, next);
      history.record({
        kind: "watch_ahead",
        titleId,
        requestId: id,
        message: `Watch-ahead added season ${next}`,
        trigger,
        reason: `watch ahead: season ${next} is the next after the one being watched`,
      });
      newest = next;
      added++;
    }
    return added;
  }

  return async function pass(): Promise<void> {
    const name = instance();
    const waiting = on() && returns.next().length > 0;
    if (!name || (!waiting && !requests.watchAheads().length)) return;
    if (!db.query("SELECT 1 FROM plugin_instances WHERE name = ?").get(name))
      throw new Error(`there is no plugin instance named "${name}"`);
    let added = waiting ? await bringBack(name) : 0;
    // Plays from before the first Watch-ahead Request there ever was do not count.
    const { first } = db
      .query<{ first: number | null }, []>(
        "SELECT min(created_at) AS first FROM requests WHERE watch_ahead = 1",
      )
      .get()!;
    // Read only now: a season brought back is theirs too.
    for (const ask of requests.watchAheads())
      added += advance(ask, first ?? 0, name);
    if (added) kickSearch();
  };
}
