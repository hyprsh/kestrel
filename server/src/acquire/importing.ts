// The seam between acquiring and importing: which finished downloads to import now, and how each Import ended.
import type { Store } from "../db/store.ts";
import type { Downloads } from "../downloads/downloads.ts";
import type { History } from "../history/history.ts";
import type { Item } from "../plugins/download-client.ts";
import { PluginError } from "../plugins/plugin.ts";
import type { ParsedRelease } from "../release/types.ts";
import type { Blocklist } from "./blocklist.ts";
import { isOwn, type OwnDownloads } from "./track.ts";

/** A finished Grab ready for its Import, with where the download client put the files. */
export interface ImportJob {
  id: number;
  titleId: number;
  versionId: number;
  /** The Versions the download fills: with one per resolution, that is `versionId` alone. */
  versionIds: number[];
  clientJobId?: string;
  releaseName: string;
  /** The Release's parsed name, as taken at the Grab. */
  parsed: ParsedRelease;
  /** The episodes a Series Grab is for. */
  episodeIds: number[];
  outputPath: string;
  /** The client lets go of the files, so Import may move them. */
  canRemove: boolean;
  /** Grabbed by hand despite rejections. */
  overridden: boolean;
}

/** A finished Grab of an Album, ready for its Import. */
export interface AlbumJob {
  id: number;
  albumId: number;
  /** Tells this Grab from a later one that got the id of a canceled one. */
  clientJobId: string;
  releaseName: string;
  outputPath: string;
  canRemove: boolean;
}

/** What an Import did for one episode. */
export interface EpisodeOutcome {
  /** null for a file that named no known episode. */
  episodeId: number | null;
  season: number;
  number: number;
  status: "imported" | "rejected" | "stalled";
  /** Why an episode was left alone. */
  reason?: string;
  /** The downloaded file, and the imported one. */
  file: string;
  path?: string;
}

export type ImportOutcome = { episodes?: EpisodeOutcome[] } & (
  | {
      status: "imported";
      /** The imported files. */
      paths: string[];
      /** How many files in the Library the Import replaced. */
      replaced: number;
      /** The probe could not tell the audio languages, so the parsed ones stood. */
      inconclusive?: boolean;
    }
  /** The Release was unfit: invalid, resolution, language, not_upgrade or incomplete_archive. */
  | { status: "rejected"; reason: string; message?: string }
  /**
   * The environment is in the way: tried again on a backoff. `unfit` is the code of a Release that is not the Album,
   * which waits for the person who picked it, and is rejected when Kestrel did.
   */
  | { status: "stalled"; reason: string; unfit?: string }
);

interface GrabRecord {
  id: number;
  title_id: number | null;
  version_id: number | null;
  album_id: number | null;
  release_guid: string;
  release_name: string;
  indexer_id: number | null;
  protocol: string;
  size: number;
  published_at: number;
  is_upgrade: number;
  overridden: number;
  parsed: string;
  verdict: string;
  client_instance_id: number | null;
  client_job_id: string;
  state: string;
  stalled_reason: string | null;
  stalled_since: number | null;
  created_at: number;
}

/** What a rejected Import sets off: the Version's next best Release. */
export type Retry = (
  grab: { id: number; titleId: number; versionId: number; upgrade: boolean },
  why: string,
  canceled?: boolean,
) => Promise<void> | void;

/** What the search for Albums is told of their Grabs. */
export interface AlbumEnds {
  failed(grab: { id: number; album_id: number }): void;
  filed(albumId: number): void;
  /** A person wants the next best Release. */
  next(albumId: number): void;
  /** A person gave up on a Grab. */
  rest(albumId: number): void;
}

export interface ImportingDeps {
  store: Store;
  history: History;
  downloads: Pick<Downloads, "list" | "remove">;
  own?: OwnDownloads;
  blocklist: Blocklist;
  /** Keeps the cooldown between the retries of one Version. */
  cooldown: {
    note(versionId: number): boolean;
    clear(versionId: number): void;
  };
  retry: Retry;
  /** How the Import of an Album ended. */
  albums?: Pick<AlbumEnds, "failed" | "filed">;
  /** Told when what the queue says of a Grab moved without an event. */
  queueMoved?: () => void;
  now?: () => number;
}

const minute = 60_000;

/** The wait before a stalled Import is tried again, by how long it has stalled. */
function stallBackoff(stalledForMs: number): number {
  if (stalledForMs < minute) return minute;
  if (stalledForMs < 6 * minute) return 5 * minute;
  if (stalledForMs < 21 * minute) return 15 * minute;
  return 60 * minute;
}

export function createImporting({
  store: { db },
  history,
  downloads,
  own,
  blocklist,
  cooldown,
  retry,
  albums,
  queueMoved = () => {},
  now = Date.now,
}: ImportingDeps) {
  // Left by a run that died: no Import is running yet.
  db.run(
    "UPDATE grabs SET import_checking = NULL WHERE import_checking IS NOT NULL",
  );

  /**
   * The Grabs to import now: downloads the client finished, Imports a restart interrupted and stalled ones whose retry
   * time has come. A finished Grab moves to `importing`. One that the client no longer lists is left to the download
   * poll.
   */
  async function ready(
    what: string,
    list: () => Promise<{ instanceId: number | null; item: Item }[]>,
  ) {
    const due = () =>
      db
        .query<GrabRecord, [number]>(
          `SELECT * FROM grabs WHERE ${what}
             AND (state = 'completed' OR (state = 'importing' AND (stalled_since IS NULL OR next_import_at <= ?))) ORDER BY id`,
        )
        .all(now());
    if (!due().length) return [];
    const listed = await list();
    // Read again: a Grab can be canceled while the client answers.
    return due().flatMap((row) => {
      const found = listed.find(
        (l) =>
          l.instanceId === row.client_instance_id &&
          l.item.clientId === row.client_job_id,
      );
      if (!found) return [];
      db.query(
        "UPDATE grabs SET state = 'importing', updated_at = ? WHERE id = ? AND state = 'completed'",
      ).run(now(), row.id);
      return [{ row, item: found.item }];
    });
  }

  /** Those of Movies and Series. One whose Title or Version is gone is left to the download poll too. */
  async function dueImports(signal?: AbortSignal): Promise<ImportJob[]> {
    const due = await ready(
      "title_id IS NOT NULL AND version_id IS NOT NULL",
      () => downloads.list(signal),
    );
    return due.map(({ row, item }) => ({
      id: row.id,
      titleId: row.title_id!,
      versionId: row.version_id!,
      versionIds: [row.version_id!],
      clientJobId: row.client_job_id,
      releaseName: row.release_name,
      parsed: JSON.parse(row.parsed),
      episodeIds: db
        .query<{ episode_id: number }, [number]>(
          "SELECT episode_id FROM grab_episodes WHERE grab_id = ? ORDER BY episode_id",
        )
        .all(row.id)
        .map((e) => e.episode_id),
      outputPath: item.outputPath,
      canRemove: item.canRemove,
      overridden: row.overridden === 1,
    }));
  }

  const albumJobs = (due: Awaited<ReturnType<typeof ready>>): AlbumJob[] =>
    due.map(({ row, item }) => ({
      id: row.id,
      albumId: row.album_id!,
      clientJobId: row.client_job_id,
      releaseName: row.release_name,
      outputPath: item.outputPath,
      canRemove: item.canRemove,
    }));

  const dueAlbums = async (signal?: AbortSignal) =>
    albumJobs(
      await ready("album_id IS NOT NULL AND protocol != 'youtube'", () =>
        downloads.list(signal),
      ),
    );

  /** The Albums Kestrel downloaded itself, for which no download client is asked. */
  const dueOwn = async () =>
    albumJobs(
      await ready("album_id IS NOT NULL AND protocol = 'youtube'", async () =>
        (own?.list() ?? []).map((item) => ({ instanceId: null, item })),
      ),
    );

  /** How many downloaded files a running Import is checking, for the queue; null once it no longer runs. */
  function noteChecking(grabId: number, files: number | null): void {
    const { changes } = db
      .query(
        "UPDATE grabs SET import_checking = ?1 WHERE id = ?2 AND state = 'importing' AND import_checking IS NOT ?1",
      )
      .run(files, grabId);
    if (changes) queueMoved();
  }

  // A job that is gone already is removed; a folder the client had to leave does not fail the Import.
  async function removeJob(row: GrabRecord): Promise<void> {
    if (isOwn(row)) return own?.remove(row.client_job_id);
    if (row.client_instance_id === null) return;
    try {
      const left = await downloads.remove(
        row.client_instance_id,
        row.client_job_id,
        true,
      );
      if (left)
        console.warn(
          `the download of ${row.release_name} is gone, but ${left.path} is left on disk: ${left.reason}`,
        );
    } catch (error) {
      if (!(error instanceof PluginError) || error.code !== "not_found")
        throw error;
    }
  }

  function recordEpisodes(row: GrabRecord, episodes: EpisodeOutcome[]): void {
    for (const e of episodes) {
      const code =
        e.episodeId === null && !e.number
          ? e.file
          : `S${String(e.season).padStart(2, "0")}E${String(e.number).padStart(2, "0")}`;
      const imported = e.status === "imported";
      history.record({
        kind: "import_episode",
        titleId: row.title_id ?? undefined,
        versionId: row.version_id ?? undefined,
        episodeId: e.episodeId ?? undefined,
        grabId: row.id,
        message: imported
          ? `${code}: imported as ${e.path}`
          : `${code}: left alone (${e.reason})`,
        reason: imported
          ? "imported: part of the pack, which passed the Import's checks"
          : `left alone: ${e.reason}`,
        data: {
          season: e.season,
          episode: e.number,
          status: e.status,
          reason: e.reason ?? null,
          file: e.file,
          path: e.path ?? null,
        },
      });
    }
  }

  /**
   * Marks the episodes a season pack was grabbed for and held no file of, so that no further pack is grabbed for them.
   * Nothing is marked where the Import could not tell what the pack held: it judged no file, or one it could not read.
   * Nor is an episode that had not aired at the Grab, which an earlier pack cannot be expected to hold.
   */
  function noteUnheld(row: GrabRecord, episodes: EpisodeOutcome[]): void {
    const unread = episodes.some((e) => e.episodeId === null && !e.number);
    if (!(JSON.parse(row.parsed) as ParsedRelease).series?.fullSeason) return;
    if (!episodes.length || unread) return;
    db.query(
      `UPDATE grab_episodes SET not_in_pack = 1 WHERE grab_id = ?1
         AND episode_id NOT IN (SELECT value FROM json_each(?2))
         AND episode_id IN (SELECT id FROM episodes WHERE unixepoch(air_date) * 1000 <= ?3)`,
    ).run(
      row.id,
      JSON.stringify(episodes.flatMap((e) => e.episodeId ?? [])),
      row.created_at,
    );
  }

  /**
   * Records how a Grab's Import ended. `imported` and `rejected` end the Grab, and its job is removed with the data once
   * the client lets go of the files. A rejected Release goes on the Blocklist and the next best one is looked for.
   * `stalled` keeps the Grab `importing` and sets when to try again. A Grab canceled while its Import ran has nothing
   * left to record, nor has a later Grab that got its id: `clientJobId` says which one it was.
   */
  async function recordImport(
    grabId: number,
    canRemove: boolean,
    outcome: ImportOutcome,
    clientJobId?: string,
  ): Promise<void> {
    const row = db
      .query<GrabRecord, [number]>("SELECT * FROM grabs WHERE id = ?")
      .get(grabId);
    if (!row || (clientJobId ?? row.client_job_id) !== row.client_job_id)
      return;
    // Discarded while its Import ran.
    if (row.album_id !== null && row.state !== "importing") return;
    if (
      outcome.status === "stalled" &&
      outcome.unfit &&
      JSON.parse(row.verdict).by === "by_search"
    )
      outcome = {
        status: "rejected",
        reason: outcome.unfit,
        message: outcome.reason,
      };
    const at = now();
    const event = {
      titleId: row.title_id ?? undefined,
      versionId: row.version_id ?? undefined,
      albumId: row.album_id ?? undefined,
      grabId,
    };

    if (outcome.status === "stalled") {
      if (row.stalled_since === null || row.stalled_reason !== outcome.reason) {
        history.record({
          ...event,
          kind: "import_stalled",
          message: `Import of ${row.release_name} stalled: ${outcome.reason}`,
          reason: `stalled: ${outcome.reason}; the Import tries again on a backoff until the environment is fixed`,
        });
      }
      db.query(
        "UPDATE grabs SET stalled_reason = ?, stalled_since = coalesce(stalled_since, ?), next_import_at = ?, updated_at = ? WHERE id = ?",
      ).run(
        outcome.reason,
        at,
        at + stallBackoff(at - (row.stalled_since ?? at)),
        at,
        grabId,
      );
      return;
    }

    const rejected = outcome.status === "rejected" ? outcome.reason : null;
    db.transaction(() => {
      db.query(
        "UPDATE grabs SET state = ?, failure = ?, failure_message = ?, import_replaced = ?, stalled_reason = NULL, stalled_since = NULL, next_import_at = NULL, import_checking = NULL, updated_at = ? WHERE id = ?",
      ).run(
        rejected === null ? "imported" : "failed",
        rejected,
        outcome.status === "rejected" ? (outcome.message ?? null) : null,
        outcome.status === "imported" ? outcome.replaced : null,
        at,
        grabId,
      );
      noteUnheld(row, outcome.episodes ?? []);
      // An Import ends a run of rejections.
      if (rejected === null) {
        if (row.version_id !== null) cooldown.clear(row.version_id);
        return;
      }
      // Of YouTube there is nothing to keep off.
      if (isOwn(row)) return;
      // With the Grab's end, so that an unfit Release is never left off the Blocklist.
      blocklist.block({
        releaseName: row.release_name,
        indexerId: row.indexer_id,
        guid: row.release_guid,
        publishedAt: row.published_at,
        size: row.size,
        reason: `import rejected: ${rejected}`,
        ...event,
      });
    })();

    if (outcome.status === "imported") {
      const { paths, inconclusive } = outcome;
      history.record({
        ...event,
        kind: "import",
        message: `Imported ${row.release_name} as ${paths.join(" and ")}${inconclusive ? " (probe inconclusive: the parsed languages stand)" : ""}`,
        reason:
          "imported: the download finished and the Release passed the Import's checks",
        data: {
          path: paths[0],
          ...(paths.length > 1 && { paths }),
          ...(inconclusive && { probe_inconclusive: true }),
        },
      });
    } else {
      history.record({
        ...event,
        kind: "import_rejected",
        message: `Import of ${row.release_name} rejected: ${rejected}`,
        reason: `rejected: ${rejected}`,
      });
    }
    recordEpisodes(row, outcome.episodes ?? []);
    if (row.album_id !== null) {
      if (rejected === null) albums?.filed(row.album_id);
      else albums?.failed({ id: grabId, album_id: row.album_id });
    }
    if (canRemove) await removeJob(row);
    if (
      rejected !== null &&
      row.title_id !== null &&
      row.version_id !== null &&
      cooldown.note(row.version_id)
    ) {
      await retry(
        {
          id: grabId,
          titleId: row.title_id,
          versionId: row.version_id,
          upgrade: row.is_upgrade === 1,
        },
        `import of ${row.release_name} rejected: ${rejected}`,
      );
    }
  }

  return { dueImports, dueAlbums, dueOwn, noteChecking, recordImport };
}
