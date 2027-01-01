import { route } from "./route.ts";
import * as s from "./schema.ts";

export const youtubeDownload = s.object({
  id: s.int(),
  url: s.string(),
  root_folder: s.string(),
  status: s.oneOf("queued", "running", "done", "failed"),
  /** The channel or playlist, once it has been looked up; "" before. */
  title: s.string(),
  total: s.int(),
  done: s.int(),
  /** Why it, or some of its videos, failed; "" otherwise. */
  error: s.string(),
  created_at: s.instant(),
  /** When a queued one is tried again because YouTube refuses for now; null otherwise. */
  next_try_at: s.nullable(s.instant()),
  /** The channel or show its videos go into; null while it is not there, and for a download from before this was kept. */
  channel_id: s.nullable(s.int()),
  /** When it was done or failed; null before, and for a download from before this was kept. */
  finished_at: s.nullable(s.instant()),
});

export const youtubeChannel = s.object({
  id: s.int(),
  youtube_id: s.string(),
  title: s.string(),
  root_folder: s.string(),
  folder: s.string(),
  /** What YouTube says about the channel; "" until it has been asked. */
  description: s.string(),
  has_poster: s.boolean(),
  /** The age rating its NFO has, "" for none. */
  rating: s.string(),
  /** The one chosen, "" for none; null when Kestrel takes it from YouTube's "made for kids". */
  chosen_rating: s.nullable(s.string()),
  /** Whether the NFO's rating was written there by hand, which Kestrel leaves alone. */
  rating_by_hand: s.boolean(),
  videos: s.int(),
  size: s.int(),
  /** The video whose thumbnail stands for the channel, or null when it has no video. */
  cover_video_id: s.nullable(s.int()),
  added_at: s.instant(),
});

export const youtubeSeason = s.object({
  number: s.int(),
  title: s.string(),
  /** The playlist it came from; "" for the videos of none. */
  playlist_id: s.string(),
  videos: s.array(
    s.object({
      id: s.int(),
      number: s.int(),
      title: s.string(),
      size: s.int(),
      added_at: s.instant(),
    }),
  ),
});

export const addYoutubeDownload = route({
  method: "POST",
  path: "/youtube/downloads",
  operationId: "addYoutubeDownload",
  summary:
    "Queue a YouTube video, playlist or channel. A channel brings its newest 50 videos",
  body: s.object({
    url: s.string(),
    /** One of the series Root folders; left out, the first. */
    root_folder: s.optional(s.nullable(s.string())),
    /**
     * The name of the show the videos go into, one there is or a new one. Left out, the show the playlist was last
     * put into, else the channel's.
     */
    show: s.optional(s.string()),
  }),
  response: youtubeDownload,
  status: 201,
});

export const listYoutubeDownloads = route({
  method: "GET",
  path: "/youtube/downloads",
  operationId: "listYoutubeDownloads",
  summary: "The YouTube download queue, newest first",
  response: s.object({ downloads: s.array(youtubeDownload) }),
});

export const removeYoutubeDownload = route({
  method: "DELETE",
  path: "/youtube/downloads/:id",
  operationId: "removeYoutubeDownload",
  summary:
    "Stop a queued or running download, or clear a finished one. Videos already filed stay",
  params: s.object({ id: s.int() }),
});

export const youtubeFollow = s.object({
  id: s.int(),
  kind: s.oneOf("channel", "playlist"),
  /** The channel's or the playlist's. */
  youtube_id: s.string(),
  title: s.string(),
  /** The show its videos go into. */
  channel_id: s.int(),
  /** When YouTube last showed the list. */
  checked_at: s.instant(),
  next_check_at: s.instant(),
  /** Why nothing new comes just now; "" otherwise. */
  error: s.string(),
  /** New videos still to be downloaded, those given up, and those left out of a kids' show. */
  waiting: s.int(),
  failed: s.int(),
  skipped: s.int(),
});

export const listYoutubeFollows = route({
  method: "GET",
  path: "/youtube/follows",
  operationId: "listYoutubeFollows",
  summary: "The channels and playlists followed",
  response: s.object({ follows: s.array(youtubeFollow) }),
});

export const followYoutube = route({
  method: "POST",
  path: "/youtube/follows",
  operationId: "followYoutube",
  summary:
    "Follow a YouTube channel or playlist, so that its new videos are downloaded by themselves",
  body: s.object({
    url: s.string(),
    /** One of the series Root folders, for a show that is new; left out, the first. */
    root_folder: s.optional(s.nullable(s.string())),
    /** The show the videos go into, as for a download. */
    show: s.optional(s.string()),
    /** Also download what is there now: a channel's newest 50 videos, or the whole playlist. */
    existing: s.optional(s.boolean()),
  }),
  response: youtubeFollow,
  status: 201,
});

export const unfollowYoutube = route({
  method: "DELETE",
  path: "/youtube/follows/:id",
  operationId: "unfollowYoutube",
  summary:
    "Stop following, and what it is downloading. The videos it brought stay",
  params: s.object({ id: s.int() }),
});

export const listYoutubeChannels = route({
  method: "GET",
  path: "/youtube/channels",
  operationId: "listYoutubeChannels",
  summary: "The YouTube channels in the Library",
  response: s.object({ channels: s.array(youtubeChannel) }),
});

export const getYoutubeChannel = route({
  method: "GET",
  path: "/youtube/channels/:id",
  operationId: "getYoutubeChannel",
  summary: "A channel with its videos by season",
  params: s.object({ id: s.int() }),
  response: s.object({
    channel: youtubeChannel,
    seasons: s.array(youtubeSeason),
  }),
});

export const removeYoutubeChannel = route({
  method: "DELETE",
  path: "/youtube/channels/:id",
  operationId: "removeYoutubeChannel",
  summary: "Delete a channel's folder, with everything in it",
  params: s.object({ id: s.int() }),
});

export const renameYoutubeChannel = route({
  method: "PUT",
  path: "/youtube/channels/:id/title",
  operationId: "renameYoutubeChannel",
  summary:
    "Rename a show: its folder, files and NFOs follow. It keeps its channel and rating",
  params: s.object({ id: s.int() }),
  body: s.object({ title: s.string() }),
  response: youtubeChannel,
});

export const setYoutubeRating = route({
  method: "PUT",
  path: "/youtube/channels/:id/rating",
  operationId: "setYoutubeRating",
  summary: "Choose a show's age rating, or leave it to Kestrel again",
  params: s.object({ id: s.int() }),
  body: s.object({
    /** "" for no rating; null takes it from YouTube's "made for kids". */
    rating: s.nullable(
      s.oneOf("", "TV-Y", "TV-Y7", "TV-G", "TV-PG", "TV-14", "TV-MA"),
    ),
  }),
  response: youtubeChannel,
});

export const removeYoutubeVideo = route({
  method: "DELETE",
  path: "/youtube/videos/:id",
  operationId: "removeYoutubeVideo",
  summary: "Delete a video's file, NFO and thumbnail",
  params: s.object({ id: s.int() }),
});

export const getYoutubeThumbnail = route({
  method: "GET",
  path: "/youtube/videos/:id/thumbnail",
  operationId: "getYoutubeThumbnail",
  summary: "A video's thumbnail",
  params: s.object({ id: s.int() }),
  contentType: "image/jpeg",
});

export const getYoutubePoster = route({
  method: "GET",
  path: "/youtube/channels/:id/poster",
  operationId: "getYoutubePoster",
  summary: "A channel's picture",
  params: s.object({ id: s.int() }),
  contentType: "image/jpeg",
});

export const listYoutubeFolders = route({
  method: "GET",
  path: "/youtube/folders",
  operationId: "listYoutubeFolders",
  summary:
    "Folders in the series Root folders that are neither a Series' nor a channel's",
  response: s.object({
    folders: s.array(
      s.object({ path: s.string(), name: s.string(), videos: s.int() }),
    ),
  }),
});

export const searchYoutubeChannels = route({
  method: "GET",
  path: "/youtube/search",
  operationId: "searchYoutubeChannels",
  summary: "Channels a folder name could mean",
  query: s.object({ q: s.string() }),
  response: s.object({
    channels: s.array(s.object({ name: s.string(), url: s.string() })),
  }),
});

export const lookUpYoutubeLink = route({
  method: "GET",
  path: "/youtube/lookup",
  operationId: "lookUpYoutubeLink",
  summary: "The show a link's videos go into unless another is chosen",
  query: s.object({ url: s.string() }),
  response: s.object({ show: s.string() }),
});

export const matchYoutubeFolder = route({
  method: "POST",
  path: "/youtube/match",
  operationId: "matchYoutubeFolder",
  summary:
    "Make a folder a channel's: its videos are renamed and moved into the channel layout. Nothing is deleted",
  body: s.object({
    path: s.string(),
    url: s.string(),
    /** The name of the show the folder becomes part of; left out, the channel's. */
    show: s.optional(s.string()),
  }),
  response: s.object({
    channel: youtubeChannel,
    /** Videos tied to one on YouTube, and videos kept under their own name. */
    matched: s.int(),
    unmatched: s.int(),
  }),
});
