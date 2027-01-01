import * as contract from "../api/contract/music.ts";
import { notFound, Problem } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import { MetadataError } from "../metadata/error.ts";
import type { AlbumRow, Music } from "./music.ts";

const albumView = (a: AlbumRow) => ({
  id: a.id,
  mbid: a.mbid,
  artist: a.artist,
  title: a.title,
  type: a.type,
  year: a.year,
  tracks: a.tracks,
  added_at: new Date(a.added_at).toISOString(),
});

async function upstream<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof MetadataError)) throw error;
    if (error.code === "not_found") throw notFound(error.message);
    throw new Problem(502, "upstream_unavailable", error.message);
  }
}

export function musicHandlers(music: Music): Handler[] {
  return [
    handle(contract.searchAlbums, async ({ query, noTimeout }) => {
      noTimeout();
      return {
        albums: (await upstream(music.search(query.q))).map((a) => ({
          mbid: a.mbid,
          artist: a.artist,
          title: a.title,
          type: a.type,
          year: a.year,
          album_id: a.albumId,
        })),
      };
    }),
    handle(contract.listAlbums, () => ({
      albums: music.albums().map(albumView),
    })),
    handle(
      contract.addAlbum,
      async ({ body, noTimeout }) => {
        noTimeout();
        return albumView(await upstream(music.add(body.mbid)));
      },
      ["music"],
    ),
    handle(contract.getAlbum, ({ params }) => {
      const { album, tracks } = music.album(params.id);
      return {
        album: albumView(album),
        tracks: tracks.map(({ lengthMs, ...t }) => ({
          ...t,
          length_ms: lengthMs,
        })),
      };
    }),
    handle(contract.removeAlbum, ({ params }) => music.remove(params.id), [
      "music",
    ]),
    handle(contract.getAlbumCover, async ({ params }) => {
      const file = Bun.file(await upstream(music.cover(params.id)));
      return new Response(file, {
        headers: {
          "Content-Type": file.type,
          "Cache-Control": "private, max-age=86400",
        },
      });
    }),
  ];
}
