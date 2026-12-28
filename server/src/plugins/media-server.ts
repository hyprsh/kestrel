/** media_server.v1: tell a media server that a Title folder changed, so new files show up without a full scan. */
import type { Connection, Plugin } from "./plugin.ts";

export interface Change {
  /** Sent exactly as Kestrel sees it. */
  path: string;
  kind: "created" | "modified" | "deleted";
}

/** One play of an episode, by any account. */
export interface Play {
  viewedAt: number;
  /** The server's own key for the show, for `showGuids`. */
  showKey: string;
  season: number;
  episode: number;
}

export interface Plays {
  /** Oldest first. */
  items: Play[];
  /** The time of the newest history entry read, of any kind; 0 when there was none. The next read starts here. */
  through: number;
}

export interface MediaServer extends Plugin {
  /** A folder the server cannot place is `not_found`, naming it; the other changes are still sent. */
  refresh(
    conn: Connection,
    changes: Change[],
    signal?: AbortSignal,
  ): Promise<void>;
}

/** A media server that also keeps every account's play history. */
export interface PlayHistory extends MediaServer {
  /** The episode plays since `since` (0: from the oldest). */
  plays(conn: Connection, since: number, signal?: AbortSignal): Promise<Plays>;
  /** The external ids of a show ("tvdb://81189"). A show the server no longer has is `not_found`. */
  showGuids(
    conn: Connection,
    showKey: string,
    signal?: AbortSignal,
  ): Promise<string[]>;
}

export const hasPlayHistory = (server: MediaServer): server is PlayHistory =>
  "plays" in server;
