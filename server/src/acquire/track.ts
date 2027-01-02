// Following Grabs in the download client: moving them along, healing the ones that fail, and what a person does to them.
import type { Store } from "../db/store.ts";
import type { Downloads } from "../downloads/downloads.ts";
import type { History } from "../history/history.ts";
import { debug } from "../log.ts";
import type { Failure, Item } from "../plugins/download-client.ts";
import { PluginError } from "../plugins/plugin.ts";

export type Phase =
  "queued" | "downloading" | "paused" | "post_processing" | "importing";

/** How long a download may stand still before it counts as stuck. A paused job counts at once: Kestrel pauses none. */
export const stuckAfterMs = 60 * 60_000;
/** How many polls in a row may miss a Grab's job before the Grab is lost. At startup one is enough. */
const lostAfter = 2;

/** What the client last said about a Grab. Held in memory and rebuilt by the next poll. */
export interface Live {
  phase: Phase;
  bytesTotal: number;
  bytesLeft: number;
  etaMs: number;
  bytesPerSecond: number;
  /** When the Grab entered the phase, as far as this process saw it. */
  since: number;
  /** When bytesLeft last fell. */
  progressAt: number;
}

export interface Tracked {
  id: number;
  title_id: number | null;
  version_id: number | null;
  /** Set for a Grab of an Album, which has no Title and no Version. */
  album_id: number | null;
  release_guid: string;
  release_name: string;
  indexer_id: number | null;
  /** `youtube` for an Album Kestrel downloads itself, which no download client knows. */
  protocol: string;
  size: number;
  published_at: number;
  is_upgrade: number;
  client_instance_id: number | null;
  client_job_id: string;
  state:
    "sent" | "downloading" | "completed" | "importing" | "imported" | "failed";
  stalled_reason: string | null;
  stalled_since: number | null;
  next_import_at: number | null;
  import_checking: number | null;
  created_at: number;
  updated_at: number;
}

/** What Kestrel downloads itself, told and removed as a download client would. */
export interface OwnDownloads {
  list(): Item[];
  /** Stops it and deletes what it left. */
  remove(jobId: string): Promise<void>;
}

export const isOwn = (grab: { protocol: string }) =>
  grab.protocol === "youtube";

export interface TrackDeps {
  store: Store;
  history: History;
  downloads: Pick<Downloads, "list" | "remove">;
  own?: OwnDownloads;
  blockGrab: (grabId: number, reason: string) => boolean;
  /** Looks for the next best Release for what the Grab was for. Call it while the Grab's row is still there. */
  retry: (grab: Tracked, why: string, canceled?: boolean) => void;
  now: () => number;
}

const phaseOfState = (state: Tracked["state"]): Phase =>
  state === "downloading"
    ? "downloading"
    : state === "sent"
      ? "queued"
      : "importing";

export function createTracking({
  store: { db },
  history,
  downloads,
  own,
  blockGrab,
  retry,
  now,
}: TrackDeps) {
  const live = new Map<number, Live>();
  const missed = new Map<number, number>();
  let polled = false;

  const get = (id: number) =>
    db.query<Tracked, [number]>("SELECT * FROM grabs WHERE id = ?").get(id);

  /** Takes a job out of the client, files and all. What it leaves on disk is said, for the end of a Log line. */
  async function removeJob(g: Tracked): Promise<string> {
    if (isOwn(g)) {
      await own?.remove(g.client_job_id);
      return "";
    }
    if (g.client_instance_id === null) return "";
    try {
      const folder = await downloads.remove(
        g.client_instance_id,
        g.client_job_id,
        true,
      );
      return folder ? `, leaving ${folder.path} on disk: ${folder.reason}` : "";
    } catch (error) {
      if (!(error instanceof PluginError) || error.code !== "not_found")
        throw error;
      return "";
    }
  }

  function setLive(
    id: number,
    next: Omit<Live, "since" | "progressAt">,
    from: number,
  ): void {
    const before = live.get(id);
    const same = before?.phase === next.phase;
    live.set(id, {
      ...next,
      since: same ? before.since : from,
      progressAt:
        same && next.bytesLeft >= before.bytesLeft ? before.progressAt : now(),
    });
  }

  const logMove = (g: Tracked, to: string) =>
    debug(
      () =>
        `downloads: Grab ${g.id} went from ${g.state} to ${to}: ${g.release_name}`,
    );

  /**
   * A Grab that failed through no fault of the Version: its Release is blocklisted when it was the Release's fault, the
   * job leaves the client unless the client lost it, and the next best Release is grabbed.
   */
  async function fail(
    g: Tracked,
    failure: "download_failed" | "encrypted" | "lost",
    message: string,
    block: boolean,
    why: string,
  ): Promise<void> {
    db.query(
      "UPDATE grabs SET state = 'failed', failure = ?, failure_message = ?, updated_at = ? WHERE id = ?",
    ).run(failure, message || null, now(), g.id);
    logMove(g, `failed (${failure})`);
    live.delete(g.id);
    history.record({
      kind: "grab_failed",
      titleId: g.title_id ?? undefined,
      versionId: g.version_id ?? undefined,
      albumId: g.album_id ?? undefined,
      grabId: g.id,
      message: `Download failed (${failure}): ${g.release_name}`,
      reason: why,
    });
    if (block) blockGrab(g.id, why);
    retry(g, why);
    if (failure !== "lost") await removeJob(g);
  }

  function move(g: Tracked, state: "downloading" | "completed"): void {
    const stamp =
      state === "downloading" ? "download_started_at" : "download_done_at";
    db.query(
      `UPDATE grabs SET state = ?, ${stamp} = coalesce(${stamp}, ?), updated_at = ? WHERE id = ?`,
    ).run(state, now(), now(), g.id);
    logMove(g, state);
    history.record({
      kind: state === "downloading" ? "grab_downloading" : "grab_completed",
      titleId: g.title_id ?? undefined,
      versionId: g.version_id ?? undefined,
      albumId: g.album_id ?? undefined,
      grabId: g.id,
      message: `${state === "downloading" ? "Download started" : "Download finished"}: ${g.release_name}`,
      reason:
        state === "downloading"
          ? "the download client started on the job"
          : "the download client reported the job finished",
    });
  }

  async function step(
    g: Tracked,
    item: Item | undefined,
    threshold: number,
  ): Promise<void> {
    if (!item) {
      const misses = (missed.get(g.id) ?? 0) + 1;
      if (misses < threshold) return void missed.set(g.id, misses);
      missed.delete(g.id);
      return fail(
        g,
        "lost",
        "",
        // An Album that was downloaded whole says nothing against its Release.
        g.album_id === null || g.state !== "completed",
        "lost: the download client no longer has the job",
      );
    }
    missed.delete(g.id);
    if (g.state === "completed") return; // waiting for its Import
    if (item.phase === "failed") {
      const failure: Failure = item.failure ?? "failed";
      const encrypted = failure === "encrypted";
      const message = encrypted ? "" : item.message;
      // `other` is the fault of the client's environment, not of the Release: no Blocklist entry.
      return fail(
        g,
        encrypted ? "encrypted" : "download_failed",
        message,
        failure !== "other",
        `download ${failure}${message ? `: ${message}` : ""}`,
      );
    }
    let state: Tracked["state"] = g.state;
    if (item.phase === "downloading" || item.phase === "post_processing")
      state = "downloading";
    else if (item.phase === "completed") state = "completed";
    if (state !== g.state) move(g, state as "downloading" | "completed");
    const phase: Phase =
      state === "completed"
        ? "importing"
        : item.phase === "completed"
          ? "importing"
          : item.phase;
    // A phase first seen now began at the Grab's last change of state when that already meant it.
    const from =
      state === g.state && phaseOfState(state) === phase ? g.updated_at : now();
    setLive(
      g.id,
      {
        phase,
        bytesTotal: item.bytesTotal,
        bytesLeft: state === "completed" ? 0 : item.bytesLeft,
        etaMs: item.etaMs,
        bytesPerSecond: item.bytesPerSecond,
      },
      from,
    );
  }

  /** Whether any Grab is still downloading, which is when the client is asked often. */
  const downloading = () =>
    db
      .query(
        "SELECT 1 FROM grabs WHERE state IN ('sent', 'downloading') LIMIT 1",
      )
      .get() !== null;

  async function stepOwn(g: Tracked, item: Item | undefined): Promise<void> {
    // Being removed right now. It is never lost: Kestrel has it or its Grab is gone.
    if (!item) return;
    if (g.state === "sent" || g.state === "downloading")
      return step(g, item, 1);
    if (item.phase !== "failed") return;
    // Music was switched off, which also ends one whose Import waits.
    db.query(
      "UPDATE grabs SET stalled_reason = NULL, stalled_since = NULL, next_import_at = NULL WHERE id = ?",
    ).run(g.id);
    await step({ ...g, state: "downloading" }, item, 1);
  }

  /**
   * Reads the download client and moves each Grab along. A job is done only when the client says it completed or failed.
   * The first poll after a start takes a job the client does not list as lost at once, as nothing has to settle.
   */
  async function poll(signal?: AbortSignal): Promise<void> {
    const grabs = db
      .query<Tracked, []>(
        "SELECT * FROM grabs WHERE state IN ('sent', 'downloading', 'completed') OR (state = 'importing' AND protocol = 'youtube') ORDER BY id",
      )
      .all();
    const threshold = polled ? lostAfter : 1;
    polled = true;
    const errors: unknown[] = [];
    async function each(
      some: Tracked[],
      go: (g: Tracked) => Promise<void>,
    ): Promise<void> {
      for (const g of some) {
        // Canceled or imported meanwhile. The next Grab may have got the id of a canceled one.
        const is = get(g.id);
        if (is?.state !== g.state || is.client_job_id !== g.client_job_id)
          continue;
        try {
          await go(g);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    // First, so that a download client that is down does not hold them up.
    const mine = grabs.filter(isOwn);
    if (mine.length) {
      const items = new Map(own?.list().map((item) => [item.clientId, item]));
      await each(mine, (g) => stepOwn(g, items.get(g.client_job_id)));
    }
    const sent = grabs.filter((g) => !isOwn(g));
    if (sent.length) {
      const listed = new Map(
        (await downloads.list(signal)).map((l) => [
          `${l.instanceId}:${l.item.clientId}`,
          l.item,
        ]),
      );
      await each(sent, (g) =>
        step(
          g,
          listed.get(`${g.client_instance_id}:${g.client_job_id}`),
          threshold,
        ),
      );
    }
    if (errors.length)
      throw new AggregateError(errors, errors.map(String).join("; "));
  }

  /** The Grabs on their way, oldest first, with what the client last said and whether the download is stuck. */
  function active() {
    return db
      .query<Tracked, []>(
        "SELECT * FROM grabs WHERE state NOT IN ('imported', 'failed') AND stalled_since IS NULL ORDER BY id",
      )
      .all()
      .map((grab) => {
        const seen = live.get(grab.id);
        const phase =
          grab.state === "completed" || grab.state === "importing"
            ? "importing"
            : (seen?.phase ?? phaseOfState(grab.state));
        const at: Live =
          seen?.phase === phase
            ? seen
            : {
                phase,
                bytesTotal: seen?.bytesTotal ?? 0,
                bytesLeft: 0,
                etaMs: 0,
                bytesPerSecond: 0,
                since: grab.updated_at,
                progressAt: now(),
              };
        const stuck =
          phase === "paused"
            ? { reason: "paused" as const, since: at.since }
            : phase === "downloading" && now() - at.progressAt >= stuckAfterMs
              ? { reason: "no_progress" as const, since: at.progressAt }
              : null;
        return { grab, live: at, stuck };
      });
  }

  /** Drops a Grab and its job, so that its Version is Wanted again. */
  async function drop(
    g: Tracked,
    why: string,
    blocklisted: boolean,
    removed?: string,
  ): Promise<void> {
    const left = removed ?? (await removeJob(g));
    db.query("DELETE FROM grabs WHERE id = ?").run(g.id);
    live.delete(g.id);
    missed.delete(g.id);
    // The row is gone, so the entry names it in data only.
    history.record({
      kind: "grab_canceled",
      titleId: g.title_id ?? undefined,
      versionId: g.version_id ?? undefined,
      albumId: g.album_id ?? undefined,
      message: `Canceled ${g.release_name}${blocklisted ? " and blocklisted it" : ""}${left}`,
      reason: why,
      data: {
        grab_id: g.id,
        release: g.release_name,
        title_id: g.title_id,
        version_id: g.version_id,
        album_id: g.album_id,
        blocklisted,
      },
    });
  }

  async function cancelAll(
    column: "version_id" | "album_id",
    ids: number[],
    why: string,
  ): Promise<void> {
    const rows = db
      .query<Tracked, [string]>(
        `SELECT * FROM grabs WHERE state NOT IN ('imported', 'failed') AND ${column} IN (SELECT value FROM json_each(?)) ORDER BY id`,
      )
      .all(JSON.stringify(ids));
    for (const g of rows) await drop(g, why, false);
  }

  /** Cancels what is being downloaded or imported for these Versions. Call it before they are removed. */
  const cancelDownloads = (versionIds: number[]) =>
    cancelAll("version_id", versionIds, "its Version was removed");

  /** The same for an Album. */
  const cancelAlbum = (albumId: number) =>
    cancelAll("album_id", [albumId], "its Album was removed");

  /** A person stops a Grab. With `blocklist` its Release is never taken again and the next best one is grabbed. */
  async function cancel(grabId: number, blocklist: boolean): Promise<boolean> {
    const g = get(grabId);
    if (!g || g.state === "imported" || g.state === "failed") return false;
    const why = blocklist
      ? "canceled by hand and blocklisted"
      : "canceled by hand";
    // The job goes first, so that a client that cannot be reached leaves everything as it was.
    const left = await removeJob(g);
    if (blocklist) {
      blockGrab(g.id, "canceled and blocklisted");
      retry(g, `${g.release_name} was canceled and blocklisted`, true);
    }
    await drop(g, why, blocklist, left);
    return true;
  }

  const stalledRow = (id: number) => {
    const g = get(id);
    return g && g.state === "importing" && g.stalled_since !== null ? g : null;
  };

  /** The finished downloads whose Import waits for something to be fixed, longest first. */
  const stalled = () =>
    db
      .query<Tracked, []>(
        "SELECT * FROM grabs WHERE state = 'importing' AND stalled_since IS NOT NULL ORDER BY stalled_since, id",
      )
      .all();

  /** Makes a stalled Import due now; false for a Grab that is not stalled. */
  function retryImport(grabId: number): boolean {
    if (!stalledRow(grabId)) return false;
    db.query(
      "UPDATE grabs SET next_import_at = ?, updated_at = ? WHERE id = ?",
    ).run(now(), now(), grabId);
    return true;
  }

  /** Gives up on a stalled Import: the job goes, nothing is blocklisted and the Version is Wanted again. */
  async function discard(grabId: number): Promise<boolean> {
    const g = stalledRow(grabId);
    if (!g) return false;
    const left = await removeJob(g);
    const { changes } = db
      .query(
        "UPDATE grabs SET state = 'failed', failure = 'discarded', stalled_reason = NULL, stalled_since = NULL, next_import_at = NULL, updated_at = ? WHERE id = ? AND state = 'importing'",
      )
      .run(now(), grabId);
    // Filed while the client was asked.
    if (!changes) return false;
    history.record({
      kind: "grab_failed",
      titleId: g.title_id ?? undefined,
      versionId: g.version_id ?? undefined,
      albumId: g.album_id ?? undefined,
      grabId,
      message: `Discarded the stalled Import of ${g.release_name}${left}`,
      reason: `discarded: the Import was stalled (${g.stalled_reason}) and was given up on by hand`,
    });
    return true;
  }

  return {
    poll,
    downloading,
    active,
    cancel,
    cancelDownloads,
    cancelAlbum,
    stalled,
    retryImport,
    discard,
  };
}
