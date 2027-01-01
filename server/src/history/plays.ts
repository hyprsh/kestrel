// The household's play history, read from every media server that keeps one: all of it the first time, then what is new.
// A play is kept for good under the movie's or show's TMDB and TheTVDB ids rather than a Title, so it counts for a Title
// that is added later or added again. Who played it is a Member: one per server profile, learned from the plays.
import type { Store } from "../db/store.ts";
import type { createInstances } from "../plugins/instances.ts";
import {
  type CatalogEntry,
  hasPlayHistory,
  type Mark,
  type Play,
  type PlayHistory,
} from "../plugins/media-server.ts";

/** How long an item's ids are trusted before they are asked for again: a server can gain or correct a match. */
const itemFreshMs = 24 * 60 * 60 * 1000;
/** A server stamps a play before it stores it, so each read goes back this far over the last one. */
const overlapMs = 60_000;

export interface PlaysDeps {
  store: Store;
  instances: ReturnType<typeof createInstances>;
  /** An instance read even while it is switched off: the one Watch-ahead goes by. */
  also?: () => string | null;
  now?: () => number;
}

export function createPlays({
  store: { db },
  instances,
  also = () => null,
  now = Date.now,
}: PlaysDeps) {
  function remember(
    instanceId: number,
    key: string,
    entry: CatalogEntry | null,
  ) {
    db.query(
      "INSERT OR REPLACE INTO play_items (instance_id, item_key, show_key, tmdb_id, tvdb_id, kind, season, episode, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      instanceId,
      key,
      entry?.showKey ?? null,
      entry?.tmdbId ?? null,
      entry?.tvdbId ?? null,
      entry?.kind ?? null,
      entry?.season ?? null,
      entry?.episode ?? null,
      now(),
    );
  }

  /** An item's ids, remembered for a day. An item without any is not remembered. */
  function itemsOf(
    instanceId: number,
    lookup: ReturnType<PlayHistory["catalog"]>,
  ) {
    const asked = new Map<string, CatalogEntry | null>();
    return async (key: string): Promise<CatalogEntry | null> => {
      const seen = asked.get(key);
      if (seen !== undefined) return seen;
      let entry = db
        .query<CatalogEntry, [number, string, number]>(
          "SELECT show_key AS showKey, tmdb_id AS tmdbId, tvdb_id AS tvdbId, kind, season, episode FROM play_items WHERE instance_id = ? AND item_key = ? AND resolved_at > ?",
        )
        .get(instanceId, key, now() - itemFreshMs);
      if (!entry) {
        entry = await lookup(key);
        // Written at once, so a backfill that fails part way does not ask again.
        if (entry && (entry.showKey || entry.tmdbId || entry.tvdbId))
          remember(instanceId, key, entry);
      }
      asked.set(key, entry);
      return entry;
    };
  }

  /** The row of the identity that played, made with its Member when first seen. */
  function identityOf(source: string, play: Play): number {
    const name = play.profileName || play.profile || "Unknown";
    // A mark does not say whose account its profile is in, so it is the profile's, whichever that is.
    const known = db
      .query<{ id: number }, [string, string, string, string]>(
        "SELECT id FROM member_identities WHERE source = ? AND profile_key = ? AND (account_key = ? OR ? = '')",
      )
      .get(source, play.profile, play.account, play.account);
    if (known) {
      if (play.profileName)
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
      since ? Math.max(0, since.through - overlapMs) : 0,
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
    /** Stores what was found and does `then` in the same write. Returns how many plays are new. */
    const store = (plays: typeof found, then: () => void) =>
      db.transaction(() => {
        const count = () =>
          db.query<{ n: number }, []>("SELECT count(*) AS n FROM plays").get()!
            .n;
        const before = count();
        for (const [play, ids] of plays)
          db.query(
            // A viewing named again only gains: the server drops what it knew of a file that is gone.
            `INSERT INTO plays (source, instance_id, ref, identity_id, kind, item_key, tmdb_id, tvdb_id, season, episode, ended_at, completed, played_seconds, duration_seconds, file_key, resolution)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (source, ref) DO UPDATE SET
             instance_id = excluded.instance_id,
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
            instanceId,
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
        then();
        return count() - before;
      })();
    // The history first, so that a failure among the marks does not hold back what was played.
    let added = store(found, () =>
      db
        .query(
          "INSERT INTO play_positions (instance_id, through) VALUES (?, ?) ON CONFLICT (instance_id) DO UPDATE SET through = max(through, excluded.through)",
        )
        .run(instanceId, through),
    );
    const marked = await unstored(await server.marks(connection, signal));
    const watchlist = await server.watchlist(connection, signal);
    // Only now is the server read: nothing is suggested for deleting from half of what it knows.
    added += store(marked, () => {
      db.query("DELETE FROM watchlisted WHERE instance_id = ?").run(instanceId);
      for (const { kind, tmdbId, tvdbId } of watchlist)
        db.query(
          "INSERT INTO watchlisted (instance_id, kind, tmdb_id, tvdb_id) VALUES (?, ?, ?, ?)",
        ).run(instanceId, kind, tmdbId, tvdbId);
      db.query(
        "UPDATE play_positions SET read_at = ? WHERE instance_id = ?",
      ).run(now(), instanceId);
    });
    return added;

    /** The marks not stored yet, as plays. */
    async function unstored(all: Mark[]) {
      const stored = db.query<unknown, [string, string, number, boolean]>(
        "SELECT 1 FROM plays WHERE source = ? AND ref = ? AND ended_at = ? AND completed >= ?",
      );
      const plays: typeof found = [];
      for (const { at, ...mark } of all) {
        if (stored.get(source, mark.ref, at, mark.completed)) continue;
        const entry = await item(mark.itemKey);
        // Asked once a day, not on every pass, for an item the server no longer has.
        if (!entry) remember(instanceId, mark.itemKey, null);
        if (!entry?.kind) continue;
        const ids =
          entry.kind === "movie"
            ? entry
            : entry.showKey
              ? await item(entry.showKey)
              : null;
        if (
          entry.kind === "episode" &&
          (entry.season === null || entry.episode === null)
        )
          continue;
        plays.push([
          {
            ...mark,
            endedAt: at,
            account: "",
            kind: entry.kind,
            season: entry.kind === "episode" ? entry.season : null,
            episode: entry.kind === "episode" ? entry.episode : null,
            fileKey: null,
            resolution: null,
          },
          ids,
        ]);
      }
      return plays;
    }
  }

  /** One pass, saying how many new plays it stored. A server that cannot be read does not stop the others. */
  async function read(signal?: AbortSignal): Promise<number> {
    let added = 0;
    let failed: unknown;
    for (const instance of historyServers(instances, also())) {
      await readServer(instance.id, instance.pluginId, signal).then(
        (count) => (added += count),
        (error) => (failed = error),
      );
    }
    if (failed) throw failed;
    return added;
  }

  // One at a time: a pass begun earlier must not put an older watchlist over what a later one read.
  let last: Promise<unknown> = Promise.resolve();
  return (signal?: AbortSignal): Promise<number> => {
    const pass = last.then(() => read(signal));
    last = pass.catch(() => {});
    return pass;
  };
}

/** The media servers whose history is read: those switched on that keep one, and the one named. */
export function historyServers(
  instances: ReturnType<typeof createInstances>,
  named: string | null,
) {
  return instances.list().filter((instance) => {
    if (instance.contract !== "media_server.v1") return false;
    if (!instance.enabled && instance.name !== named) return false;
    const { plugin } = instances.resolve(
      instance.pluginId,
      instance.id,
      undefined,
      false,
    );
    return hasPlayHistory(plugin as PlayHistory);
  });
}
