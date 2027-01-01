import * as settings from "../api/contract/settings.ts";
import * as contract from "../api/contract/youtube.ts";
import { Problem } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import type { History } from "../history/history.ts";
import { recordChange } from "../settings/changes.ts";
import type { YoutubeAccount } from "./account.ts";
import type { ChannelRow, DownloadRow, Youtube } from "./youtube.ts";

const at = (ms: number) => new Date(ms).toISOString();

const downloadView = (
  d: Omit<DownloadRow, "follow_id" | "videos"> & { next_try_at: number | null },
) => ({
  ...d,
  created_at: at(d.created_at),
  next_try_at: d.next_try_at === null ? null : at(d.next_try_at),
  finished_at: d.finished_at === null ? null : at(d.finished_at),
});

const followView = (f: ReturnType<Youtube["follows"]>[number]) => ({
  ...f,
  checked_at: at(f.checked_at),
  next_check_at: at(f.next_check_at),
});

const channelView = (
  c: Omit<ChannelRow, "rating"> & {
    rating: string;
    chosen_rating: string | null;
    rating_by_hand: boolean;
    videos: number;
    size: number;
    cover: number | null;
    has_poster: boolean;
  },
) => ({
  id: c.id,
  youtube_id: c.youtube_id,
  title: c.title,
  root_folder: c.root_folder,
  folder: c.folder,
  description: c.description,
  has_poster: c.has_poster,
  rating: c.rating,
  chosen_rating: c.chosen_rating,
  rating_by_hand: c.rating_by_hand,
  videos: c.videos,
  size: c.size,
  cover_video_id: c.cover,
  added_at: at(c.added_at),
});

/** YouTube's own trouble is answered as a bad gateway, with what yt-dlp said. */
async function upstream<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(
      502,
      "youtube",
      error instanceof Error ? error.message : String(error),
    );
  }
}

export function youtubeHandlers(
  youtube: Youtube,
  account: YoutubeAccount,
  history: History,
): Handler[] {
  const signIn = () => {
    const { state, accepted_at } = account.status();
    return {
      state,
      accepted_at: accepted_at === null ? null : at(accepted_at),
    };
  };
  return [
    handle(settings.youtube.get, signIn),
    handle(settings.youtube.patch, ({ body }) => {
      account.set(body.cookies);
      // The cookies are a login: the Log says only that they changed.
      recordChange(history, ["youtube.cookies"]);
      if (account.ready()) youtube.tryNow();
      return signIn();
    }),
    handle(
      contract.addYoutubeDownload,
      ({ body }) =>
        downloadView(youtube.add(body.url, body.root_folder, body.show)),
      ["youtube"],
    ),
    handle(contract.listYoutubeDownloads, () => ({
      downloads: youtube.downloads().map(downloadView),
    })),
    handle(
      contract.removeYoutubeDownload,
      ({ params }) => youtube.removeDownload(params.id),
      ["youtube"],
    ),
    handle(contract.listYoutubeFollows, () => ({
      follows: youtube.follows().map(followView),
    })),
    handle(
      contract.followYoutube,
      async ({ body }) =>
        followView(
          await upstream(youtube.follow(body, AbortSignal.timeout(60_000))),
        ),
      ["youtube"],
    ),
    handle(
      contract.unfollowYoutube,
      ({ params }) => youtube.unfollow(params.id),
      ["youtube"],
    ),
    handle(contract.listYoutubeChannels, () => ({
      channels: youtube.channels().map(channelView),
    })),
    handle(contract.getYoutubeChannel, ({ params }) => {
      const { channel, seasons } = youtube.channel(params.id);
      return {
        channel: channelView(channel),
        seasons: seasons.map((s) => ({
          number: s.number,
          title: s.title,
          playlist_id: s.playlist_id,
          videos: s.videos.map((v) => ({
            id: v.id,
            number: v.number,
            title: v.title,
            size: v.size,
            added_at: at(v.added_at),
          })),
        })),
      };
    }),
    handle(
      contract.removeYoutubeChannel,
      ({ params }) => youtube.removeChannel(params.id),
      ["youtube"],
    ),
    handle(
      contract.renameYoutubeChannel,
      ({ params, body }) => channelView(youtube.rename(params.id, body.title)),
      ["youtube"],
    ),
    handle(
      contract.setYoutubeRating,
      ({ params, body }) =>
        channelView(youtube.setRating(params.id, body.rating)),
      ["youtube"],
    ),
    handle(
      contract.removeYoutubeVideo,
      ({ params }) => youtube.removeVideo(params.id),
      ["youtube"],
    ),
    handle(
      contract.getYoutubeThumbnail,
      ({ params }) =>
        new Response(Bun.file(youtube.thumbnail(params.id)), {
          headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "private, max-age=86400",
          },
        }),
    ),
    handle(contract.getYoutubePoster, ({ params }) => {
      const file = Bun.file(youtube.poster(params.id));
      return new Response(file, {
        headers: {
          "Content-Type": file.type,
          // The picture behind the address changes: ask each time.
          "Cache-Control": "private, no-cache",
        },
      });
    }),
    handle(contract.listYoutubeFolders, () => ({
      folders: youtube
        .folders()
        .map(({ path, name, videos }) => ({ path, name, videos })),
    })),
    handle(contract.searchYoutubeChannels, async ({ query }) => ({
      channels: await upstream(youtube.search(query.q)),
    })),
    handle(contract.lookUpYoutubeLink, async ({ query }) =>
      upstream(youtube.lookup(query.url, AbortSignal.timeout(60_000))),
    ),
    handle(
      contract.matchYoutubeFolder,
      async ({ body, noTimeout }) => {
        noTimeout();
        const done = await upstream(
          youtube.match(
            body.path,
            body.url,
            AbortSignal.timeout(600_000),
            body.show,
          ),
        );
        return { ...done, channel: channelView(done.channel) };
      },
      ["youtube"],
    ),
  ];
}
