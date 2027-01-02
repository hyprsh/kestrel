/** Sends a Release a search found for an Album to the download client. */
import { fetchNzb, ReleaseExpired } from "../acquire/grab.ts";
import { cacheTtlMs } from "../acquire/releases.ts";
import { conflict, notFound, Problem } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import type { Downloads } from "../downloads/downloads.ts";
import type { History } from "../history/history.ts";
import type { Found, Indexers } from "../indexers/indexers.ts";
import { type Match, qualities } from "./match.ts";

/** A Release that is the Album, as far as its name says. */
export interface AlbumRelease extends Match {
  /** Names the Release in a Grab. */
  id: string;
  release: Found;
  blocked: boolean;
}

/** Best first: not blocked, no words that hint at another album, then the quality, then the newest. */
export const better = (a: AlbumRelease, b: AlbumRelease) =>
  Number(a.blocked) - Number(b.blocked) ||
  Number(a.extra !== "") - Number(b.extra !== "") ||
  qualities.indexOf(a.quality) - qualities.indexOf(b.quality) ||
  b.release.publishDate - a.release.publishDate;

/** What tells a Grab by a person from one Kestrel made. */
interface Sending {
  /** The other Releases of the same search. */
  copies: AlbumRelease[];
  by: "by_hand" | "by_search";
  why: string;
  /** Called last, once the Release can be had: throws if it is not to be sent after all. */
  ready?: () => Promise<void> | void;
}

export interface AlbumGrabDeps {
  store: Store;
  history: History;
  indexers: Pick<Indexers, "fetch">;
  downloads: Pick<Downloads, "add" | "musicReady" | "remove">;
  blocked: (release: Found) => boolean;
  /** The folder an Album is in already. */
  existing: (albumId: number) => string | null;
  /** Gives up on a Grab whose Import waits; false if it does not wait any more. */
  discard: (grabId: number) => Promise<boolean>;
  now: () => number;
}

export function createAlbumGrabs({
  store: { db },
  history,
  indexers,
  downloads,
  blocked,
  existing,
  discard,
  now,
}: AlbumGrabDeps) {
  /** What the last search found for each Album. */
  const held = new Map<number, { at: number; items: AlbumRelease[] }>();
  const sending = new Set<number>();

  const fresh = (albumId: number) => {
    const found = held.get(albumId);
    return found && now() - found.at < cacheTtlMs ? found.items : [];
  };

  /** Refuses a Grab while another is on its way, unless that one waits for a person and `replaces` names it. */
  function mustBeFree(albumId: number, replaces?: number): void {
    const open = db
      .query<{ id: number; waits: number }, [number]>(
        "SELECT id, stalled_since IS NOT NULL AS waits FROM grabs WHERE album_id = ? AND state NOT IN ('imported', 'failed')",
      )
      .all(albumId);
    if (open.some((g) => g.id !== replaces || !g.waits))
      throw conflict("This album is being downloaded already");
    // Its Import would stop there: nothing that is there is replaced.
    const folder = existing(albumId);
    if (folder)
      throw new Problem(
        409,
        "album_exists",
        `The album is there already: ${folder}`,
      );
    // Given up on meanwhile, or the Grab of something else, which must not be discarded for this.
    if (replaces !== undefined && !open.length)
      throw conflict("This album has no such download that waits");
  }

  // Not stopped when the page that asked is closed: the client may have taken the job by then.
  async function send(
    albumId: number,
    chosen: AlbumRelease,
    { copies, by, why, ready }: Sending,
  ): Promise<number> {
    await downloads.musicReady();
    const { entry, nzb } = await fetchNzb(indexers, blocked, chosen, copies);
    const { release } = entry;
    await ready?.();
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
            JSON.stringify({
              quality: chosen.quality,
              extra: chosen.extra,
              by,
            }),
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
      reason: why,
      data: { by },
    });
    return id;
  }

  /** An Album is downloaded once at a time: there is one copy of it. */
  async function once(
    albumId: number,
    work: () => Promise<number> | number,
    replaces?: number,
  ): Promise<number> {
    if (sending.has(albumId))
      throw conflict("This album is being downloaded already");
    mustBeFree(albumId, replaces);
    sending.add(albumId);
    try {
      return await work();
    } finally {
      sending.delete(albumId);
    }
  }

  return {
    /** Keeps what a search found, so that one can be grabbed by its id. */
    hold(albumId: number, items: AlbumRelease[]): void {
      for (const id of held.keys()) if (!fresh(id).length) held.delete(id);
      held.set(albumId, { at: now(), items });
    },

    forget: (albumId: number) => void held.delete(albumId),

    /** Grabs one a person picked. `replaces` is the waiting Grab to discard for it. */
    async grab(
      albumId: number,
      releaseId: string,
      replaces?: number,
    ): Promise<number> {
      const chosen = fresh(albumId).find((i) => i.id === releaseId);
      if (!chosen) throw new ReleaseExpired();
      return once(
        albumId,
        () =>
          send(albumId, chosen, {
            copies: fresh(albumId),
            by: "by_hand",
            why: "chosen by hand",
            async ready() {
              if (replaces === undefined) return;
              // Only now that the new one can be had. Its Import is tried again by itself, so it may be filed by now.
              mustBeFree(albumId, replaces);
              await discard(replaces);
              mustBeFree(albumId);
            },
          }),
        replaces,
      );
    },

    /** Grabs one that Kestrel picked from `copies`, unless `wanted` says that it is no longer wanted. */
    take: (
      albumId: number,
      chosen: AlbumRelease,
      copies: AlbumRelease[],
      wanted: () => boolean,
    ): Promise<number> =>
      once(albumId, () =>
        send(albumId, chosen, {
          copies,
          by: "by_search",
          why: "picked by itself: the best Release that is clearly this album",
          ready() {
            if (!wanted())
              throw conflict("This album is no longer searched for");
          },
        }),
      ),

    /** The same for a download that is not from usenet. */
    once: (albumId: number, work: () => number) => once(albumId, work),
  };
}

export type AlbumGrabs = ReturnType<typeof createAlbumGrabs>;
