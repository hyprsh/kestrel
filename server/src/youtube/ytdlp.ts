// yt-dlp: what a link holds, and the download of one video. It reads YouTube with QuickJS, because the Bun that runs
// Kestrel is newer than the Bun yt-dlp supports.
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { channelUrl, playlistUrl, videoUrl } from "./links.ts";

export interface Ref {
  id: string;
  title: string;
  /** Only for the channel's paying members, as far as the listing says. */
  membersOnly?: boolean;
}

export interface Listing {
  channelId: string;
  channelName: string;
  /** The list's own title; "" for a single video or a channel. */
  title: string;
  videos: Ref[];
}

export interface Downloaded {
  channelId: string;
  channelName: string;
  title: string;
  description: string;
  /** The upload day, `2026-03-04`, or "". */
  aired: string;
  video: string;
  /** A JPEG, or "" when there was none. */
  thumbnail: string;
}

/** What YouTube says about a channel: the pictures are links, "" for none. */
export interface About {
  description: string;
  poster: string;
  backdrop: string;
}

export type Details = Pick<
  Downloaded,
  "title" | "description" | "aired" | "thumbnail"
>;

export interface YtDlp {
  about(channelId: string, signal?: AbortSignal): Promise<About>;
  /** A video's description, date and thumbnail, put into `dir`, which is empty. The video is not downloaded. */
  details(id: string, dir: string, signal?: AbortSignal): Promise<Details>;
  video(id: string, signal?: AbortSignal): Promise<Listing>;
  /** Newest first as YouTube lists a channel, in order for a playlist. */
  playlist(id: string, signal?: AbortSignal): Promise<Listing>;
  channel(path: string, limit: number, signal?: AbortSignal): Promise<Listing>;
  playlistsOf(path: string, signal?: AbortSignal): Promise<Ref[]>;
  /** The channels of the videos a search finds, the best first. */
  channels(
    query: string,
    signal?: AbortSignal,
  ): Promise<{ id: string; name: string }[]>;
  /** Puts the video into `dir`, which is empty. */
  download(id: string, dir: string, signal?: AbortSignal): Promise<Downloaded>;
}

/** 1080p H.264 with AAC plays without converting; the rest is for videos that have no such stream. */
const format = [
  "bv*[vcodec^=avc1][height<=1080]+ba[acodec^=mp4a]",
  "b[vcodec^=avc1][height<=1080]",
  "bv*[height<=1080]+ba",
  "b[height<=1080]",
].join("/");

interface Info {
  id?: string;
  title?: string;
  channel?: string;
  channel_id?: string;
  uploader?: string;
  uploader_id?: string;
  description?: string;
  upload_date?: string;
  live_status?: string;
  availability?: string | null;
  entries?: (Info | null)[];
  thumbnails?: { id?: string; url?: string }[];
}

// A stream that is on air or still to come has nothing to download yet.
const refs = (info: Info): Ref[] =>
  (info.entries ?? []).flatMap((e) =>
    e?.id && e.live_status !== "is_live" && e.live_status !== "is_upcoming"
      ? [
          {
            id: e.id,
            title: e.title ?? e.id,
            ...(e.availability === "subscriber_only" && { membersOnly: true }),
          },
        ]
      : [],
  );

// Private and deleted videos of a list cannot be downloaded, so they are not listed.
const flat = [
  "--flat-playlist",
  "--compat-options",
  "no-youtube-unavailable-videos",
];

const listing = (info: Info, title: string, videos: Ref[]): Listing => ({
  channelId: info.channel_id ?? "",
  channelName: info.channel ?? info.uploader ?? "",
  title,
  videos,
});

export function createYtDlp(bin: () => string | null): YtDlp {
  async function run(args: string[], signal?: AbortSignal): Promise<string> {
    const path = bin();
    if (!path) throw new Error("yt-dlp is not installed");
    signal?.throwIfAborted();
    const child = Bun.spawn(
      [
        path,
        "--ignore-config",
        "--no-warnings",
        "--js-runtimes",
        "quickjs",
        ...args,
      ],
      // Its own process group: the standalone build is a starter with the real program below it, and ffmpeg below that.
      { stdout: "pipe", stderr: "pipe", detached: true },
    );
    const stop = () => {
      const group = (sig: NodeJS.Signals) => {
        try {
          process.kill(-child.pid, sig);
        } catch {
          // already gone
        }
      };
      group("SIGTERM");
      const hard = setTimeout(() => group("SIGKILL"), 5000);
      void child.exited.then(() => clearTimeout(hard));
    };
    signal?.addEventListener("abort", stop, { once: true });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]).finally(() => signal?.removeEventListener("abort", stop));
    signal?.throwIfAborted();
    if (code !== 0) {
      const line = err
        .split("\n")
        .findLast((l) => l.startsWith("ERROR:"))
        ?.slice("ERROR:".length)
        .trim();
      throw new Error(line?.slice(0, 300) || `yt-dlp exited with ${code}`);
    }
    return out;
  }

  const dump = async (
    args: string[],
    url: string,
    signal?: AbortSignal,
  ): Promise<Info> =>
    JSON.parse(
      await run(["--dump-single-json", ...args, "--", url], signal),
    ) as Info;

  /** What `--write-info-json --write-thumbnail` left in `dir`. */
  async function written(dir: string) {
    const info = (await Bun.file(join(dir, "video.info.json")).json()) as Info;
    const thumbnail = join(dir, "video.jpg");
    const day = /^(\d{4})(\d{2})(\d{2})$/.exec(info.upload_date ?? "");
    return {
      info,
      description: info.description ?? "",
      aired: day ? `${day[1]}-${day[2]}-${day[3]}` : "",
      thumbnail: existsSync(thumbnail) ? thumbnail : "",
    };
  }
  const sidecarArgs = (dir: string) => [
    "--write-info-json",
    "--write-thumbnail",
    "--convert-thumbnails",
    "jpg",
    "-o",
    join(dir, "video.%(ext)s"),
  ];

  return {
    async about(channelId, signal) {
      const info = await dump(
        ["--flat-playlist", "--playlist-items", "0"],
        channelUrl(`channel/${channelId}`, "about"),
        signal,
      );
      const picture = (id: string) =>
        info.thumbnails?.find((t) => t.id === id)?.url ?? "";
      return {
        description: info.description ?? "",
        poster: picture("avatar_uncropped"),
        backdrop: picture("banner_uncropped"),
      };
    },

    async details(id, dir, signal) {
      await run(
        [
          "--no-playlist",
          "--skip-download",
          ...sidecarArgs(dir),
          "--",
          videoUrl(id),
        ],
        signal,
      );
      const { info, ...found } = await written(dir);
      return { title: info.title ?? id, ...found };
    },

    async video(id, signal) {
      const info = await dump(["--no-playlist"], videoUrl(id), signal);
      // A stream on air would be recorded until it ends.
      if (info.live_status === "is_live" || info.live_status === "is_upcoming")
        throw new Error("this stream has not ended yet");
      return listing(info, "", [{ id, title: info.title ?? id }]);
    },

    async playlist(id, signal) {
      const info = await dump(flat, playlistUrl(id), signal);
      return listing(info, info.title ?? id, refs(info));
    },

    async channel(path, limit, signal) {
      const url = channelUrl(path, "videos");
      try {
        const info = await dump(
          [...flat, "--playlist-end", String(limit)],
          url,
          signal,
        );
        return listing(info, "", refs(info));
      } catch (error) {
        signal?.throwIfAborted();
        if (/does not have a videos tab/.test(String(error)))
          throw new Error(
            "this channel has no videos, only Shorts or streams",
            {
              cause: error,
            },
          );
        throw error;
      }
    },

    async playlistsOf(path, signal) {
      try {
        return refs(await dump(flat, channelUrl(path, "playlists"), signal));
      } catch (error) {
        signal?.throwIfAborted();
        // A channel without playlists has no such tab.
        if (/does not have a playlists tab/.test(String(error))) return [];
        throw error;
      }
    },

    async channels(query, signal) {
      const info = await dump(
        ["--flat-playlist"],
        `ytsearch20:${query}`,
        signal,
      );
      const found = new Map<string, string>();
      for (const e of info.entries ?? [])
        if (e?.channel_id && !found.has(e.channel_id))
          found.set(e.channel_id, e.channel ?? e.uploader ?? e.channel_id);
      return [...found].map(([id, name]) => ({ id, name }));
    },

    async download(id, dir, signal) {
      await run(
        [
          "--no-playlist",
          "--match-filters",
          "!is_live",
          "-f",
          format,
          "--merge-output-format",
          "mp4",
          "--remux-video",
          "mp4",
          ...sidecarArgs(dir),
          "--",
          videoUrl(id),
        ],
        signal,
      );
      const video = join(dir, "video.mp4");
      if (!existsSync(video)) throw new Error("yt-dlp left no MP4 file");
      const { info, ...found } = await written(dir);
      return {
        channelId: info.channel_id ?? "",
        channelName: info.channel ?? info.uploader ?? "",
        title: info.title ?? id,
        video,
        ...found,
      };
    },
  };
}

/**
 * Kestrel's own copy of yt-dlp in the config folder, updated by itself because YouTube changes more often than Kestrel
 * is released. The copy that came with the image stays, and is used whenever the own one does not start.
 */
export function ytDlpCopy(
  configDir: string,
  shipped: () => string | null = () => Bun.which("yt-dlp"),
) {
  const own = join(configDir, "bin", "yt-dlp");

  /** A version is a date, so the newer of two sorts last; "" for one that does not start. */
  async function version(path: string, signal?: AbortSignal): Promise<string> {
    try {
      const child = Bun.spawn([path, "--version"], {
        stdout: "pipe",
        stderr: "ignore",
        signal,
      });
      const [out, code] = await Promise.all([
        new Response(child.stdout).text(),
        child.exited,
      ]);
      return code === 0 ? out.trim() : "";
    } catch {
      return "";
    }
  }

  return {
    path: (): string | null => (existsSync(own) ? own : shipped()),

    async update(signal?: AbortSignal): Promise<string> {
      const image = shipped();
      if (!image) return "";
      mkdirSync(join(configDir, "bin"), { recursive: true });
      // A newer Kestrel may ship a newer yt-dlp than the own copy.
      const mine = existsSync(own) ? await version(own, signal) : "";
      // Updated beside the copy in use, so a download never meets a half-written file.
      const next = `${own}.new`;
      rmSync(next, { force: true });
      copyFileSync(mine >= (await version(image, signal)) ? own : image, next);
      chmodSync(next, 0o755);
      const child = Bun.spawn([next, "-U"], {
        stdout: "ignore",
        stderr: "ignore",
        signal,
      });
      const code = await child.exited;
      const updated = await version(next, signal);
      signal?.throwIfAborted();
      if (!updated) {
        rmSync(next, { force: true });
        rmSync(own, { force: true });
        throw new Error("the updated yt-dlp did not start");
      }
      renameSync(next, own);
      if (code !== 0) throw new Error(`yt-dlp -U exited with ${code}`);
      return updated;
    },
  };
}
