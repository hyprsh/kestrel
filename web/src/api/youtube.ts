// YouTube channels, their download queue and the matcher for folders already on disk.
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import type { Body, Reply } from "@contract/route.ts";
import {
  addYoutubeDownload,
  followYoutube,
  getYoutubeChannel,
  listYoutubeChannels,
  listYoutubeDownloads,
  listYoutubeFolders,
  listYoutubeFollows,
  lookUpYoutubeLink,
  matchYoutubeFolder,
  removeYoutubeChannel,
  removeYoutubeDownload,
  renameYoutubeChannel,
  removeYoutubeVideo,
  searchYoutubeChannels,
  setYoutubeRating,
  unfollowYoutube,
} from "@contract/youtube.ts";
import { apiUrl, call } from "./v2";

export type Download = Reply<typeof listYoutubeDownloads>["downloads"][number];
export type Channel = Reply<typeof listYoutubeChannels>["channels"][number];
export type Follow = Reply<typeof listYoutubeFollows>["follows"][number];
export type ChannelDetail = Reply<typeof getYoutubeChannel>;
export type Folder = Reply<typeof listYoutubeFolders>["folders"][number];

export const thumbnailUrl = (videoId: number) =>
  `${apiUrl}/youtube/videos/${videoId}/thumbnail`;

/** The channel's own picture, else its newest video's thumbnail; null without either. */
export const channelPosterUrl = (c: Channel) =>
  c.has_poster
    ? `${apiUrl}/youtube/channels/${c.id}/poster`
    : c.cover_video_id === null
      ? null
      : thumbnailUrl(c.cover_video_id);

export const useChannels = () =>
  useQuery({
    queryKey: ["youtube", "channels"],
    queryFn: async () => (await call(listYoutubeChannels)).channels,
  });

export const useChannel = (id: number) =>
  useQuery({
    queryKey: ["youtube", "channel", id],
    queryFn: () => call(getYoutubeChannel, { params: { id } }),
  });

/** The stream says when a download moves. */
export const useDownloads = () =>
  useQuery({
    queryKey: ["youtube", "downloads"],
    queryFn: async () => (await call(listYoutubeDownloads)).downloads,
  });

export const useFollows = () =>
  useQuery({
    queryKey: ["youtube", "follows"],
    queryFn: async () => (await call(listYoutubeFollows)).follows,
  });

export type Rating = NonNullable<Body<typeof setYoutubeRating>["rating"]>;

/** A show that is not a YouTube channel: it was named when asking for videos or matching a folder. */
export const isCustomShow = (c: Channel) => c.youtube_id.startsWith("show:");

/** The show a link's videos would go into; asked only once `url` is set, as it goes out to YouTube. */
export const useLinkShow = (url: string) =>
  useQuery({
    queryKey: ["youtube-lookup", url],
    enabled: url !== "",
    retry: false,
    queryFn: async () =>
      (await call(lookUpYoutubeLink, { query: { url } })).show,
  });

export const useFolders = () =>
  useQuery({
    // Not under "youtube": walking the folders again on every step of a download is not worth it.
    queryKey: ["youtube-folders"],
    queryFn: async () => (await call(listYoutubeFolders)).folders,
  });

/** Asked only once `q` is set: each search goes out to YouTube. */
export const useChannelSearch = (q: string) =>
  useQuery({
    queryKey: ["youtube-search", q],
    enabled: q !== "",
    retry: false,
    staleTime: 600_000,
    queryFn: async () =>
      (await call(searchYoutubeChannels, { query: { q } })).channels,
  });

function useChange<V, R>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  const keys: QueryKey[] = [["youtube"], ["youtube-folders"]];
  return useMutation({
    mutationFn: run,
    onSettled: () =>
      Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

export const useAddDownload = () =>
  useChange((body: { url: string; root_folder?: string; show?: string }) =>
    call(addYoutubeDownload, { body }),
  );
export const useRemoveDownload = () =>
  useChange((id: number) => call(removeYoutubeDownload, { params: { id } }));
export function useFollow() {
  const qc = useQueryClient();
  return useChange(async (body: Body<typeof followYoutube>) => {
    const follow = await call(followYoutube, { body });
    // The server may send the link's videos into another show from now on.
    qc.removeQueries({ queryKey: ["youtube-lookup"] });
    return follow;
  });
}
export const useUnfollow = () =>
  useChange((id: number) => call(unfollowYoutube, { params: { id } }));
export const useRemoveChannel = () =>
  useChange((id: number) => call(removeYoutubeChannel, { params: { id } }));
export const useRemoveVideo = () =>
  useChange((id: number) => call(removeYoutubeVideo, { params: { id } }));
export const useMatchFolder = () =>
  useChange((body: { path: string; url: string; show?: string }) =>
    call(matchYoutubeFolder, { body }),
  );
export const useSetRating = () =>
  useChange(({ id, rating }: { id: number; rating: Rating | "" | null }) =>
    call(setYoutubeRating, { params: { id }, body: { rating } }),
  );
export const useRenameChannel = () =>
  useChange(({ id, title }: { id: number; title: string }) =>
    call(renameYoutubeChannel, { params: { id }, body: { title } }),
  );
