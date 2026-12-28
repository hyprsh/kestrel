/** download_client.v1: hand a release to a download client, read its queue and history, and remove a job. */
import type { Connection, Plugin } from "./plugin.ts";

export interface AddRequest {
  nzb: Uint8Array;
  /** The release's name, which labels the job. */
  filename: string;
  /** The client-side category the job lands in. */
  category: string;
}

export type Phase =
  | "queued"
  | "downloading"
  | "paused"
  | "post_processing"
  | "completed"
  | "failed";

/**
 * `failed` is a bad release and `encrypted` a password-protected one: the host Blocklists both. `other` is a fault in
 * the client's environment (disk full), not the release.
 */
export type Failure = "failed" | "encrypted" | "other";

/** One job, queued, running or finished. */
export interface Item {
  clientId: string;
  name: string;
  category: string;
  phase: Phase;
  /** null unless the phase is `failed`. */
  failure: Failure | null;
  /** 0 when the client does not say. */
  bytesTotal: number;
  bytesLeft: number;
  /** 0 when unknown. */
  etaMs: number;
  /** 0 when not downloading or unknown. A client with one overall speed gives it to the job it is working on. */
  bytesPerSecond: number;
  /** Where the finished files are, set when completed. */
  outputPath: string;
  /** The host may Import by moving files and then call `remove`. */
  canRemove: boolean;
  /** The client's own words. */
  message: string;
}

/** What the client says about itself right now, for Settings. */
export interface Status {
  version: string;
  downloading: number;
  /** Jobs waiting or paused. */
  queued: number;
  /** Free space where the client downloads to; null when unknown. */
  freeBytes: number | null;
  bytesPerSecond: number;
}

/** The job is gone, but its downloaded folder was left on disk. Not a failure. */
export interface FolderLeft {
  path: string;
  reason: string;
}

export interface DownloadClient extends Plugin {
  /** The client's own id for the job, which the host stores on the Grab and joins on. */
  add(
    conn: Connection,
    request: AddRequest,
    signal?: AbortSignal,
  ): Promise<string>;
  /** Queue and history together, restricted to `category` when it is not empty. */
  list(
    conn: Connection,
    category: string,
    signal?: AbortSignal,
  ): Promise<Item[]>;
  /**
   * Deletes the job, and its downloaded files with `deleteData`. A job already gone is not an error. Says which folder
   * it left when deleting it could not be shown safe (see `conn.keep`).
   */
  remove(
    conn: Connection,
    clientId: string,
    deleteData: boolean,
    signal?: AbortSignal,
  ): Promise<FolderLeft | null>;
  /** Left out, the host falls back to `test`. */
  status?(conn: Connection, signal?: AbortSignal): Promise<Status>;
}
