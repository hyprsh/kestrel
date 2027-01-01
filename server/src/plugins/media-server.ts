/** media_server.v1: tell a media server that a Title folder changed, so new files show up without a full scan. */
import type { Connection, Plugin } from "./plugin.ts";

export interface Change {
  /** Sent exactly as Kestrel sees it. */
  path: string;
  kind: "created" | "modified" | "deleted";
}

/** One finished or abandoned viewing of a movie or an episode, by one of the server's profiles. */
export interface Play {
  /** The server's own id for this viewing. A later read may name it again, with more watched. */
  ref: string;
  endedAt: number;
  /** The login account and, within it, the household profile that played. */
  account: string;
  profile: string;
  profileName: string;
  kind: "movie" | "episode";
  /** The server's own key for the movie or the episode, for `catalog`. */
  itemKey: string;
  /** Null for a movie. */
  season: number | null;
  episode: number | null;
  /** The server's own judgement: played to the end, or near enough. */
  completed: boolean;
  playedSeconds: number | null;
  durationSeconds: number | null;
  /** The copy that was played: the server's key for the file and its resolution, as the server words it. */
  fileKey: string | null;
  resolution: string | null;
}

/**
 * An item a profile marked as watched, or imported from elsewhere, or played: the server keeps one per profile and
 * item, without saying what kind of item it is.
 */
export interface Mark {
  /** The same for every read of this profile and item. */
  ref: string;
  /** When it was last marked or played. */
  at: number;
  profile: string;
  profileName: string;
  itemKey: string;
  completed: boolean;
  playedSeconds: number | null;
  durationSeconds: number | null;
}

/** Starts the `ref` of a mark, which is stored as a play but is not a viewing the server watched happen. */
export const markRef = "mark:";

export interface Plays {
  /** Oldest first. */
  items: Play[];
  /** The time of the newest history entry read, of any kind; 0 when there was none. The next read starts here. */
  through: number;
}

export interface CatalogEntry {
  /** An episode's show, to look up in turn; null otherwise. */
  showKey: string | null;
  tmdbId: number | null;
  tvdbId: number | null;
  /** Null for a show, and for anything else that is not played by itself. */
  kind: "movie" | "episode" | null;
  /** Null for all but an episode. */
  season: number | null;
  episode: number | null;
}

/** A movie or a show on a profile's watchlist. */
export interface Watchlisted {
  kind: "movie" | "series";
  tmdbId: number | null;
  tvdbId: number | null;
}

export interface MediaServer extends Plugin {
  /** It plays music too. One that does not is not told of album folders. */
  music?: true;
  /** A folder the server cannot place is `not_found`, naming it; the other changes are still sent. */
  refresh(
    conn: Connection,
    changes: Change[],
    signal?: AbortSignal,
  ): Promise<void>;
}

/** A media server that also keeps every account's play history. */
export interface PlayHistory extends MediaServer {
  /** The plays since `since` (0: from the oldest). */
  plays(conn: Connection, since: number, signal?: AbortSignal): Promise<Plays>;
  /** Every profile's marks, of those the server gives. */
  marks(conn: Connection, signal?: AbortSignal): Promise<Mark[]>;
  /** What is on any profile's watchlist, all of it. It throws rather than leave something out. */
  watchlist(conn: Connection, signal?: AbortSignal): Promise<Watchlisted[]>;
  /** Looks items up by their key; null for one the server no longer has. */
  catalog(
    conn: Connection,
    signal?: AbortSignal,
  ): (key: string) => Promise<CatalogEntry | null>;
}

export const hasPlayHistory = (server: MediaServer): server is PlayHistory =>
  "plays" in server;
