/**
 * Files a downloaded Album. It makes a new album folder or nothing: all tracks are put in a hidden folder first, which
 * then gets its name in one step. Nothing that is there is ever replaced, renamed or deleted, and running it again after
 * a crash is safe.
 */
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { AlbumJob, ImportOutcome } from "../acquire/importing.ts";
import type { Store } from "../db/store.ts";
import {
  codeOfError,
  exists,
  extension,
  isInside,
  type Link,
  place,
} from "../imports/files.ts";
import { stallReason, stallReasons } from "../imports/import.ts";
import { MetadataError } from "../metadata/error.ts";
import {
  type AudioInfo,
  type AudioProber,
  NotInstalled,
} from "../probe/probe.ts";
import {
  audioIn,
  folderOf,
  type NamedAlbum,
  newFolder,
  trackName,
} from "./folders.ts";
import type { MusicBrainz, Track } from "./musicbrainz.ts";
import { matchMixed, matchTracks, type TrackFile } from "./tracks.ts";

interface AlbumRecord extends NamedAlbum {
  id: number;
  mbid: string;
  release_mbid: string;
}

interface Filed {
  path: string;
  size: number;
  mtime_ms: number;
}

export interface AlbumFilesDeps {
  store: Store;
  roots: () => string[];
  rootUsable: (root: string) => boolean;
  prober: AudioProber;
  musicbrainz: Pick<MusicBrainz, "editions">;
  /** Told of each album folder that was made or deleted. */
  folderChanged: (folder: string) => void;
  /** Tests make it fail. */
  link?: Link;
  now?: () => number;
}

const stalled = (reason: string): ImportOutcome => ({
  status: "stalled",
  reason,
});
/** Files that are not the Album. A person can look at what they picked themselves. */
const unfit = (
  code: "not_the_album" | "no_music",
  reason: string,
): ImportOutcome => ({ status: "stalled", reason, unfit: code });
const rejected = (reason: string): ImportOutcome => ({
  status: "rejected",
  reason,
});

export function createAlbumFiles({
  store: { db },
  roots,
  rootUsable,
  prober,
  musicbrainz,
  folderChanged,
  link,
  now = Date.now,
}: AlbumFilesDeps) {
  const albumOf = (id: number) =>
    db
      .query<AlbumRecord, [number]>(
        "SELECT id, mbid, release_mbid, artist, title, year FROM albums WHERE id = ?",
      )
      .get(id);

  const filesOf = (id: number) =>
    db
      .query<Filed & { grab_id: number | null }, [number]>(
        "SELECT path, size, mtime_ms, grab_id FROM album_files WHERE album_id = ? ORDER BY disc, number",
      )
      .all(id);

  const othersOf = (id: number) =>
    new Set(
      db
        .query<{ path: string }, [number]>(
          "SELECT path FROM album_files WHERE album_id != ?",
        )
        .all(id)
        .map((f) => dirname(f.path)),
    );

  /** The folder this Album is in already, whoever made it. */
  function existing(albumId: number): string | null {
    const album = albumOf(albumId);
    if (!album) return null;
    const own = filesOf(albumId)[0];
    if (own && exists(dirname(own.path))) return dirname(own.path);
    return folderOf(roots(), album, othersOf(albumId));
  }

  async function probeAll(
    paths: string[],
    signal?: AbortSignal,
  ): Promise<Map<string, AudioInfo> | ImportOutcome> {
    const out = new Map<string, AudioInfo>();
    for (const path of paths) {
      try {
        const info = await prober(path, signal);
        if (!info.codec || !info.durationMs) return rejected("broken_file");
        out.set(path, info);
      } catch (error) {
        if (error instanceof NotInstalled)
          return stalled(stallReasons.noFfprobe);
        if (signal?.aborted) return stalled("interrupted");
        return rejected("broken_file");
      }
    }
    return out;
  }

  /**
   * The edition the files are, with the files in the order of its tracks: the one Kestrel holds, else any other. Without
   * `others` MusicBrainz is not asked for those.
   */
  async function editionFor(
    album: Pick<AlbumRecord, "id" | "mbid" | "release_mbid">,
    files: TrackFile[],
    others = true,
    signal?: AbortSignal,
  ): Promise<{ mbid: string; tracks: Track[]; files: TrackFile[] } | string> {
    const held = db
      .query<Track, [number]>(
        "SELECT disc, number, title, artist, length_ms AS lengthMs FROM album_tracks WHERE album_id = ? ORDER BY disc, number",
      )
      .all(album.id);
    const all = [{ mbid: album.release_mbid, tracks: held }];
    const order = matchTracks(files, held);
    if (order) return { ...all[0]!, files: order };
    if (others)
      for await (const edition of musicbrainz.editions(
        album.mbid,
        files.length,
        album.release_mbid,
        signal,
      )) {
        const order = matchTracks(files, edition.tracks);
        if (order) return { ...edition, files: order };
        all.push(edition);
      }
    for (const edition of all) {
      const order = matchMixed(files, edition.tracks);
      if (order) return { ...edition, files: order };
    }
    return files.length === held.length
      ? "not the tracks of this album: their titles or lengths differ"
      : `not the tracks of this album: the download has ${files.length}, the album ${held.length}`;
  }

  const partialOf = (root: string, grabId: number) =>
    join(root, `.kestrel-album-${grabId}.partial`);

  const forget = (albumId: number) =>
    db.query("DELETE FROM album_files WHERE album_id = ?").run(albumId);

  /** The end of an Import whose rows an earlier run wrote before it died; null when there is nothing of it. */
  function resumed(job: AlbumJob): ImportOutcome | null {
    const files = filesOf(job.albumId).filter((f) => f.grab_id === job.id);
    if (!files[0]) return null;
    const folder = dirname(files[0].path);
    const root = roots().find((r) => isInside(folder, r));
    const partial = root && partialOf(root, job.id);
    if (partial && exists(partial) && !exists(folder)) {
      mkdirSync(dirname(folder), { recursive: true });
      renameSync(partial, folder);
      folderChanged(folder);
    }
    const there = ({ path, size }: Filed) =>
      exists(path) && lstatSync(path).size === size;
    if (files.every(there))
      return { status: "imported", paths: [folder], replaced: 0 };
    // Somebody else made a folder of that name meanwhile.
    forget(job.albumId);
    return null;
  }

  async function file(
    job: AlbumJob,
    {
      signal,
      checking,
    }: { signal?: AbortSignal; checking?: (n: number) => void },
  ): Promise<ImportOutcome> {
    const album = albumOf(job.albumId);
    if (!album) return stalled("the Album no longer exists");
    const [root] = roots();
    if (!root) return stalled("no music folder is set");
    // All of them: the Album may be in the one that is not there.
    if (!roots().every(rootUsable)) return stalled(stallReasons.rootFolder);
    const before = resumed(job);
    if (before) return before;
    // What a run left that died before it wrote a row.
    const partial = partialOf(root, job.id);
    rmSync(partial, { recursive: true, force: true });
    const there = existing(album.id);
    if (there) return stalled(`${there} is there already`);

    let found;
    try {
      found = audioIn(job.outputPath);
    } catch (error) {
      if (codeOfError(error) !== "ENOENT") throw error;
      return stalled("download folder not found");
    }
    if (!found.files.length)
      return found.archives
        ? rejected("incomplete_archive")
        : unfit("no_music", "no music files");
    checking?.(found.files.length);
    const infos = await probeAll(found.files, signal);
    if (!(infos instanceof Map)) return infos;

    let edition;
    try {
      edition = await editionFor(
        album,
        [...infos].map(([path, info]) => ({
          path,
          lengthMs: info.durationMs,
          disc: info.disc,
          number: info.track,
          title: info.title,
        })),
      );
    } catch (error) {
      if (error instanceof MetadataError) return stalled(error.message);
      throw error;
    }
    if (typeof edition === "string")
      return found.archives
        ? rejected("incomplete_archive")
        : unfit("not_the_album", edition);
    const { tracks, files } = edition;

    try {
      mkdirSync(partial);
      const names = tracks.map((t, i) =>
        trackName(t, tracks, extension(files[i]!.path)),
      );
      for (const [i, name] of names.entries()) {
        signal?.throwIfAborted();
        await place(files[i]!.path, join(partial, name), link);
      }
      // From here on nothing waits, so nothing can come in between.
      const late = existing(album.id);
      if (late) {
        rmSync(partial, { recursive: true, force: true });
        return stalled(`${late} is there already`);
      }
      const folder = newFolder(root, album, exists);
      if (exists(folder)) {
        rmSync(partial, { recursive: true, force: true });
        return stalled(`${folder} is there already`);
      }
      const write = db.transaction(() => {
        // Canceled or discarded, or the Album removed, while the files were read. The id alone can be a newer Grab's.
        if (
          !db
            .query(
              "SELECT 1 FROM grabs WHERE id = ? AND album_id = ? AND client_job_id = ? AND state = 'importing'",
            )
            .get(job.id, album.id, job.clientJobId)
        )
          throw new Error("the Grab was canceled");
        forget(album.id);
        if (edition.mbid !== album.release_mbid) {
          db.query("UPDATE albums SET release_mbid = ? WHERE id = ?").run(
            edition.mbid,
            album.id,
          );
          db.query("DELETE FROM album_tracks WHERE album_id = ?").run(album.id);
          const insert = db.query(
            "INSERT INTO album_tracks (album_id, disc, number, title, artist, length_ms) VALUES (?, ?, ?, ?, ?, ?)",
          );
          for (const t of tracks)
            insert.run(
              album.id,
              t.disc,
              t.number,
              t.title,
              t.artist,
              t.lengthMs,
            );
        }
        const insert = db.query(
          "INSERT INTO album_files (album_id, disc, number, grab_id, path, size, mtime_ms, codec, bitrate, bit_depth, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        );
        for (const [i, track] of tracks.entries()) {
          const { size, mtimeMs } = lstatSync(join(partial, names[i]!));
          const info = infos.get(files[i]!.path)!;
          insert.run(
            album.id,
            track.disc,
            track.number,
            job.id,
            join(folder, names[i]!),
            size,
            Math.trunc(mtimeMs),
            info.codec,
            info.bitrate,
            info.bitDepth,
            now(),
          );
        }
      });
      write();
      try {
        mkdirSync(dirname(folder), { recursive: true });
        renameSync(partial, folder);
      } catch (error) {
        forget(album.id);
        throw error;
      }
      folderChanged(folder);
      return { status: "imported", paths: [folder], replaced: 0 };
    } catch (error) {
      rmSync(partial, { recursive: true, force: true });
      throw error;
    }
  }

  return {
    existing,
    editionFor,

    /** Whether every music folder is there, without which nobody knows which Albums are. */
    ready: () => roots().every(rootUsable),

    /** Deletes the hidden folders of Imports that died and whose Grab is gone. False if a music folder is not there. */
    tidy(): boolean {
      let all = true;
      for (const root of roots()) {
        let names: string[];
        try {
          names = readdirSync(root);
        } catch {
          all = false;
          continue;
        }
        for (const name of names) {
          const id = /^\.kestrel-album-(\d+)\.partial$/.exec(name)?.[1];
          if (
            id &&
            !db
              .query(
                "SELECT 1 FROM grabs WHERE id = ? AND album_id IS NOT NULL AND state = 'importing'",
              )
              .get(Number(id))
          )
            try {
              rmSync(join(root, name), { recursive: true, force: true });
            } catch (error) {
              console.warn(`deleting ${join(root, name)} failed:`, error);
            }
        }
      }
      return all;
    },

    /** Whether the disk with an Album's files is there, so that a missing file is really gone. */
    reachable(albumId: number): boolean {
      const files = filesOf(albumId);
      if (files.some(({ path }) => exists(path))) return true;
      // Of an unmounted disk an empty folder can be left.
      const shows = (root: string) =>
        rootUsable(root) && readdirSync(root).some((n) => !n.startsWith("."));
      return files.every(({ path }) => {
        const root = roots().find((r) => isInside(path, r));
        return !!root && shows(root);
      });
    },

    /** Never throws: what goes wrong is the Release's fault (rejected) or has to be looked at (stalled). */
    async import(
      job: AlbumJob,
      run: { signal?: AbortSignal; checking?: (files: number) => void } = {},
    ): Promise<ImportOutcome> {
      try {
        return await file(job, run);
      } catch (error) {
        if (!run.signal?.aborted)
          console.warn(`importing ${job.releaseName} failed:`, error);
        return stalled(stallReason(error));
      }
    },

    /**
     * Deletes the files Kestrel filed for an Album, and the folders this leaves empty. A file that was changed since, or
     * that Kestrel did not file, stays; the paths of the changed ones are returned.
     */
    remove(albumId: number): string[] {
      const left: string[] = [];
      const files = filesOf(albumId);
      for (const { path, size, mtime_ms } of files) {
        let now;
        try {
          now = lstatSync(path);
        } catch (error) {
          if (codeOfError(error) === "ENOENT") continue;
          throw error;
        }
        if (
          now.isFile() &&
          now.size === size &&
          Math.trunc(now.mtimeMs) === mtime_ms
        )
          unlinkSync(path);
        else left.push(path);
      }
      if (!files[0]) return left;
      const folder = dirname(files[0].path);
      for (const dir of [folder, dirname(folder)]) {
        // rmdir only takes an empty folder. The Root folder itself stays.
        if (!roots().some((root) => isInside(dir, root))) break;
        try {
          rmdirSync(dir);
        } catch {
          break;
        }
      }
      folderChanged(folder);
      return left;
    },
  };
}

export type AlbumFiles = ReturnType<typeof createAlbumFiles>;
