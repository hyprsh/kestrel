// The Releases never to grab again. Entries never expire.
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";

export interface BlockEntry {
  releaseName: string;
  indexerId: number | null;
  guid: string;
  publishedAt: number;
  size: number;
  reason: string;
  /** What it was blocked for, when known. */
  titleId?: number;
  versionId?: number;
  grabId?: number;
  albumId?: number;
}

export function createBlocklist({
  store: { db },
  history,
  now = Date.now,
}: {
  store: Store;
  history: History;
  now?: () => number;
}) {
  return {
    /** Newest first, of one Title or of all. */
    list: (titleId?: number) =>
      db
        .query<
          {
            id: number;
            release_name: string;
            indexer_id: number | null;
            size: number;
            published_at: number;
            reason: string;
            title_id: number | null;
            title: string | null;
            album_id: number | null;
            album_artist: string | null;
            album_title: string | null;
            grab_id: number | null;
            created_at: number;
          },
          [number | null]
        >(
          `SELECT b.id, b.release_name, b.indexer_id, b.size, b.published_at, b.reason, b.title_id, t.title, b.album_id, a.artist AS album_artist, a.title AS album_title, b.grab_id, b.created_at
           FROM blocklist b LEFT JOIN titles t ON t.id = b.title_id LEFT JOIN albums a ON a.id = b.album_id WHERE ?1 IS NULL OR b.title_id = ?1 ORDER BY b.created_at DESC, b.id DESC`,
        )
        .all(titleId ?? null)
        .map(({ album_id, album_artist, album_title, ...b }) => ({
          ...b,
          album:
            album_id === null
              ? null
              : { id: album_id, artist: album_artist!, title: album_title! },
        })),

    /** Takes an entry off, so that the Release can be grabbed again; false when there is none. */
    remove(id: number): boolean {
      const entry = db
        .query<
          {
            release_name: string;
            reason: string;
            title_id: number | null;
            album_id: number | null;
            grab_id: number | null;
          },
          [number]
        >(
          "DELETE FROM blocklist WHERE id = ? RETURNING release_name, reason, title_id, album_id, grab_id",
        )
        .get(id);
      if (!entry) return false;
      history.record({
        kind: "blocklist_removed",
        titleId: entry.title_id ?? undefined,
        albumId: entry.album_id ?? undefined,
        grabId: entry.grab_id ?? undefined,
        message: `Took ${entry.release_name} off the Blocklist`,
        reason: "taken off the Blocklist by hand: it can be grabbed again",
        data: {
          blocklist_id: id,
          release: entry.release_name,
          blocked_for: entry.reason,
        },
      });
      return true;
    },

    block(e: BlockEntry): void {
      db.query(
        "INSERT INTO blocklist (release_name, indexer_id, guid, published_at, size, reason, title_id, album_id, grab_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        e.releaseName,
        e.indexerId,
        e.guid,
        e.publishedAt,
        e.size,
        e.reason,
        e.titleId ?? null,
        e.albumId ?? null,
        e.grabId ?? null,
        now(),
      );
      history.record({
        kind: "blocklist",
        titleId: e.titleId,
        versionId: e.versionId,
        grabId: e.grabId,
        albumId: e.albumId,
        message: `Blocklisted ${e.releaseName}: ${e.reason}`,
        reason: e.reason,
      });
    },
  };
}

export type Blocklist = ReturnType<typeof createBlocklist>;
