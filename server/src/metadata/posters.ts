import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { MetadataError } from "./error.ts";
import type { Fetch } from "./http.ts";
import { tmdbImageBase } from "./tmdb.ts";
import type { Kind } from "./types.ts";

const day = 24 * 60 * 60 * 1000;
/** How old a poster gets before `ensure` downloads it again. */
const maxAgeMs = 30 * day;
// The longest a poster may be kept: TMDB's terms forbid caching its content for more than six months. Past it a poster
// is never served and the sweep deletes it.
const keepLimitMs = 180 * day;
/** The one width Kestrel caches: sharp enough across the top of a phone's Title page. */
const size = "w500";

export interface PosterOptions {
  /** Posters live in <configDir>/cache/posters. */
  configDir: string;
  imageBase?: string;
  fetch?: Fetch;
  now?: () => number;
}

/** TMDB posters cached on disk, one file per Title, beside a `.src` file naming the poster path it came from. */
export class Posters {
  #dir: string;
  #base: string;
  #fetch: Fetch;
  #now: () => number;

  constructor(options: PosterOptions) {
    this.#dir = join(options.configDir, "cache", "posters");
    this.#base = (options.imageBase ?? tmdbImageBase).replace(/\/+$/, "");
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? Date.now;
  }

  #path(kind: Kind, tmdbId: number, extension = "jpg"): string {
    return join(this.#dir, `${kind}-${tmdbId}.${extension}`);
  }

  // How old the file is, or null when there is none.
  async #age(path: string): Promise<number | null> {
    try {
      return this.#now() - (await stat(path)).mtimeMs;
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  /** The file of a poster on disk that is not past the six-month limit. It may be stale: `ensure` renews it. */
  async cached(kind: Kind, tmdbId: number): Promise<string | null> {
    const path = this.#path(kind, tmdbId);
    const age = await this.#age(path);
    return age === null || age > keepLimitMs ? null : path;
  }

  async remove(kind: Kind, tmdbId: number): Promise<void> {
    await rm(this.#path(kind, tmdbId), { force: true });
    await rm(this.#path(kind, tmdbId, "src"), { force: true });
  }

  /** Deletes every poster past the six-month limit, asked for or not. */
  async sweep(): Promise<void> {
    let files: string[];
    try {
      files = await readdir(this.#dir);
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
    for (const file of files) {
      const path = join(this.#dir, file);
      const age = await this.#age(path);
      if (age !== null && age > keepLimitMs) await rm(path, { force: true });
    }
  }

  /**
   * The poster's file, or null for a Title without one. It is downloaded when it is not cached, is older than 30 days or
   * came from another poster path. If that download fails, a stale poster is still served unless it is past six months.
   */
  async ensure(
    kind: Kind,
    tmdbId: number,
    posterPath: string | null,
  ): Promise<string | null> {
    if (!posterPath) return null;
    const path = this.#path(kind, tmdbId);
    let age = await this.#age(path);
    if (age !== null && age > keepLimitMs) {
      await this.remove(kind, tmdbId);
      age = null;
    }
    if (age !== null && age <= maxAgeMs) {
      const source = await readFile(
        this.#path(kind, tmdbId, "src"),
        "utf8",
      ).catch(() => "");
      if (source === posterPath) return path;
    }
    try {
      await this.#download(kind, tmdbId, posterPath);
    } catch (error) {
      if (age === null) throw error;
    }
    return path;
  }

  async #download(
    kind: Kind,
    tmdbId: number,
    posterPath: string,
  ): Promise<void> {
    let image: Uint8Array;
    try {
      const response = await this.#fetch(
        `${this.#base}/${size}/${posterPath.replace(/^\/+/, "")}`,
        { signal: AbortSignal.timeout(30_000) },
      );
      if (response.status !== 200) {
        await response.body?.cancel();
        throw new Error(`answered ${response.status}`);
      }
      image = await response.bytes();
    } catch (error) {
      throw new MetadataError(
        "unavailable",
        `fetching the poster: ${error instanceof Error ? error.message : error}`,
      );
    }
    await mkdir(this.#dir, { recursive: true });
    // Write beside the target and rename, so a half-written poster is never served.
    const temporary = join(this.#dir, `poster-${crypto.randomUUID()}.partial`);
    try {
      await writeFile(temporary, image);
      const at = new Date(this.#now());
      await utimes(temporary, at, at);
      await rename(temporary, this.#path(kind, tmdbId));
    } finally {
      await rm(temporary, { force: true });
    }
    // The sidecar comes last: it never names an image that is not stored.
    await writeFile(this.#path(kind, tmdbId, "src"), posterPath);
  }
}

const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";
