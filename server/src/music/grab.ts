/** Sends a Release a search found for an Album to the download client. Only a person picks one. */
import { fetchNzb, ReleaseExpired } from "../acquire/grab.ts";
import { cacheTtlMs } from "../acquire/releases.ts";
import { conflict, notFound, Problem } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import type { Downloads } from "../downloads/downloads.ts";
import type { History } from "../history/history.ts";
import type { Found, Indexers } from "../indexers/indexers.ts";
import type { Match } from "./match.ts";

/** A Release that is the Album, as far as its name says. */
export interface AlbumRelease extends Match {
  /** Names the Release in a Grab. */
  id: string;
  release: Found;
  blocked: boolean;
}

export interface AlbumGrabDeps {
  store: Store;
  history: History;
  indexers: Pick<Indexers, "fetch">;
  downloads: Pick<Downloads, "add" | "musicReady" | "remove">;
  blocked: (release: Found) => boolean;
  /** The folder an Album is in already. */
  existing: (albumId: number) => string | null;
  now: () => number;
}

export function createAlbumGrabs({
  store: { db },
  history,
  indexers,
  downloads,
  blocked,
  existing,
  now,
}: AlbumGrabDeps) {
  /** What the last search found for each Album. */
  const held = new Map<number, { at: number; items: AlbumRelease[] }>();
  const sending = new Set<number>();

  const fresh = (albumId: number) => {
    const found = held.get(albumId);
    return found && now() - found.at < cacheTtlMs ? found.items : [];
  };

  // Not stopped when the page that asked is closed: the client may have taken the job by then.
  async function send(albumId: number, chosen: AlbumRelease): Promise<number> {
    await downloads.musicReady();
    const { entry, nzb } = await fetchNzb(
      indexers,
      blocked,
      chosen,
      fresh(albumId),
    );
    const { release } = entry;
    const job = await downloads.add({
      kind: "music",
      name: release.title,
      nzb,
    });
    const at = now();
    let id: number;
    try {
      // `parsed` and `verdict` are the Movies' and Series' way to say what a Release is. An Album has its own.
      id = Number(
        db
          .query(
            `INSERT INTO grabs (album_id, release_guid, release_name, indexer_id, indexer_name, size, published_at, score, parsed, verdict,
               client_instance_id, client_job_id, state, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, '{}', ?, ?, ?, 'sent', ?, ?)`,
          )
          .run(
            albumId,
            release.guid,
            release.title,
            release.indexerId,
            release.indexerName,
            release.size,
            release.publishDate,
            JSON.stringify({ quality: chosen.quality, extra: chosen.extra }),
            job.instanceId,
            job.clientId,
            at,
            at,
          ).lastInsertRowid,
      );
    } catch (error) {
      // A job with no Grab would be followed by nothing.
      await downloads
        .remove(job.instanceId, job.clientId, true)
        .catch(() => {});
      if (!db.query("SELECT 1 FROM albums WHERE id = ?").get(albumId))
        throw notFound("The album was removed meanwhile");
      throw error;
    }
    history.record({
      kind: "grab",
      albumId,
      grabId: id,
      message: `Sent ${release.title} to the download client`,
      reason: "chosen by hand",
      data: { by: "by_hand" },
    });
    return id;
  }

  return {
    /** Keeps what a search found, so that one can be grabbed by its id. */
    hold(albumId: number, items: AlbumRelease[]): void {
      for (const id of held.keys()) if (!fresh(id).length) held.delete(id);
      held.set(albumId, { at: now(), items });
    },

    forget: (albumId: number) => void held.delete(albumId),

    /** An Album is downloaded once at a time: there is one copy of it. */
    async grab(albumId: number, releaseId: string): Promise<number> {
      const chosen = fresh(albumId).find((i) => i.id === releaseId);
      if (!chosen) throw new ReleaseExpired();
      if (
        sending.has(albumId) ||
        db
          .query(
            "SELECT 1 FROM grabs WHERE album_id = ? AND state NOT IN ('imported', 'failed')",
          )
          .get(albumId)
      )
        throw conflict("This album is being downloaded already");
      // Its Import would stop there: nothing that is there is replaced.
      const folder = existing(albumId);
      if (folder)
        throw new Problem(
          409,
          "album_exists",
          `The album is there already: ${folder}`,
        );
      sending.add(albumId);
      try {
        return await send(albumId, chosen);
      } finally {
        sending.delete(albumId);
      }
    },
  };
}
