// Sending a chosen Release to the download client and recording the Grab.
import type { Store } from "../db/store.ts";
import type { Downloads } from "../downloads/downloads.ts";
import type { History } from "../history/history.ts";
import {
  type Found,
  type Indexers,
  NoSuchIndexer,
} from "../indexers/indexers.ts";
import { PluginError } from "../plugins/plugin.ts";
import type { Resolution } from "../profiles/service.ts";
import { type Cache, type Entry, sameRelease } from "./releases.ts";
import type { Subject } from "./subject.ts";

/** The Release is older than the cache, or was never a result for this Title: search again. */
export class ReleaseExpired extends Error {
  override name = "ReleaseExpired";
  constructor() {
    super("the release is no longer in the search results");
  }
}

/** The indexer no longer has the Release's NZB. */
export class ReleaseGone extends Error {
  override name = "ReleaseGone";
  constructor() {
    super("the indexer no longer has the release");
  }
}

/** A Grab by hand of a Release an active Grab of the Version already fetches. */
export class AlreadyGrabbed extends Error {
  override name = "AlreadyGrabbed";
  constructor() {
    super("release already grabbed for this version");
  }
}

export type By = "by_hand" | "by_search" | "by_rss";

export interface Outgoing {
  subject: Subject;
  resolution: Resolution;
  entry: Entry;
  /** Other entries the same read produced, to fetch the same Release from when this one fails. */
  copies?: Entry[];
  /** The episodes a Series Grab covers. */
  episodes: number[];
  upgrade: boolean;
  overridden?: boolean;
  by: By;
  /** Why the search ran, for the Log. */
  why?: string;
}

export interface Sent {
  id: number;
  titleId: number;
  versionId: number;
  releaseName: string;
}

export interface GrabDeps {
  store: Store;
  history: History;
  indexers: Pick<Indexers, "fetch">;
  downloads: Pick<Downloads, "add" | "remove">;
  cache: Cache;
  blocked: (release: Entry["release"]) => boolean;
  now: () => number;
}

/** How a Grab was chosen: what Wanted it covers, which files it replaces and the average gain in Score over them. */
function choice({ subject, resolution, entry, episodes }: Outgoing) {
  const version = subject.versions.find((v) => v.resolution === resolution)!;
  const cells =
    subject.title.kind === "series"
      ? subject.episodes
          .filter((e) => episodes.includes(e.id))
          .map((e) => e.cells[resolution]!)
      : [{ state: version.state, file: version.file }];
  const score = entry.candidate.verdicts[resolution]?.score ?? 0;
  const files = cells.flatMap((c) =>
    c.file && !c.file.misfit ? [c.file] : [],
  );
  const gains = files.flatMap((f) =>
    f.score === null ? [] : [score - f.score],
  );
  return {
    coversWanted: cells.filter((c) => c.state === "wanted").length,
    /** Covers something not out yet, which a person or RSS may grab ahead of time. */
    early: cells.some((c) => c.state === "unreleased"),
    replacesFiles: files.length,
    scoreDelta: gains.length
      ? Math.trunc(gains.reduce((a, b) => a + b, 0) / gains.length)
      : 0,
  };
}

/** The NZB from the chosen indexer, else from another that offers the same Release, by Indexer Priority. */
export async function fetchNzb<E extends { release: Found }>(
  indexers: Pick<Indexers, "fetch">,
  blocked: (release: Found) => boolean,
  from: E,
  copies: E[],
  signal?: AbortSignal,
): Promise<{ entry: E; nzb: Uint8Array }> {
  const chosen = from.release;
  const same = (e: E) =>
    sameRelease(
      { name: chosen.title, at: chosen.publishDate, size: chosen.size },
      {
        name: e.release.title,
        at: e.release.publishDate,
        size: e.release.size,
      },
    );
  const others = new Map(
    copies
      .filter(
        (e) =>
          e.release.indexerId !== chosen.indexerId &&
          same(e) &&
          !blocked(e.release),
      )
      .map((e) => [e.release.indexerId, e]),
  );
  const order = [...others.values()].sort(
    (a, b) =>
      a.release.indexerPriority - b.release.indexerPriority ||
      a.release.indexerId - b.release.indexerId,
  );
  let first: unknown;
  for (const entry of [from, ...order]) {
    try {
      return {
        entry,
        nzb: await indexers.fetch(
          entry.release.indexerId,
          entry.release.downloadUrl,
          signal,
        ),
      };
    } catch (error) {
      signal?.throwIfAborted();
      first ??= error;
    }
  }
  if (
    first instanceof NoSuchIndexer ||
    (first instanceof PluginError && first.code === "not_found")
  )
    throw new ReleaseGone();
  throw first;
}

export function createSender({
  store,
  history,
  indexers,
  downloads,
  cache,
  blocked,
  now,
}: GrabDeps) {
  const { db } = store;
  /** One send per Version at a time, so that two cannot both pass the check for what is already being fetched. */
  const busy = new Map<number, Promise<unknown>>();

  function queued<T>(versionId: number, run: () => Promise<T>): Promise<T> {
    const next = (busy.get(versionId) ?? Promise.resolve()).then(run, run);
    const settled = next.catch(() => {});
    busy.set(versionId, settled);
    void settled.then(
      () => busy.get(versionId) === settled && busy.delete(versionId),
    );
    return next;
  }

  const active = (versionId: number) =>
    db
      .query<{ release_guid: string; indexer_id: number | null }, [number]>(
        "SELECT release_guid, indexer_id FROM grabs WHERE version_id = ? AND state NOT IN ('imported', 'failed')",
      )
      .all(versionId);

  const fetching = (versionId: number) =>
    new Set(
      db
        .query<{ episode_id: number }, [number]>(
          "SELECT ge.episode_id FROM grab_episodes ge JOIN grabs g ON g.id = ge.grab_id WHERE g.version_id = ? AND g.state NOT IN ('imported', 'failed')",
        )
        .all(versionId)
        .map((r) => r.episode_id),
    );

  /** Whether Free up space dropped all of this from the Version since it was planned. */
  const droppedSince = (o: Outgoing) =>
    o.by !== "by_hand" &&
    !!(o.episodes.length
      ? db
          .query<unknown, [string, string]>(
            "SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM episodes WHERE id IN (SELECT value FROM json_each(?)) AND dropped IS NOT ?)",
          )
          .get(JSON.stringify(o.episodes), o.resolution)
      : db
          .query<unknown, [number, string]>(
            "SELECT 1 FROM titles WHERE id = ? AND dropped = ?",
          )
          .get(o.subject.title.id, o.resolution));

  /** False for a plan that a Grab recorded since it was made has made redundant. */
  function stillNeeded(
    o: Outgoing,
    versionId: number,
    why: ReturnType<typeof choice>,
  ): boolean {
    const { guid, indexerId } = o.entry.release;
    if (
      active(versionId).some(
        (g) => g.release_guid === guid && g.indexer_id === indexerId,
      )
    ) {
      if (o.by === "by_hand") throw new AlreadyGrabbed();
      return false;
    }
    if (o.by === "by_hand" || o.upgrade) return true;
    if (!why.coversWanted && !why.early) return false;
    if (!o.episodes.length) return true;
    const covered = fetching(versionId);
    return o.episodes.some((e) => !covered.has(e));
  }

  /** Null when an active Grab already has the Release or covers what it was for. */
  return function send(
    o: Outgoing,
    signal?: AbortSignal,
  ): Promise<Sent | null> {
    const versionId = o.subject.versions.find(
      (v) => v.resolution === o.resolution,
    )!.id;
    const titleId = o.subject.title.id;
    return queued(versionId, async () => {
      const why = choice(o);
      if (!stillNeeded(o, versionId, why)) return null;
      if (droppedSince(o)) return null;
      const { entry, nzb } = await fetchNzb(
        indexers,
        blocked,
        o.entry,
        [...(o.copies ?? []), ...cache.of(titleId)],
        signal,
      );
      if (droppedSince(o)) return null;
      const release = entry.release;
      const job = await downloads.add(
        { kind: o.subject.title.kind, name: release.title, nzb },
        signal,
      );
      // The verdict is the chosen Release's; the indexer is the one that delivered it.
      const verdict = o.entry.candidate.verdicts[o.resolution]!;
      const at = now();
      const record = db.transaction(() => {
        const row = db
          .query(
            `INSERT INTO grabs (title_id, version_id, release_guid, release_name, indexer_id, indexer_name, size, published_at, score, parsed, verdict, overridden, is_upgrade,
               client_instance_id, client_job_id, state, covers_wanted, replaces_files, score_delta, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?, ?, ?, ?)`,
          )
          .run(
            titleId,
            versionId,
            release.guid,
            release.title,
            release.indexerId,
            release.indexerName,
            release.size,
            release.publishDate,
            verdict.score,
            JSON.stringify(entry.candidate.parsed),
            JSON.stringify(verdict),
            o.overridden ? 1 : 0,
            o.upgrade ? 1 : 0,
            job.instanceId,
            job.clientId,
            why.coversWanted,
            why.replacesFiles,
            why.scoreDelta,
            at,
            at,
          );
        const id = Number(row.lastInsertRowid);
        for (const episode of o.episodes)
          db.query(
            "INSERT INTO grab_episodes (grab_id, episode_id) VALUES (?, ?)",
          ).run(id, episode);
        return id;
      });
      let id: number;
      try {
        id = record();
      } catch (error) {
        // A job with no Grab would be followed by nothing and sent again by the next search.
        await downloads
          .remove(job.instanceId, job.clientId, true)
          .catch(() => {});
        throw error;
      }

      const chosen =
        o.by === "by_hand"
          ? "chosen by hand"
          : o.by === "by_rss"
            ? "RSS: a new Release matched what the Version is missing"
            : "chosen by a search";
      history.record({
        kind: "grab",
        titleId,
        versionId,
        grabId: id,
        message: `Sent ${release.title} to the download client`,
        reason: o.why ? `${chosen} (${o.why})` : chosen,
        data: { by: o.by },
      });
      return { id, titleId, versionId, releaseName: release.title };
    });
  };
}

export type Send = ReturnType<typeof createSender>;
