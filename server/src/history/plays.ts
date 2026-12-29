// The household's play history, read from every media server that keeps one: all of it the first time, then what is new.
// A play is kept for good under the movie's or show's TMDB and TheTVDB ids rather than a Title, so it counts for a Title
// that is added later or added again. Who played it is a Member: one per server profile, learned from the plays.
import type { Store } from "../db/store.ts";
import type { createInstances } from "../plugins/instances.ts";
import {
  type CatalogEntry,
  hasPlayHistory,
  type Play,
  type PlayHistory,
} from "../plugins/media-server.ts";

export interface PlaysDeps {
  store: Store;
  instances: ReturnType<typeof createInstances>;
  now?: () => number;
}

export function createPlays({
  store: { db },
  instances,
  now = Date.now,
}: PlaysDeps) {
  /** An item's ids, asked once and remembered. What the server has no ids for is asked again on a later read. */
  function itemsOf(
    instanceId: number,
    lookup: ReturnType<PlayHistory["catalog"]>,
  ) {
    const asked = new Map<string, CatalogEntry | null>();
    return async (key: string): Promise<CatalogEntry | null> => {
      const seen = asked.get(key);
      if (seen !== undefined) return seen;
      let entry = db
        .query<CatalogEntry, [number, string]>(
          "SELECT show_key AS showKey, tmdb_id AS tmdbId, tvdb_id AS tvdbId FROM play_items WHERE instance_id = ? AND item_key = ?",
        )
        .get(instanceId, key);
      if (!entry) {
        entry = await lookup(key);
        // Written at once, so a backfill that fails part way does not ask again.
        if (entry && (entry.showKey || entry.tmdbId || entry.tvdbId))
          db.query(
            "INSERT OR REPLACE INTO play_items (instance_id, item_key, show_key, tmdb_id, tvdb_id) VALUES (?, ?, ?, ?, ?)",
          ).run(instanceId, key, entry.showKey, entry.tmdbId, entry.tvdbId);
      }
      asked.set(key, entry);
      return entry;
    };
  }

  /** The row of the identity that played, made with its Member when first seen. */
  function identityOf(source: string, play: Play): number {
    const name = play.profileName || play.profile || "Unknown";
    const known = db
      .query<{ id: number }, [string, string, string]>(
        "SELECT id FROM member_identities WHERE source = ? AND account_key = ? AND profile_key = ?",
      )
      .get(source, play.account, play.profile);
    if (known) {
      db.query("UPDATE member_identities SET name = ? WHERE id = ?").run(
        name,
        known.id,
      );
      return known.id;
    }
    const member = db
      .query<{ id: number }, [string, number]>(
        "INSERT INTO members (name, created_at) VALUES (?, ?) RETURNING id",
      )
      .get(name, now())!.id;
    return db
      .query<{ id: number }, [number, string, string, string, string]>(
        "INSERT INTO member_identities (member_id, source, account_key, profile_key, name) VALUES (?, ?, ?, ?, ?) RETURNING id",
      )
      .get(member, source, play.account, play.profile, name)!.id;
  }

  /** Stores one server's plays since the last read, and moves that point on in the same write. */
  async function readServer(
    instanceId: number,
    source: string,
    signal?: AbortSignal,
  ): Promise<number> {
    const { plugin, connection } = instances.resolve(
      source,
      instanceId,
      undefined,
      false,
    );
    const server = plugin as PlayHistory;
    const since = db
      .query<{ through: number }, [number]>(
        "SELECT through FROM play_positions WHERE instance_id = ?",
      )
      .get(instanceId);
    const { items, through } = await server.plays(
      connection,
      since?.through ?? 0,
      signal,
    );
    const item = itemsOf(instanceId, server.catalog(connection, signal));
    const found: [Play, CatalogEntry | null][] = [];
    for (const play of items) {
      let entry = await item(play.itemKey);
      // An episode is kept under its show's ids.
      if (play.kind === "episode")
        entry = entry?.showKey ? await item(entry.showKey) : null;
      found.push([play, entry]);
    }
    const count = () =>
      db.query<{ n: number }, []>("SELECT count(*) AS n FROM plays").get()!.n;
    return db.transaction(() => {
      const before = count();
      for (const [play, ids] of found)
        db.query(
          // A viewing named again only gains: the server drops what it knew of a file that is gone.
          `INSERT INTO plays (source, ref, identity_id, kind, item_key, tmdb_id, tvdb_id, season, episode, ended_at, completed, played_seconds, duration_seconds, file_key, resolution)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (source, ref) DO UPDATE SET
             ended_at = excluded.ended_at,
             completed = max(completed, excluded.completed),
             tmdb_id = coalesce(excluded.tmdb_id, tmdb_id),
             tvdb_id = coalesce(excluded.tvdb_id, tvdb_id),
             played_seconds = coalesce(excluded.played_seconds, played_seconds),
             duration_seconds = coalesce(excluded.duration_seconds, duration_seconds),
             file_key = coalesce(excluded.file_key, file_key),
             resolution = coalesce(excluded.resolution, resolution)`,
        ).run(
          source,
          play.ref,
          identityOf(source, play),
          play.kind,
          play.itemKey,
          ids?.tmdbId ?? null,
          ids?.tvdbId ?? null,
          play.season,
          play.episode,
          play.endedAt,
          play.completed,
          play.playedSeconds,
          play.durationSeconds,
          play.fileKey,
          play.resolution,
        );
      if (through)
        db.query(
          "INSERT OR REPLACE INTO play_positions (instance_id, through) VALUES (?, ?)",
        ).run(instanceId, through);
      return count() - before;
    })();
  }

  /** One pass, saying how many new plays it stored. A server that cannot be read does not stop the others. */
  return async function read(signal?: AbortSignal): Promise<number> {
    let added = 0;
    let failed: unknown;
    for (const instance of instances.enabled("media_server.v1")) {
      const { plugin } = instances.resolve(
        instance.pluginId,
        instance.id,
        undefined,
        false,
      );
      if (!hasPlayHistory(plugin as PlayHistory)) continue;
      await readServer(instance.id, instance.pluginId, signal).then(
        (count) => (added += count),
        (error) => (failed = error),
      );
    }
    if (failed) throw failed;
    return added;
  };
}
