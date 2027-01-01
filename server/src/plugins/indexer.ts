/**
 * indexer.v1: ask an indexer what it can search, search it (by ID, by text, or as a feed) and fetch a release's NZB.
 * One `search` call is one request to the indexer. Paging, the fall-back from an ID search to a text search and pacing
 * belong to the host (`../indexers/`).
 */
import type { Connection, Plugin } from "./plugin.ts";

/** Whether one kind of search is offered and which parameters it takes; no `params` when the indexer does not say. */
export interface SearchCaps {
  available: boolean;
  params: string[];
}

export interface Caps {
  /** Results a request returns by default and at most; 0 when the indexer does not say. */
  pageSize: number;
  maxPageSize: number;
  text: SearchCaps;
  movie: SearchCaps;
  tv: SearchCaps;
  categories: { id: number; name: string }[];
}

/** What a search is for. It picks the category set. Music is only searched by text. */
export type Media = "movie" | "tv" | "music";

/** By the external IDs on the query, by free text, or the newest releases of the media's categories. */
export type Mode = "ids" | "text" | "rss";

export interface SearchQuery {
  media: Media;
  mode: Mode;
  /** The free text (`text`), or a title hint for `ids`. */
  text?: string;
  /** "tt" followed by digits. */
  imdbId?: string;
  tmdbId?: number;
  tvdbId?: number;
  /** As given ("1", "2024" and "03/15" for a daily show); "0" (specials) is sent as "00". A season pack has no episode. */
  season?: string;
  episode?: string;
  /** Overrides the instance's category set. */
  categories?: number[];
  offset?: number;
  /** Left out, the indexer's default. */
  limit?: number;
}

/** The quota an indexer reported with an answer. */
export interface Limits {
  apiCurrent: number;
  apiMax: number;
  grabCurrent: number;
  grabMax: number;
}

export interface Release {
  /** Stable per indexer: the key for de-duplication and the Blocklist. */
  guid: string;
  title: string;
  /** What `fetch` takes. */
  downloadUrl: string;
  /** The indexer's page for the release. */
  infoUrl: string;
  /** When it was posted to Usenet, else the feed's date; Unix ms, 0 when unknown. */
  publishDate: number;
  size: number;
  categories: number[];
  imdbId: string;
  /** The numeric ids are 0 when the indexer gives none. */
  tmdbId: number;
  tvdbId: number;
  /** Without "S"/"E" or leading zeros ("0" for specials), empty when absent. */
  season: string;
  episode: string;
  /** The names the indexer gives; they beat what the name parser guesses. */
  languages: string[];
  grabs: number;
  /** A pre-matched scene release; `nuked` one the scene pulled. */
  scene: boolean;
  nuked: boolean;
  /** The indexer's password flag: 0 none, anything else is suspect. */
  password: number;
  files: number;
  group: string;
}

export interface SearchResult {
  releases: Release[];
  /** Place the page in the full result; `total` is 0 when unknown. */
  offset: number;
  total: number;
  /** null when the indexer reported none. */
  limits: Limits | null;
}

export interface Indexer extends Plugin {
  caps(conn: Connection, signal?: AbortSignal): Promise<Caps>;
  /** A spent request budget is `rate_limited` with limit "search". */
  search(
    conn: Connection,
    query: SearchQuery,
    signal?: AbortSignal,
  ): Promise<SearchResult>;
  /** The NZB. A release the indexer no longer has is `not_found`; a spent download budget `rate_limited`, "grab". */
  fetch(
    conn: Connection,
    downloadUrl: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
}
