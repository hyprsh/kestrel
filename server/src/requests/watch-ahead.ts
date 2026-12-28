// Watch-ahead: a Series Request asks for one season at a time. Once anyone on the household's Silo has played 2
// episodes of the newest season it holds, the next season is added. Every pass decides from the Request's seasons and
// the plays stored, so a pass that missed or failed loses nothing.
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import type { createInstances } from "../plugins/instances.ts";
import { hasPlayHistory, type PlayHistory } from "../plugins/media-server.ts";
import { type Connection, PluginError } from "../plugins/plugin.ts";
import type { Requests } from "./requests.ts";

/** How many different episodes of the newest season must have been played before the next one is added. */
const watched = 2;

export interface WatchAheadDeps {
  store: Store;
  history: History;
  requests: Requests;
  instances: ReturnType<typeof createInstances>;
  /** The name of the instance whose play history counts; null switches Watch-ahead off. */
  instance: () => string | null;
  kickSearch: () => void;
  now?: () => number;
}

export function createWatchAhead({
  store: { db },
  history,
  requests,
  instances,
  instance,
  kickSearch,
  now = Date.now,
}: WatchAheadDeps) {
  /** A show's TheTVDB id, asked once and remembered; null for a show without one, or one the server no longer has. */
  async function tvdbOf(
    instanceId: number,
    server: PlayHistory,
    conn: Connection,
    key: string,
    signal?: AbortSignal,
  ): Promise<number | null> {
    const known = db
      .query<{ tvdb_id: number | null }, [number, string]>(
        "SELECT tvdb_id FROM plex_shows WHERE instance_id = ? AND show_key = ?",
      )
      .get(instanceId, key);
    if (known) return known.tvdb_id;
    const guids = await server.showGuids(conn, key, signal).catch((error) => {
      if (error instanceof PluginError && error.code === "not_found") return [];
      throw error;
    });
    const id =
      Number(guids.map((g) => /^tvdb:\/\/(\d+)/.exec(g)?.[1]).find(Boolean)) ||
      null;
    db.query(
      "INSERT OR REPLACE INTO plex_shows (instance_id, show_key, tvdb_id, resolved_at) VALUES (?, ?, ?, ?)",
    ).run(instanceId, key, id, now());
    return id;
  }

  /** Stores what was played since the last read, and moves that point on in the same write. */
  async function readPlays(
    name: string,
    since: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const found = instances.list().find((i) => i.name === name);
    if (!found) throw new Error(`there is no plugin instance named "${name}"`);
    const { plugin, connection } = instances.resolve(
      found.pluginId,
      found.id,
      undefined,
      false,
    );
    const server = plugin as PlayHistory;
    if (!hasPlayHistory(server))
      throw new Error(`the plugin of instance "${name}" cannot list plays`);
    const position = db
      .query<{ viewed_at: number }, [number]>(
        "SELECT viewed_at FROM plex_history_position WHERE instance_id = ?",
      )
      .get(found.id);
    const { items, through } = await server.plays(
      connection,
      Math.max(since, position?.viewed_at ?? 0),
      signal,
    );
    const plays: [number, number, number][] = [];
    for (const p of items) {
      const tvdb = await tvdbOf(
        found.id,
        server,
        connection,
        p.showKey,
        signal,
      );
      if (tvdb !== null) plays.push([tvdb, p.season, p.episode]);
    }
    db.transaction(() => {
      for (const play of plays)
        db.query(
          "INSERT OR IGNORE INTO watch_ahead_plays (tvdb_id, season, episode, first_seen_at) VALUES (?, ?, ?, ?)",
        ).run(...play, now());
      if (through)
        db.query(
          "INSERT OR REPLACE INTO plex_history_position (instance_id, viewed_at) VALUES (?, ?)",
        ).run(found.id, through);
    })();
  }

  /** Adds seasons for as long as the newest one has been played enough and TheTVDB lists a later one. */
  function advance({
    id,
    titleId,
    seasons,
  }: ReturnType<Requests["watchAheads"]>[number]): number {
    let newest = Math.max(0, ...seasons); // Specials never count
    let added = 0;
    while (newest > 0) {
      const played = db
        .query<{ n: number }, [number, number]>(
          "SELECT count(*) AS n FROM watch_ahead_plays p JOIN titles t ON t.tvdb_id = p.tvdb_id WHERE t.id = ? AND p.season = ?",
        )
        .get(titleId, newest)!.n;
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

  /** One pass. A server that cannot be read does not stop the Requests from moving on what is already stored. */
  return async function pass(signal?: AbortSignal): Promise<void> {
    const name = instance();
    const asks = name ? requests.watchAheads() : [];
    if (!name || !asks.length) return;
    let failed: unknown;
    // Plays from before the oldest Watch-ahead Request do not count for it.
    await readPlays(
      name,
      Math.min(...asks.map((a) => a.createdAt)),
      signal,
    ).catch((error) => (failed = error));
    const added = asks.reduce((sum, ask) => sum + advance(ask), 0);
    if (added) kickSearch();
    if (failed) throw failed;
  };
}
