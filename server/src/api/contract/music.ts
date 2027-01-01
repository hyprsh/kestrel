import { route } from "./route.ts";
import * as s from "./schema.ts";

const named = {
  /** MusicBrainz's id of the album, for all its editions. */
  mbid: s.string(),
  artist: s.string(),
  title: s.string(),
  /** MusicBrainz's words, such as "Album", "EP" or "Album, Live"; "" when it does not say. */
  type: s.string(),
  year: s.nullable(s.int()),
};

export const album = s.object({
  id: s.int(),
  ...named,
  /** How many tracks it has. */
  tracks: s.int(),
  added_at: s.instant(),
});

export const searchAlbums = route({
  method: "GET",
  path: "/music/search",
  operationId: "searchAlbums",
  summary:
    "Albums on MusicBrainz by artist and name. Slow when MusicBrainz is busy. 409 while Music is off",
  query: s.object({ q: s.string() }),
  response: s.object({
    albums: s.array(
      s.object({
        ...named,
        /** Its id in the Library, or null when it is not there. */
        album_id: s.nullable(s.int()),
      }),
    ),
  }),
});

export const listAlbums = route({
  method: "GET",
  path: "/music/albums",
  operationId: "listAlbums",
  summary: "The Albums in the Library, newest first",
  response: s.object({ albums: s.array(album) }),
});

export const addAlbum = route({
  method: "POST",
  path: "/music/albums",
  operationId: "addAlbum",
  summary: "Add an Album to the Library. 409 while Music is off",
  body: s.object({ mbid: s.string() }),
  response: album,
  status: 201,
});

export const getAlbum = route({
  method: "GET",
  path: "/music/albums/:id",
  operationId: "getAlbum",
  summary: "An Album with its tracks",
  params: s.object({ id: s.int() }),
  response: s.object({
    album,
    tracks: s.array(
      s.object({
        disc: s.int(),
        number: s.int(),
        title: s.string(),
        artist: s.string(),
        length_ms: s.nullable(s.int()),
      }),
    ),
  }),
});

export const removeAlbum = route({
  method: "DELETE",
  path: "/music/albums/:id",
  operationId: "removeAlbum",
  summary: "Take an Album out of the Library",
  params: s.object({ id: s.int() }),
});

export const getAlbumCover = route({
  method: "GET",
  path: "/music/albums/:id/cover",
  operationId: "getAlbumCover",
  summary: "An Album's cover",
  params: s.object({ id: s.int() }),
  contentType: "image/jpeg",
});
