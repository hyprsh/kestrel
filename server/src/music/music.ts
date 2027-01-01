/**
 * Music: albums the household wants. An Album stands beside Titles, not among them: it has no Versions or Profile, and
 * what it is comes from MusicBrainz. Without a music Root folder Music is off, and nothing outside is asked.
 */
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { searchTitles } from "../acquire/names.ts";
import { createBlocked } from "../acquire/releases.ts";
import { conflict, notFound, Problem } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import type { Failure, How, Indexers } from "../indexers/indexers.ts";
import type { AlbumFiles } from "./import.ts";
import type { Covers } from "./covers.ts";
import { createAlbumSearch } from "./auto.ts";
import {
  type AlbumGrabDeps,
  type AlbumRelease,
  better,
  createAlbumGrabs,
} from "./grab.ts";
import { matchAlbum, searchTexts } from "./match.ts";
import {
  type FoundAlbum,
  isMbid,
  type MusicBrainz,
  type Track,
} from "./musicbrainz.ts";

export interface AlbumRow {
  id: number;
  mbid: string;
  artist: string;
  title: string;
  type: string;
  year: number | null;
  tracks: number;
  added_at: number;
}

const maxQuery = 200;
/** As for a Title's manual search: shorter than the 60 s after which a proxy gives up. */
const searchDeadlineMs = 45_000;

export interface MusicDeps {
  store: Store;
  history: History;
  /** The music Root folders; none turns Music off. */
  roots: () => string[];
  musicbrainz: MusicBrainz;
  covers: Covers;
  indexers: Pick<
    Indexers,
    "fetch" | "search" | "markFit" | "canSweep" | "sweepBlock" | "enabledCount"
  >;
  downloads: AlbumGrabDeps["downloads"];
  files: Pick<
    AlbumFiles,
    "existing" | "reachable" | "ready" | "remove" | "tidy"
  >;
  /** Cancels what is being downloaded for an Album. */
  cancelAlbum: (id: number) => Promise<void>;
  discard: AlbumGrabDeps["discard"];
  grabsPaused: () => boolean;
  /** Starts a search pass soon. */
  kickSearch: () => void;
  /** Told when what an Album's page or Home says moved without an event. */
  changed: () => void;
}

export function createMusic({
  store,
  history,
  roots,
  musicbrainz,
  covers,
  indexers,
  downloads,
  files,
  cancelAlbum,
  discard,
  grabsPaused,
  kickSearch,
  changed,
}: MusicDeps) {
  const { db } = store;
  const blocked = createBlocked(store);
  const grabs = createAlbumGrabs({
    store,
    history,
    indexers,
    downloads,
    blocked,
    existing: files.existing,
    discard: async (grabId) => {
      // Music can be switched off while the new one is fetched, and while this one goes.
      mustBeOn();
      const done = await discard(grabId);
      mustBeOn();
      return done;
    },
    now: Date.now,
  });
  const auto = createAlbumSearch({
    store,
    history,
    roots,
    files,
    indexers,
    downloads,
    grabs,
    find: (id, signal) => find(id, { sweep: true, signal }),
    grabsPaused,
    kick: kickSearch,
    changed,
    now: Date.now,
  });
  const columns =
    "id, mbid, artist, title, type, year, added_at, (SELECT count(*) FROM album_tracks WHERE album_id = albums.id) AS tracks";
  const byMbid = (mbid: string) =>
    db
      .query<AlbumRow, [string]>(`SELECT ${columns} FROM albums WHERE mbid = ?`)
      .get(mbid);

  function album(id: number): AlbumRow {
    const row = db
      .query<AlbumRow, [number]>(`SELECT ${columns} FROM albums WHERE id = ?`)
      .get(id);
    if (!row) throw notFound("no such Album");
    return row;
  }

  function mustBeOn(): void {
    if (!roots().length)
      throw new Problem(
        409,
        "music_off",
        "Music is off: add a music Root folder first",
      );
  }

  const tracksOf = (id: number) =>
    db
      .query<Track, [number]>(
        "SELECT disc, number, title, artist, length_ms AS lengthMs FROM album_tracks WHERE album_id = ? ORDER BY disc, number",
      )
      .all(id);

  function filesOf(id: number) {
    const row = db
      .query<
        {
          path: string;
          size: number;
          codec: string;
          bitrate: number;
          bit_depth: number;
        },
        [number]
      >(
        // An edition is one codec as a rule; of a mixed one the worst track counts.
        `SELECT min(path) AS path, sum(size) AS size, CAST(avg(bitrate) AS INTEGER) AS bitrate, min(bit_depth) AS bit_depth,
           (SELECT codec FROM album_files WHERE album_id = f.album_id ORDER BY bit_depth, disc, number LIMIT 1) AS codec
         FROM album_files f WHERE album_id = ? GROUP BY album_id`,
      )
      .get(id);
    if (!row) return null;
    const { path, ...rest } = row;
    const folder = dirname(path);
    // Deleted by hand, so it can be grabbed again. Of a disk that is not there nothing is known.
    if (!existsSync(folder) && files.reachable(id)) return null;
    return { folder, ...rest };
  }

  /** Discarding a stalled Import is a person's own choice, not a failure to tell of. */
  function failedGrab(id: number) {
    const last = db
      .query<
        {
          state: string;
          release_name: string;
          failure: string;
          message: string | null;
          at: number;
        },
        [number]
      >(
        "SELECT state, release_name, coalesce(failure, '') AS failure, failure_message AS message, updated_at AS at FROM grabs WHERE album_id = ? ORDER BY id DESC LIMIT 1",
      )
      .get(id);
    if (last?.state !== "failed" || last.failure === "discarded") return null;
    const { state: _, ...failed } = last;
    return failed;
  }

  /** Asks every indexer for an Album. Releases that are not it are left out. */
  async function find(id: number, how: How) {
    mustBeOn();
    const { artist, title, type } = album(id);
    const wanted = { artist, title, type, tracks: tracksOf(id) };
    const found = await indexers.search(
      { media: "music", titles: searchTitles(...searchTexts(wanted)) },
      how,
    );
    const items = found.releases.flatMap((release): AlbumRelease[] => {
      const match = matchAlbum(wanted, release);
      return match
        ? [
            {
              id: crypto.randomUUID(),
              release,
              blocked: blocked(release),
              ...match,
            },
          ]
        : [];
    });
    indexers.markFit(
      found.searches,
      new Set(items.map((i) => i.release.indexerId)),
    );
    return { items, failures: found.failures };
  }

  const taken = (a: AlbumRow) =>
    conflict(`${a.title} by ${a.artist} is in the Library already`);

  return {
    albums: () =>
      db
        .query<AlbumRow, []>(
          `SELECT ${columns} FROM albums ORDER BY added_at DESC, id DESC`,
        )
        .all(),

    album: (id: number) => ({
      album: album(id),
      tracks: tracksOf(id),
      files: filesOf(id),
      failed: failedGrab(id),
      ...auto.state(id),
    }),

    /** Albums by name, each with its id in the Library if it is there. */
    async search(
      query: string,
      signal?: AbortSignal,
    ): Promise<(FoundAlbum & { albumId: number | null })[]> {
      mustBeOn();
      const q = query.trim();
      if (!q || q.length > maxQuery)
        throw new Problem(
          422,
          "validation",
          `Enter an artist or album of at most ${maxQuery} characters`,
        );
      return (await musicbrainz.search(q, signal)).map((found) => ({
        ...found,
        albumId: byMbid(found.mbid)?.id ?? null,
      }));
    },

    async add(mbid: string): Promise<AlbumRow> {
      mustBeOn();
      if (!isMbid(mbid))
        throw new Problem(422, "validation", "This is not a MusicBrainz id");
      const there = byMbid(mbid);
      if (there) throw taken(there);
      const full = await musicbrainz.album(mbid);
      const id = db.transaction(() => {
        // Added meanwhile, or under the id MusicBrainz joined this one to.
        const now = byMbid(full.mbid);
        if (now) throw taken(now);
        const { id } = db
          .query<
            { id: number },
            [string, string, string, string, string, number | null, number]
          >(
            "INSERT INTO albums (mbid, release_mbid, artist, title, type, year, added_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
          )
          .get(
            full.mbid,
            full.releaseMbid,
            full.artist,
            full.title,
            full.type,
            full.year,
            Date.now(),
          )!;
        const insert = db.query(
          "INSERT INTO album_tracks (album_id, disc, number, title, artist, length_ms) VALUES (?, ?, ?, ?, ?, ?)",
        );
        for (const t of full.tracks)
          insert.run(id, t.disc, t.number, t.title, t.artist, t.lengthMs);
        return id;
      })();
      history.record({
        kind: "album_added",
        message: `Added ${full.title} by ${full.artist}`,
        reason: "added by hand",
        data: { album_id: id },
      });
      return album(id);
    },

    /** With `deleteFiles` what Kestrel filed goes too, if it is unchanged. Says which files were left for that. */
    async remove(id: number, deleteFiles: boolean): Promise<string[]> {
      const { title, artist } = album(id);
      // An unmounted disk looks like files already gone.
      if (deleteFiles && !files.reachable(id))
        throw conflict("The music folder with its files cannot be reached");
      // First, so that a client that cannot be reached leaves everything as it was.
      await cancelAlbum(id);
      grabs.forget(id);
      auto.forget(id);
      files.tidy();
      const left = deleteFiles ? files.remove(id) : [];
      db.query("DELETE FROM albums WHERE id = ?").run(id);
      history.record({
        kind: "album_removed",
        message: `Removed ${title} by ${artist}${deleteFiles ? " and deleted its files" : ""}${left.length ? `, leaving ${left.length} that were changed since` : ""}`,
        reason: "removed by hand",
        data: { album_id: id, ...(left.length && { left }) },
      });
      await covers.remove(id);
      return left;
    },

    /** Asks every indexer for an Album. Releases that are not it are left out. */
    async releases(
      id: number,
      signal: AbortSignal,
    ): Promise<{
      items: AlbumRelease[];
      failures: Failure[];
      asked: number;
      at: number;
    }> {
      const asked = new Set<number>();
      const { items, failures } = await find(id, {
        manual: true,
        asked,
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(searchDeadlineMs),
        ]),
      });
      grabs.hold(id, items);
      return {
        items: items.sort(better),
        failures,
        asked: asked.size,
        at: Date.now(),
      };
    },

    /** Downloads a Release that `releases` listed, and says which Grab that is. */
    async grab(
      id: number,
      releaseId: string,
      replaces?: number,
    ): Promise<number> {
      mustBeOn();
      album(id);
      const grabId = await grabs.grab(id, releaseId, replaces);
      auto.taken(id);
      return grabId;
    },

    /** Whether Kestrel searches for it by itself. */
    monitor(id: number, on: boolean): void {
      mustBeOn();
      album(id);
      auto.monitor(id, on);
    },

    /** Searches for it again after Kestrel stopped. */
    keepSearching(id: number): void {
      mustBeOn();
      album(id);
      auto.keep(id);
    },

    auto,

    async cover(id: number): Promise<string> {
      mustBeOn();
      const file = await covers.ensure(id, album(id).mbid);
      if (!file) throw notFound("this Album has no cover");
      return file;
    },
  };
}

export type Music = ReturnType<typeof createMusic>;
