import * as contract from "../api/contract/music.ts";
import { notFound, Problem } from "../api/problem.ts";
import { answered } from "../acquire/routes.ts";
import { handle, type Handler } from "../api/router.ts";
import { MetadataError } from "../metadata/error.ts";
import type { AlbumRow, Music } from "./music.ts";

const at = (ms: number) => new Date(ms).toISOString();

const albumView = (a: AlbumRow) => ({
  id: a.id,
  mbid: a.mbid,
  artist: a.artist,
  title: a.title,
  type: a.type,
  year: a.year,
  tracks: a.tracks,
  added_at: at(a.added_at),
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
    handle(contract.searchAlbums, async ({ query, request, noTimeout }) => {
      noTimeout();
      const { link, albums } = await upstream(
        music.search(query.q, request.signal),
      );
      return {
        link,
        albums: albums.map((a) => ({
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
      const { album, tracks, files, failed, monitored, search } = music.album(
        params.id,
      );
      return {
        album: albumView(album),
        tracks: tracks.map(({ lengthMs, ...t }) => ({
          ...t,
          length_ms: lengthMs,
        })),
        files,
        monitored,
        search: search && {
          last_at: search.lastAt === null ? null : at(search.lastAt),
          next_at: search.nextAt === null ? null : at(search.nextAt),
          stopped: search.stopped,
        },
        failed: failed && { ...failed, at: at(failed.at) },
      };
    }),
    handle(
      contract.listAlbumReleases,
      async ({ params, request, noTimeout }) => {
        noTimeout();
        const found = await music.releases(params.id, request.signal);
        return {
          items: found.items.map(
            ({ id, release: r, quality, extra, blocked }) => ({
              id,
              name: r.title,
              indexer: r.indexerName,
              indexer_id: r.indexerId,
              size: r.size,
              published_at: r.publishDate ? at(r.publishDate) : null,
              quality,
              extra,
              blocked,
              grabs: r.grabs,
              info_url: r.infoUrl,
            }),
          ),
          failures: found.failures.map((f) => ({
            indexer_id: f.indexerId,
            indexer: f.indexerName,
            code: f.code,
            message: f.message,
          })),
          searched_at: at(found.at),
          indexers_asked: found.asked,
        };
      },
    ),
    handle(
      contract.grabAlbumRelease,
      async ({ params, body, noTimeout }) => {
        noTimeout();
        return {
          grab_id: await answered(
            music.grab(params.id, params.release_id, body?.replaces),
          ),
        };
      },
      ["music", "queue", "attention"],
    ),
    handle(
      contract.findAlbumOnYoutube,
      async ({ params, request, noTimeout }) => {
        noTimeout();
        const items = await music.online(params.id, request.signal);
        return {
          items: items.map((i) => ({
            id: i.id,
            title: i.title,
            artist: i.artist,
            fits: i.fits,
            tracks: i.tracks.map((t) => ({
              title: t.title,
              length_ms: t.lengthMs,
              problem: t.problem,
              expected_ms: t.expectedMs,
            })),
            missing: i.missing.map((t) => ({
              title: t.title,
              length_ms: t.lengthMs,
            })),
          })),
        };
      },
    ),
    handle(
      contract.getAlbumFromYoutube,
      async ({ params }) => ({
        grab_id: await answered(music.getOnline(params.id, params.list_id)),
      }),
      ["music", "queue", "attention"],
    ),
    handle(
      contract.updateAlbum,
      ({ params, body }) => music.monitor(params.id, body.monitored),
      ["music", "attention"],
    ),
    handle(
      contract.keepSearchingAlbum,
      ({ params }) => music.keepSearching(params.id),
      ["music", "attention"],
    ),
    handle(
      contract.removeAlbum,
      async ({ params, query }) => ({
        left: await answered(music.remove(params.id, !!query.delete_files)),
      }),
      ["music"],
    ),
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
