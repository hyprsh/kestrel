/**
 * Music: albums the household wants. An Album stands beside Titles, not among them: it has no Versions or Profile, and
 * what it is comes from MusicBrainz. Without a music Root folder Music is off, and nothing outside is asked.
 */
import { conflict, notFound, Problem } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import type { Covers } from "./covers.ts";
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

export interface MusicDeps {
  store: Store;
  history: History;
  /** The music Root folders; none turns Music off. */
  roots: () => string[];
  musicbrainz: MusicBrainz;
  covers: Covers;
}

export function createMusic({
  store: { db },
  history,
  roots,
  musicbrainz,
  covers,
}: MusicDeps) {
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
      tracks: db
        .query<Track, [number]>(
          "SELECT disc, number, title, artist, length_ms AS lengthMs FROM album_tracks WHERE album_id = ? ORDER BY disc, number",
        )
        .all(id),
    }),

    /** Albums by name, each with its id in the Library if it is there. */
    async search(
      query: string,
    ): Promise<(FoundAlbum & { albumId: number | null })[]> {
      mustBeOn();
      const q = query.trim();
      if (!q || q.length > maxQuery)
        throw new Problem(
          422,
          "validation",
          `Enter an artist or album of at most ${maxQuery} characters`,
        );
      return (await musicbrainz.search(q)).map((found) => ({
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

    async remove(id: number): Promise<void> {
      const { title, artist } = album(id);
      db.query("DELETE FROM albums WHERE id = ?").run(id);
      history.record({
        kind: "album_removed",
        message: `Removed ${title} by ${artist}`,
        reason: "removed by hand",
        data: { album_id: id },
      });
      await covers.remove(id);
    },

    async cover(id: number): Promise<string> {
      mustBeOn();
      const file = await covers.ensure(id, album(id).mbid);
      if (!file) throw notFound("this Album has no cover");
      return file;
    },
  };
}

export type Music = ReturnType<typeof createMusic>;
