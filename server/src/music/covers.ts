// Album covers from the Cover Art Archive, cached on disk. Its answers and where they lead come from outside.
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MetadataError } from "../metadata/error.ts";
import type { Fetch } from "../metadata/http.ts";
import { type Picture, readPicture } from "../youtube/pictures.ts";

// The archive sends on to the Internet Archive, which sends on to one of its machines.
const hosts = /(^|\.)(coverartarchive\.org|archive\.org)$/;
const maxRedirects = 4;
/** How long before an album without a cover is asked about again. */
const againMs = 7 * 24 * 3_600_000;

export interface CoverOptions {
  /** Covers live in <configDir>/cache/covers. */
  configDir: string;
  fetch?: Fetch;
  now?: () => number;
}

export class Covers {
  #dir: string;
  #fetch: Fetch;
  #now: () => number;
  #running = new Map<number, Promise<string | null>>();

  constructor(options: CoverOptions) {
    this.#dir = join(options.configDir, "cache", "covers");
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? Date.now;
  }

  #path = (id: number, extension: string) =>
    join(this.#dir, `${id}.${extension}`);

  /** The cover's file, downloaded the first time, or null for an album without one. */
  ensure(id: number, mbid: string): Promise<string | null> {
    const running = this.#running.get(id);
    if (running) return running;
    const work = this.#ensure(id, mbid).finally(() => this.#running.delete(id));
    this.#running.set(id, work);
    return work;
  }

  async #ensure(id: number, mbid: string): Promise<string | null> {
    for (const extension of ["jpg", "png"])
      if (await Bun.file(this.#path(id, extension)).exists())
        return this.#path(id, extension);
    const none = this.#path(id, "none");
    const since = await stat(none).then(
      (s) => this.#now() - s.mtimeMs,
      () => Infinity,
    );
    if (since < againMs) return null;
    let picture: Picture | null;
    try {
      picture = await this.#download(mbid);
    } catch (error) {
      throw new MetadataError(
        "unavailable",
        `fetching the cover: ${error instanceof Error ? error.message : error}`,
      );
    }
    await mkdir(this.#dir, { recursive: true });
    if (!picture) {
      await writeFile(none, "");
      return null;
    }
    // Written beside the target and renamed, so a half-written cover is never served.
    const temporary = this.#path(id, `${crypto.randomUUID()}.partial`);
    const path = this.#path(id, picture.extension);
    try {
      await writeFile(temporary, picture.bytes);
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
    await rm(none, { force: true });
    return path;
  }

  async #download(mbid: string): Promise<Picture | null> {
    let url = `https://coverartarchive.org/release-group/${mbid}/front-500`;
    const signal = AbortSignal.timeout(45_000);
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const at = new URL(url);
      if (at.protocol !== "https:" || !hosts.test(at.hostname))
        throw new Error(`not a cover's address: ${at.hostname}`);
      const response = await this.#fetch(at.href, {
        redirect: "manual",
        signal,
      });
      const next = response.headers.get("Location");
      if (response.status >= 300 && response.status < 400 && next) {
        await response.body?.cancel();
        url = new URL(next, at).href;
        continue;
      }
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      return readPicture(response);
    }
    throw new Error("too many redirects");
  }

  async remove(id: number): Promise<void> {
    await this.#running.get(id)?.catch(() => {});
    for (const extension of ["jpg", "png", "none"])
      await rm(this.#path(id, extension), { force: true });
  }
}
