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
import type { Loop } from "../jobs/runner.ts";
import type { Documents } from "../settings/documents.ts";
import type { YoutubeAccount } from "./account.ts";
import { albumUrl, channelUrl, playlistUrl, videoUrl } from "./links.ts";

export interface Ref {
  id: string;
  title: string;
  /** Only for the channel's paying members, as far as the listing says. */
  membersOnly?: boolean;
  /** Seen to be marked "made for kids" before its download was queued. */
  kids?: 1;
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

export interface NamedAlbum {
  /** The id of its list. */
  list: string;
  title: string;
  /** Whose channel its first track is on; "" when there is none. */
  artist: string;
}

export interface ListedAlbum extends NamedAlbum {
  tracks: { id: string; title: string; lengthMs: number }[];
}

/** What is written into a track's file. */
export interface TrackTags {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  year: number | null;
  track: number;
  /** How many its disc has. */
  tracks: number;
  disc: number;
  discs: number;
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
  /** What YouTube Music calls an album and lists in it, by the id of its list or its page. No video is asked for. */
  album(id: string, signal?: AbortSignal): Promise<ListedAlbum>;
  /** The ids of the album pages a search of YouTube Music finds, the best first. */
  albums(query: string, limit: number, signal?: AbortSignal): Promise<string[]>;
  /** Puts the sound of a video into `dir`, which is empty, as an M4A file with these tags alone. Returns its path. */
  audio(
    id: string,
    dir: string,
    tags: TrackTags,
    signal?: AbortSignal,
  ): Promise<string>;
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

/** AAC as YouTube has it, so that nothing is converted. */
const soundFormat = "ba[ext=m4a]/ba[acodec^=mp4a]";

const videoId = /^[\w-]{11}$/;
const albumPage = /^MPREb_[\w-]{5,40}$/;
const albumList = /^OLAK5uy_[\w-]{10,60}$/;
/** More than any album has. */
const maxTracks = 1000;
const maxTitle = 500;

interface Info {
  id?: string;
  title?: string;
  /** In seconds. */
  duration?: number;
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

/** What YouTube says when it refuses this server, whatever it is asked for. */
const blocked =
  /HTTP Error 429|rate-limited by YouTube|confirm you.re not a bot|content isn.t available, try again later/i;

/** YouTube refuses this server, not a video. `advice` says what can be done. */
export class YoutubeRefused extends Error {
  constructor(readonly advice = "") {
    super(`YouTube refuses this server for now. ${advice}`.trim());
  }
}

/** How long the account is asked with after YouTube refused to answer without it. */
const signedInMs = 3_600_000;

export function createYtDlp(
  bin: () => string | null,
  account?: YoutubeAccount,
  now = Date.now,
  ffmpeg: () => string | null = () => Bun.which("ffmpeg"),
): YtDlp {
  let signedInUntil = 0;

  /**
   * The account is asked with only after YouTube refused without it, and then for an hour: the less it is used, the
   * less likely YouTube bans it, and asking without it each time first would be refused for longer.
   */
  async function run(args: string[], signal?: AbortSignal): Promise<string> {
    if (!account?.ready() || now() >= signedInUntil) {
      const { out, error } = await ask(args, signal);
      if (!error) return out;
      if (!blocked.test(error)) throw new Error(error);
      if (!account?.ready()) throw refused(error);
      signedInUntil = now() + signedInMs;
    }
    const asked = account.id();
    const { out, error } = await account.withFile((file, redact) =>
      ask(["--cookies", file, ...args], signal, redact),
    );
    if (!error) return out;
    // Its error quotes the line it cannot read, which is a cookie.
    if (/cookies file/i.test(error))
      throw new Error(
        "yt-dlp cannot read the YouTube cookies. Export them again in Settings > Downloads > YouTube sign-in",
      );
    if (!blocked.test(error)) throw new Error(error);
    // Others were saved meanwhile: this refusal says nothing about them.
    if (account.ready() && account.id() !== asked) return run(args, signal);
    signedInUntil = 0;
    throw refused(error);
  }

  function refused(said: string): YoutubeRefused {
    console.warn(`YouTube refuses for now: ${said}`);
    const place = "Settings > Downloads > YouTube sign-in";
    const state = account?.status().state;
    return new YoutubeRefused(
      !state || state === "none"
        ? `Signing in to YouTube can help: ${place}.`
        : state === "rejected"
          ? `It no longer accepts the cookies you gave Kestrel. Export new ones: ${place}.`
          : "It refuses your YouTube account too.",
    );
  }

  /** One run of yt-dlp: what it printed, or what went wrong. Throws only when it was stopped or is not there. */
  async function ask(
    args: string[],
    signal?: AbortSignal,
    redact = (text: string) => text,
  ) {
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
    const line = err
      .split("\n")
      .findLast((l) => l.startsWith("ERROR:"))
      ?.slice("ERROR:".length)
      // Its advice is about its own command line.
      .replace(/Use --cookies.*/, "")
      .trim();
    const said = line || `yt-dlp exited with ${code}`;
    return {
      out,
      error: code === 0 ? "" : redact(said).slice(0, 300),
      succeeded: code === 0,
      // Above, it was killed.
      ended: code < 128,
    };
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

  /** Copies the sound into a new file that has these tags and nothing else. */
  async function tagged(
    from: string,
    to: string,
    t: TrackTags,
    signal?: AbortSignal,
  ): Promise<void> {
    const path = ffmpeg();
    if (!path) throw new Error("ffmpeg is not installed");
    const tags = {
      title: t.title,
      artist: t.artist,
      album: t.album,
      album_artist: t.albumArtist,
      track: `${t.track}/${t.tracks}`,
      disc: `${t.disc}/${t.discs}`,
      ...(t.year && { date: String(t.year) }),
    };
    const child = Bun.spawn(
      [
        path,
        ...["-nostdin", "-v", "error", "-i", from, "-map", "0:a:0"],
        ...["-c", "copy", "-map_metadata", "-1", "-map_chapters", "-1"],
        ...Object.entries(tags).flatMap(([name, text]) => [
          "-metadata",
          // An argument cannot hold a NUL.
          `${name}=${text.replace(/\p{Cc}+/gu, " ")}`,
        ]),
        to,
      ],
      { stdout: "ignore", stderr: "pipe", signal },
    );
    const [err, code] = await Promise.all([
      new Response(child.stderr).text(),
      child.exited,
    ]);
    signal?.throwIfAborted();
    if (code !== 0)
      throw new Error(
        `ffmpeg could not write the file: ${err.trim().split("\n").at(-1) || code}`.slice(
          0,
          300,
        ),
      );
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

    async album(id, signal) {
      const info = await dump(flat, albumUrl(id), signal);
      const [first] = info.entries ?? [];
      return {
        list: albumList.test(info.id ?? "") ? info.id! : "",
        title: (info.title ?? "").replace(/^Album - /, ""),
        artist: (first?.channel ?? "").replace(/ - Topic$/, ""),
        tracks: (info.entries ?? []).slice(0, maxTracks).flatMap((e) =>
          e?.id && videoId.test(e.id)
            ? [
                {
                  id: e.id,
                  title: (e.title ?? "").slice(0, maxTitle),
                  lengthMs: Math.round((e.duration ?? 0) * 1000),
                },
              ]
            : [],
        ),
      };
    },

    async albums(query, limit, signal) {
      const info = await dump(
        ["--flat-playlist", "--playlist-end", String(limit)],
        `https://music.youtube.com/search?q=${encodeURIComponent(query)}#albums`,
        signal,
      );
      return (info.entries ?? []).flatMap((e) =>
        e?.id && albumPage.test(e.id) ? [e.id] : [],
      );
    },

    async audio(id, dir, tags, signal) {
      await run(
        [
          "--no-playlist",
          "--match-filters",
          "!is_live",
          "-f",
          soundFormat,
          "-o",
          join(dir, "sound.%(ext)s"),
          "--",
          videoUrl(id),
        ],
        signal,
      );
      const sound = ["m4a", "mp4"]
        .map((ext) => join(dir, `sound.${ext}`))
        .find((path) => existsSync(path));
      if (!sound) throw new Error("yt-dlp left no M4A file");
      const file = join(dir, "track.m4a");
      await tagged(sound, file, tags, signal);
      return file;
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

const hour = 3_600_000;
const updatedKey = "ytdlp_updated_at";

/**
 * Updates the own copy once a day, counted across restarts: GitHub answers a household only 60 times an hour. An update
 * that failed is tried again at the next look.
 */
export function ytDlpUpdates(
  copy: Pick<ReturnType<typeof ytDlpCopy>, "update">,
  documents: Documents,
  now = Date.now,
): Loop {
  return {
    name: "youtube-update",
    async run({ signal }) {
      if (now() - (documents.get<number>(updatedKey) ?? 0) < 24 * hour) return;
      await copy.update(signal);
      documents.put(updatedKey, now());
    },
    everyMs: hour,
    runsEveryMs: 24 * hour,
  };
}
