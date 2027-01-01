import type { Channel, Download, Follow } from "../api/youtube";

/** A YouTube download as the server lists it: waiting for its first try. */
export const youtubeDownload = (over: Partial<Download> = {}): Download => ({
  id: 1,
  url: "https://youtu.be/aaaaaaaaaa1",
  root_folder: "/data/tv",
  status: "queued",
  title: "",
  total: 0,
  done: 0,
  error: "",
  created_at: "2026-03-04T00:00:00Z",
  next_try_at: null,
  channel_id: null,
  finished_at: null,
  ...over,
});

export const youtubeChannel = (over: Partial<Channel> = {}): Channel => ({
  id: 1,
  youtube_id: "UCx",
  title: "Test Kids",
  root_folder: "/data/tv",
  folder: "Test Kids",
  description: "Songs and stories",
  has_poster: true,
  rating: "TV-Y",
  chosen_rating: null,
  rating_by_hand: false,
  videos: 1,
  size: 5_000_000,
  cover_video_id: 3,
  added_at: "2026-03-04T00:00:00Z",
  ...over,
});

export const youtubeFollow = (over: Partial<Follow> = {}): Follow => ({
  id: 1,
  kind: "channel",
  youtube_id: "UCx",
  title: "Test Kids",
  channel_id: 1,
  checked_at: "2026-03-04T00:00:00Z",
  next_check_at: "2026-03-04T12:00:00Z",
  error: "",
  waiting: 0,
  failed: 0,
  skipped: 0,
  ...over,
});
