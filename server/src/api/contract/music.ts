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
    "Albums on MusicBrainz by artist and name, or by a link to one. Slow when MusicBrainz is busy. 409 while Music is off",
  query: s.object({ q: s.string() }),
  response: s.object({
    /**
     * For a link: whether MusicBrainz knows it ("known"), albums are only named like it ("named") or none was found
     * ("none"). Null for words.
     */
    link: s.nullable(s.oneOf("known", "named", "none")),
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
    /** What Kestrel filed for it; null while it has not, or when somebody deleted the folder. */
    files: s.nullable(
      s.object({
        folder: s.string(),
        size: s.int(),
        /** As ffprobe names it: "flac", "mp3". */
        codec: s.string(),
        /** In bits per second, the average of its tracks; 0 when unknown. */
        bitrate: s.int(),
        /** 0 for a lossy codec. */
        bit_depth: s.int(),
      }),
    ),
    /** Whether Kestrel searches for it by itself. */
    monitored: s.boolean(),
    /** That search; null when the Album is there. It counts only while `monitored`. */
    search: s.nullable(
      s.object({
        /** Null before the first one. */
        last_at: s.nullable(s.instant()),
        /** Null when it is due now. */
        next_at: s.nullable(s.instant()),
        /** Three Releases in a row that Kestrel picked were no good: it waits for a person. */
        stopped: s.boolean(),
      }),
    ),
    /** Its last Grab, if that failed by itself. */
    failed: s.nullable(
      s.object({
        release_name: s.string(),
        /** A failure's name, or what the Import rejected. */
        failure: s.string(),
        /** The download client's own words. */
        message: s.nullable(s.string()),
        at: s.instant(),
      }),
    ),
  }),
});

export const listAlbumReleases = route({
  method: "GET",
  path: "/music/albums/:id/releases",
  operationId: "listAlbumReleases",
  summary:
    "Search every indexer for an Album, best Release first. 409 while Music is off",
  params: s.object({ id: s.int() }),
  response: s.object({
    items: s.array(
      s.object({
        /** Names the Release in a Grab, for 6 hours. */
        id: s.string(),
        name: s.string(),
        indexer: s.string(),
        indexer_id: s.int(),
        size: s.int(),
        published_at: s.nullable(s.instant()),
        /**
         * Lossless in 16 bits, lossless in 24 bits, MP3 at 320 kbit/s or V0, not stated in the name, or MP3 below that.
         */
        quality: s.oneOf("flac", "flac24", "mp3", "unknown", "low"),
        /** Words in the name that hint at another album, such as "live"; "" for none. */
        extra: s.string(),
        /** Whether it is on the Blocklist. */
        blocked: s.boolean(),
        grabs: s.int(),
        info_url: s.string(),
      }),
    ),
    /** The indexers that failed, are paused or did not finish in time. */
    failures: s.array(
      s.object({
        indexer_id: s.int(),
        indexer: s.string(),
        code: s.string(),
        message: s.string(),
      }),
    ),
    searched_at: s.instant(),
    /** How many indexers a search request went to; one that is paused is not asked. */
    indexers_asked: s.int(),
  }),
});

export const grabAlbumRelease = route({
  method: "POST",
  path: "/music/albums/:id/releases/:release_id/grab",
  operationId: "grabAlbumRelease",
  summary:
    "Grab a Release a search listed for an Album. 409 while Music is off or the Album is being downloaded. `replaces` names the Grab whose Import waits, which is discarded for it",
  params: s.object({ id: s.int(), release_id: s.string() }),
  body: s.optional(s.object({ replaces: s.optional(s.int()) })),
  response: s.object({ grab_id: s.int() }),
  status: 201,
});

export const findAlbumOnYoutube = route({
  method: "GET",
  path: "/music/albums/:id/youtube",
  operationId: "findAlbumOnYoutube",
  summary:
    "Look for an Album on YouTube Music. One that fits comes alone, others show what is wrong. Takes up to a minute. 409 while Music is off",
  params: s.object({ id: s.int() }),
  response: s.object({
    items: s.array(
      s.object({
        /** Names it when it is fetched, for 6 hours. */
        id: s.string(),
        title: s.string(),
        artist: s.string(),
        /** Whether it is the Album as a whole. Only then can it be fetched. */
        fits: s.boolean(),
        tracks: s.array(
          s.object({
            title: s.string(),
            length_ms: s.int(),
            /** Its length is another than the Album's track of that title has, or the Album has no such track. */
            problem: s.nullable(s.oneOf("length", "other")),
            /** How long the Album's track is, for another length. */
            expected_ms: s.nullable(s.int()),
          }),
        ),
        /** The Album's tracks that it does not have. */
        missing: s.array(
          s.object({
            title: s.string(),
            length_ms: s.nullable(s.int()),
          }),
        ),
      }),
    ),
  }),
});

export const getAlbumFromYoutube = route({
  method: "POST",
  path: "/music/albums/:id/youtube/:list_id",
  operationId: "getAlbumFromYoutube",
  summary:
    "Download an Album from YouTube that was found to fit. 409 while Music is off or the Album is there or being downloaded",
  params: s.object({ id: s.int(), list_id: s.string() }),
  response: s.object({ grab_id: s.int() }),
  status: 201,
});

export const updateAlbum = route({
  method: "PATCH",
  path: "/music/albums/:id",
  operationId: "updateAlbum",
  summary: "Turn the search Kestrel makes by itself for an Album on or off",
  params: s.object({ id: s.int() }),
  body: s.object({ monitored: s.boolean() }),
});

export const keepSearchingAlbum = route({
  method: "POST",
  path: "/music/albums/:id/search",
  operationId: "keepSearchingAlbum",
  summary:
    "Search for an Album by itself again, now, after three Releases in a row were no good",
  params: s.object({ id: s.int() }),
});

export const removeAlbum = route({
  method: "DELETE",
  path: "/music/albums/:id",
  operationId: "removeAlbum",
  summary:
    "Remove an Album and cancel its download. With `delete_files` the files Kestrel filed go too, except those changed since",
  params: s.object({ id: s.int() }),
  query: s.object({ delete_files: s.optional(s.boolean()) }),
  response: s.object({
    /** The files that were changed since, and so were kept. */
    left: s.array(s.string()),
  }),
});

export const getAlbumCover = route({
  method: "GET",
  path: "/music/albums/:id/cover",
  operationId: "getAlbumCover",
  summary: "An Album's cover",
  params: s.object({ id: s.int() }),
  contentType: "image/jpeg",
});
