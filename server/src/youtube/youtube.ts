// YouTube on request: a channel is a show and a playlist is a season, filed under a series Root folder. Channels are
// not Titles: they have no Versions, Profiles or searches.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { conflict, invalidFields, notFound, Problem } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import type { AlbumVideos } from "../music/youtube.ts";
import type { History } from "../history/history.ts";
import { diskSpace } from "../health/disk.ts";
import { extension, isInside, recordedPaths } from "../imports/files.ts";
import { seasonFolder } from "../imports/naming.ts";
import type { Documents } from "../settings/documents.ts";
import { pickRootFolder, type RootFolders } from "../settings/root-folders.ts";
import {
  dayDates,
  episodeNfo,
  episodeStem,
  hasTag,
  marker,
  markShowNfo,
  ratingOf,
  safeName,
  seasonNfo,
  showName,
  showNfo,
  withMissing,
  withRating,
  withTag,
} from "./files.ts";
import { createFollows } from "./follow.ts";
import { madeForKids } from "./kids.ts";
import { type Link, parseLink } from "./links.ts";
import {
  identify,
  type Move,
  movesOf,
  renameAll,
  sidecars,
  undo,
  videoFiles,
} from "./matcher.ts";
import { fetchPicture, type Picture } from "./pictures.ts";
import { type Listing, type Ref, YoutubeRefused, type YtDlp } from "./ytdlp.ts";

/** How many of a channel's newest videos one request brings. */
export const channelLimit = 50;
/** What the matcher reads of a channel. */
const matchVideos = 5000;
const matchPlaylists = 100;
/** The season of the videos asked for without a playlist. */
const looseSeason = { number: 1, playlist: "", title: "Videos" };
/** What says YouTube cannot be asked just now, not that this channel or video is at fault. */
const unreachable =
  /HTTP Error 5\d\d|Unable to download|timed out|getaddrinfo|not installed/i;
/** The wait between two downloads, between these two: what yt-dlp advises against being refused (`-t sleep`). */
const pauseMs = { least: 10_000, most: 20_000 };
/** The waits after YouTube refused, one after the other; refused again after the last one, the requests fail. */
const refusalWaitsMs = [5, 15, 60].map((minutes) => minutes * 60_000);
/** How long a failed one waits for its next try. */
const retryAfterMs = 3_600_000;
/** Failed tries at a description and pictures before they are left as they are; also what "done" is stored as. */
const detailTries = 3;
/** The rating a show gets by itself when every video in it is made for kids. */
const kidsRating = "TV-Y";
/**
 * Written where a rating is taken away again: a media server keeps the old one when an NFO merely stops naming one,
 * and Silo hides this like any unrated show from its kids profiles.
 */
const noRating = "NR";

export interface ChannelRow {
  id: number;
  youtube_id: string;
  title: string;
  root_folder: string;
  folder: string;
  description: string;
  details: number;
  added_at: number;
  /** The age rating chosen, "" for none; null leaves it to Kestrel. */
  rating: string | null;
  written_rating: string;
}

export interface DownloadRow {
  id: number;
  url: string;
  root_folder: string;
  status: "queued" | "running" | "done" | "failed";
  title: string;
  total: number;
  done: number;
  error: string;
  created_at: number;
  /** The show asked for, "" for the channel's own or what the playlist was last put into. */
  show: string;
  /** The show its videos went into, null while there is none. */
  channel_id: number | null;
  finished_at: number | null;
  follow_id: number | null;
  /** What a follow's download fetches, as JSON; null for one asked for by hand, which fetches what its link names. */
  videos: string | null;
}

interface VideoRow {
  id: number;
  youtube_id: string | null;
  copy_of: string | null;
  channel_id: number;
  season: number;
  number: number;
  title: string;
  path: string;
  size: number;
  details: number;
  added_at: number;
}

export interface YoutubeDeps {
  store: Store;
  history: History;
  documents: Documents;
  ytdlp: YtDlp;
  roots: () => RootFolders;
  folderChanged: (folder: string) => void;
  /** A download was queued, or one of its counts moved. */
  changed?: () => void;
  kick: () => void;
  /** The Albums to get from YouTube, track by track. They share the queue, as YouTube refuses the server as a whole. */
  albums?: Pick<AlbumVideos, "next" | "giveUp">;
  /** A channel or a video may lack its description or pictures. */
  describeSoon: () => void;
  fetch: typeof fetch;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  disk?: typeof diskSpace;
}

/** A show that is not a channel: it takes videos of any, and has no pictures or description of its own. */
export const custom = (c: { youtube_id: string }) =>
  c.youtube_id.startsWith("show:");

const sameName = (a: string, b: string) =>
  a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** The show's name as typed: the folder's marker is not part of it. */
const showAsked = (name: string) =>
  name
    .trim()
    .slice(0, 100)
    .replace(/\s*\(youtube\)$/i, "");

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function createYoutube(deps: YoutubeDeps) {
  const { store, history, ytdlp, folderChanged } = deps;
  const { db } = store;
  const now = deps.now ?? Date.now;
  const wait = deps.sleep ?? ((ms, signal) => sleep(ms, undefined, { signal }));
  /** When the last download ended, in this run of the server. */
  let downloadedAt = -Infinity;
  // YouTube refuses the server, not a video, so its wait holds the whole queue. It is not stored: after a restart
  // YouTube is asked once, and refusing again starts the waits anew.
  /** Refusals since YouTube last answered a request, by a video or to its end. */
  let refusals = 0;
  let waitUntil = 0;
  const waiting = () => now() < waitUntil;
  /** What each unfinished request has brought: one deleted while it waits does not come back. */
  const brought = new Map<number, Set<string>>();
  /** The show a waiting request will go into, as far as that is known without asking YouTube: its page lists it. */
  function expected(
    d: Pick<DownloadRow, "show" | "url">,
  ): ChannelRow | null | undefined {
    if (d.show) return showCalled(d.show);
    const link = parseLink(d.url);
    if (!link) return null;
    return link.kind === "channel"
      ? channelBy(link.path.replace(/^channel\//, ""))
      : remembered(link.kind === "playlist" ? link.id : link.list);
  }
  function shown({ videos, follow_id: _, ...d }: DownloadRow) {
    const until = Math.max(waitUntil, videos ? follows.waitUntil() : 0);
    return {
      ...d,
      channel_id:
        d.channel_id ??
        (d.status === "queued" ? (expected(d)?.id ?? null) : null),
      next_try_at: d.status === "queued" && now() < until ? until : null,
    };
  }
  /** When each channel or video last failed to be described, in this run of the server. */
  const failedAt = new Map<string, number>();
  const changed = () => deps.changed?.();
  let running: { id: number; abort: AbortController } | null = null;

  // A download cut off by a restart starts over; what it had filed is not fetched again.
  db.query(
    "UPDATE youtube_downloads SET status = 'queued' WHERE status = 'running'",
  ).run();

  const channel = (id: number): ChannelRow => {
    const row = db
      .query<ChannelRow, [number]>(
        "SELECT * FROM youtube_channels WHERE id = ?",
      )
      .get(id);
    if (!row) throw notFound("no such channel");
    return row;
  };
  const video = (id: number): VideoRow => {
    const row = db
      .query<VideoRow, [number]>("SELECT * FROM youtube_videos WHERE id = ?")
      .get(id);
    if (!row) throw notFound("no such video");
    return row;
  };
  const download = (id: number): DownloadRow => {
    const row = db
      .query<DownloadRow, [number]>(
        "SELECT * FROM youtube_downloads WHERE id = ?",
      )
      .get(id);
    if (!row) throw notFound("no such download");
    return row;
  };
  const known = (youtubeId: string) =>
    !!db
      .query(
        "SELECT 1 FROM youtube_videos WHERE youtube_id = ?1 OR copy_of = ?1",
      )
      .get(youtubeId);

  /** The show that has a video, null for none. */
  const showOf = (youtubeId: string) =>
    db
      .query<{ channel_id: number }, [string]>(
        "SELECT channel_id FROM youtube_videos WHERE youtube_id = ?1 OR copy_of = ?1 ORDER BY youtube_id IS NULL",
      )
      .get(youtubeId)?.channel_id ?? null;

  const folderOf = (c: ChannelRow) => join(c.root_folder, c.folder);
  /**
   * The channel's folder, only while its Root folder is still one of the series ones and there: writing to or deleting
   * from a Root folder that moved or is not mounted would miss the files.
   */
  function reachable(c: ChannelRow): string {
    if (
      !deps.roots().series.includes(c.root_folder) ||
      !existsSync(c.root_folder)
    )
      throw conflict(
        `${c.title} is in ${c.root_folder}, which is not a series Root folder that is there now`,
      );
    return folderOf(c);
  }
  const channelBy = (youtubeId: string) =>
    db
      .query<ChannelRow, [string]>(
        "SELECT * FROM youtube_channels WHERE youtube_id = ?",
      )
      .get(youtubeId);
  const videosOf = (c: ChannelRow) =>
    db
      .query<VideoRow, [number]>(
        "SELECT * FROM youtube_videos WHERE channel_id = ? ORDER BY season, number",
      )
      .all(c.id);

  function summary(c: ChannelRow) {
    const rating = ratingOf(
      read(join(folderOf(c), "tvshow.nfo"))?.toString() ?? "",
    );
    const counts = db
      .query<{ videos: number; size: number; cover: number | null }, [number]>(
        "SELECT count(*) AS videos, coalesce(sum(size), 0) AS size, max(id) AS cover FROM youtube_videos WHERE channel_id = ?",
      )
      .get(c.id)!;
    return {
      ...c,
      ...counts,
      has_poster: !!pictureOf(c, "poster"),
      rating:
        rating === noRating && c.written_rating === noRating ? "" : rating,
      chosen_rating: c.rating,
      rating_by_hand: !!rating && rating !== c.written_rating,
    };
  }

  function automaticRating(c: ChannelRow): string {
    const { videos, kids } = db
      .query<{ videos: number; kids: number }, [number]>(
        "SELECT count(*) AS videos, coalesce(sum(kids = 1), 0) AS kids FROM youtube_videos WHERE channel_id = ?",
      )
      .get(c.id)!;
    return videos > 0 && kids === videos ? kidsRating : "";
  }

  /**
   * Writes the show's age rating into its NFO: the one chosen, else Kestrel's own. A rating there that Kestrel did not
   * write stays, unless one is being chosen now.
   */
  function rate(c: ChannelRow, choosing = false): void {
    const path = join(folderOf(c), "tvshow.nfo");
    const old = read(path)?.toString();
    if (old === undefined) return;
    const has = ratingOf(old);
    if (!choosing && has && has !== c.written_rating) return;
    const rating = c.rating ?? automaticRating(c);
    // Nothing there to take away, and nothing to add.
    // "No rating" chosen is written even so: a media server may still hold the old one.
    if (!rating && !has && c.rating !== "") return;
    const put = rating || noRating;
    db.query("UPDATE youtube_channels SET written_rating = ? WHERE id = ?").run(
      put,
      c.id,
    );
    c.written_rating = put;
    const text = withRating(old, put);
    if (text === old) return;
    writeFileSync(path, text);
    folderChanged(folderOf(c));
  }

  /**
   * Whether a follow may bring a video into a show: one without the mark would take the kids rating the show has by
   * itself. "later" when YouTube cannot be asked, or has not been about the show's own videos.
   */
  async function suits(c: ChannelRow, youtubeId: string, signal: AbortSignal) {
    const has = ratingOf(
      read(join(folderOf(c), "tvshow.nfo"))?.toString() ?? "",
    );
    if (c.rating !== null || (has && has !== c.written_rating)) return "yes";
    // One Kestrel could not identify is never asked about.
    const { videos, kids, unasked } = db
      .query<
        { videos: number; kids: number; unasked: number },
        [number, number]
      >(
        "SELECT count(*) AS videos, coalesce(sum(kids = 1), 0) AS kids, coalesce(sum((kids IS NULL OR (kids < 0 AND kids > ?)) AND coalesce(youtube_id, copy_of) IS NOT NULL), 0) AS unasked FROM youtube_videos WHERE channel_id = ?",
      )
      .get(-detailTries, c.id)!;
    if (!videos || kids + unasked < videos) return "yes";
    if (unasked) return "later";
    const mark = await askKids(youtubeId, signal);
    if (mark === null) return "later";
    return mark === 1 ? "marked" : mark === 0 ? "no" : "unmarked";
  }

  /** Whether YouTube marks a video "made for kids"; null when it cannot be asked just now. */
  async function askKids(
    youtubeId: string,
    signal: AbortSignal,
  ): Promise<1 | 0 | -1 | null> {
    try {
      return await madeForKids(youtubeId, deps.fetch, signal);
    } catch (error) {
      signal.throwIfAborted();
      console.warn(`YouTube "made for kids": ${message(error)}`);
      if (error instanceof YoutubeRefused) follows.refused(error);
      return null;
    }
  }

  /** The show a playlist was last put into. */
  const remembered = (playlist: string) =>
    db
      .query<ChannelRow, [string]>(
        "SELECT c.* FROM youtube_playlist_shows p JOIN youtube_channels c ON c.id = p.channel_id WHERE p.playlist_id = ?",
      )
      .get(playlist);

  /** Whether another show, or anything Kestrel does not know, has the folder. */
  function taken(root: string, folder: string): boolean {
    if (
      db
        .query(
          "SELECT 1 FROM youtube_channels WHERE root_folder = ?1 AND folder = ?2 UNION ALL SELECT 1 FROM titles WHERE root_folder = ?1 AND folder = ?2",
        )
        .get(root, folder)
    )
      return true;
    try {
      return readdirSync(join(root, folder)).length > 0;
    } catch {
      return false;
    }
  }

  function freeFolder(root: string, title: string, youtubeId: string): string {
    const name = showName(title);
    return taken(root, name)
      ? `${safeName(title, 40)} [${youtubeId.replace(/^show:(.{8}).*/, "$1")}]${marker}`
      : name;
  }

  /**
   * Puts the marker into the folder, the file names and the show's title of a channel filed without it: one matched just
   * now, or filed by an earlier Kestrel. All of it is renamed or none.
   */
  function mark(c: ChannelRow): ChannelRow {
    const folder = c.folder.endsWith(marker)
      ? c.folder
      : freeFolder(c.root_folder, c.title, c.youtube_id);
    const { show, done, titled } = refile(c, folder);
    if (!done.length && !titled) return c;
    history.record({
      kind: "youtube_matched",
      message: `Renamed the files of ${c.title} to carry "${marker.trim()}"`,
      reason: "so a media server does not take it for a TV series",
      data: { channel_id: c.id, renamed: done },
    });
    changed();
    return show;
  }

  /**
   * Gives a show this folder and its title to the file names and NFOs. All of the renaming happens or none. `c.title` is
   * the title to file it under, saved with the rest.
   */
  function refile(c: ChannelRow, folder: string, retitled = false) {
    const old = present(c);
    const dir = join(c.root_folder, folder);
    const done: Move[] = [];
    // The NFOs written, with what they said before.
    const written: [string, string][] = [];
    const rewrite = (path: string, change: (text: string) => string) => {
      const text = read(path)?.toString();
      if (text === undefined) return;
      const next = change(text);
      if (next === text) return;
      writeFileSync(path, next);
      written.push([path, text]);
    };
    try {
      // An empty folder in the way is not another show's.
      if (dir !== old && existsSync(dir) && !readdirSync(dir).length)
        rmdirSync(dir);
      db.transaction(() => {
        db.query("UPDATE youtube_channels SET title = ? WHERE id = ?").run(
          c.title,
          c.id,
        );
        if (dir !== old) {
          renameAll([[old, dir]]);
          done.push([old, dir]);
          db.query("UPDATE youtube_channels SET folder = ? WHERE id = ?").run(
            folder,
            c.id,
          );
        }
        for (const v of videosOf(c)) {
          const path = isInside(v.path, old)
            ? join(dir, v.path.slice(old.length))
            : v.path;
          let next = path;
          if (
            !basename(path).startsWith(`${showName(c.title)} - `) &&
            existsSync(path)
          ) {
            const moves = movesOf(
              path,
              join(
                dirname(path),
                episodeStem(
                  c.title,
                  v.season,
                  v.number,
                  v.title,
                  v.youtube_id ?? "",
                ),
              ),
            );
            renameAll(moves);
            done.push(...moves);
            next = moves[0]![1];
          }
          if (next !== v.path)
            db.query("UPDATE youtube_videos SET path = ? WHERE id = ?").run(
              next,
              v.id,
            );
          if (retitled)
            rewrite(`${next.slice(0, -extension(next).length)}.nfo`, (text) =>
              withTag(text, "showtitle", c.title),
            );
        }
        rewrite(join(dir, "tvshow.nfo"), (text) =>
          markShowNfo(
            retitled ? withTag(text, "title", `${c.title}${marker}`) : text,
          ),
        );
      })();
    } catch (error) {
      for (const [path, text] of written) writeFileSync(path, text);
      undo(done);
      if (error instanceof Problem) throw error;
      throw conflict(`could not rename ${c.title}: ${message(error)}`);
    }
    const titled = written.length > 0;
    if (done.length || titled) {
      folderChanged(old);
      folderChanged(dir);
    }
    return { show: channel(c.id), done, titled };
  }

  /** The channel's row, made when it is new. A channel stays in the Root folder it was first asked into. */
  function ensureChannel(
    youtubeId: string,
    name: string,
    root: string,
    folder?: string,
  ): ChannelRow {
    const found = channelBy(youtubeId);
    if (found) return found;
    const title = name.trim() || youtubeId;
    const free = folder ?? freeFolder(root, title, youtubeId);
    db.query(
      "INSERT INTO youtube_channels (youtube_id, title, root_folder, folder, added_at) VALUES (?, ?, ?, ?, ?)",
    ).run(youtubeId, title, root, free, now());
    return ensureChannel(youtubeId, name, root);
  }

  const showCalled = (name: string) =>
    db
      .query<ChannelRow, []>("SELECT * FROM youtube_channels ORDER BY id")
      .all()
      .find((c) => sameName(c.title, name));

  /**
   * The show videos of `channel` go into: the one named, else the one the playlist was last put into, else the
   * channel's own. A name no show has makes one.
   */
  function showFor(
    name: string,
    playlist: string,
    channel: { id: string; name: string },
    root: string,
    folder?: string,
  ): ChannelRow {
    if (name && !sameName(name, channel.name)) {
      const own = channelBy(channel.id);
      if (own && sameName(own.title, name)) return own;
      return (
        showCalled(name) ??
        ensureChannel(`show:${crypto.randomUUID()}`, name, root, folder)
      );
    }
    const before = !name && remembered(playlist);
    if (before) return before;
    // A show already called by the channel's name takes its videos, rather than a second one of that name.
    return (
      channelBy(channel.id) ??
      (name ? showCalled(name) : undefined) ??
      ensureChannel(channel.id, channel.name, root, folder)
    );
  }

  /** What the next request of the playlist is filled in with. */
  const remember = (playlist: string, show: ChannelRow) =>
    db
      .query(
        "INSERT INTO youtube_playlist_shows (playlist_id, channel_id) VALUES (?, ?) ON CONFLICT (playlist_id) DO UPDATE SET channel_id = excluded.channel_id",
      )
      .run(playlist, show.id);

  /** A show without a channel has only its videos for a picture. */
  function posterFromVideo(c: ChannelRow): void {
    if (!custom(c) || pictureOf(c, "poster")) return;
    for (const v of videosOf(c)) {
      const thumb = `${v.path.slice(0, -extension(v.path).length)}-thumb.jpg`;
      if (!existsSync(thumb)) continue;
      copyFileSync(thumb, join(folderOf(c), "poster.jpg"));
      folderChanged(folderOf(c));
      return;
    }
  }

  /** The number of the playlist's season, made when it is new. */
  function ensureSeason(c: ChannelRow, playlist: string, title: string) {
    const found = db
      .query<{ number: number }, [number, string]>(
        "SELECT number FROM youtube_seasons WHERE channel_id = ? AND playlist_id = ?",
      )
      .get(c.id, playlist);
    if (found) return found.number;
    const number = playlist
      ? db
          .query<{ n: number }, [number]>(
            "SELECT coalesce(max(number), 1) + 1 AS n FROM youtube_seasons WHERE channel_id = ?",
          )
          .get(c.id)!.n
      : looseSeason.number;
    db.query(
      "INSERT INTO youtube_seasons (channel_id, number, playlist_id, title) VALUES (?, ?, ?, ?)",
    ).run(c.id, number, playlist, title);
    return number;
  }

  const takeNumber = (c: ChannelRow, season: number) =>
    db
      .query<{ n: number }, [number, number]>(
        "UPDATE youtube_seasons SET next_number = next_number + 1 WHERE channel_id = ? AND number = ? RETURNING next_number - 1 AS n",
      )
      .get(c.id, season)!.n;

  const writeNew = (path: string, text: string) => {
    if (!existsSync(path)) writeFileSync(path, text);
  };

  /** The show's folder, with its NFO. */
  function prepareShow(c: ChannelRow): string {
    const dir = reachable(c);
    mkdirSync(dir, { recursive: true });
    writeNew(
      join(dir, "tvshow.nfo"),
      showNfo(c.title, custom(c) ? "" : c.youtube_id),
    );
    return dir;
  }

  /** The season's folder, with the show's and the season's NFO. */
  function prepare(c: ChannelRow, season: number): string {
    const dir = join(prepareShow(c), seasonFolder(season));
    mkdirSync(dir, { recursive: true });
    const { title } = db
      .query<{ title: string }, [number, number]>(
        "SELECT title FROM youtube_seasons WHERE channel_id = ? AND number = ?",
      )
      .get(c.id, season)!;
    writeNew(join(dir, "season.nfo"), seasonNfo(title, season));
    return dir;
  }

  function insertVideo(
    row: Omit<VideoRow, "id" | "added_at" | "copy_of" | "details">,
    details = 0,
  ): void {
    db.query(
      "INSERT INTO youtube_videos (youtube_id, channel_id, season, number, title, path, size, added_at, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      row.youtube_id,
      row.channel_id,
      row.season,
      row.number,
      row.title,
      row.path,
      row.size,
      now(),
      details,
    );
    if (row.youtube_id) follows.settle(row.youtube_id);
  }

  const read = (path: string) => {
    try {
      return readFileSync(path);
    } catch {
      return null;
    }
  };

  /** The channel's picture of that name, "poster" or "fanart", in whichever of the two kinds it is. */
  const pictureOf = (c: ChannelRow, name: string) =>
    ["jpg", "png"]
      .map((e) => join(folderOf(c), `${name}.${e}`))
      .find((path) => existsSync(path));

  /**
   * Saves a channel's picture unless the folder has one of its own. A poster that is only the copy of a video's
   * thumbnail, which a download puts there, is replaced.
   */
  function savePicture(c: ChannelRow, name: string, picture: Picture): void {
    const old = pictureOf(c, name);
    if (old) {
      const bytes = read(old)!;
      const standIn =
        name === "poster" &&
        videosOf(c).some((v) =>
          read(
            `${v.path.slice(0, -extension(v.path).length)}-thumb.jpg`,
          )?.equals(bytes),
        );
      if (!standIn) return;
      rmSync(old);
    }
    writeFileSync(
      join(folderOf(c), `${name}.${picture.extension}`),
      picture.bytes,
    );
  }

  /** Adds what the NFO lacks, when there is one. */
  function addToNfo(path: string, fields: [string, string][]): void {
    const old = read(path)?.toString();
    if (old === undefined) return;
    const text = withMissing(old, fields);
    if (text !== old) writeFileSync(path, text);
  }

  /** The channel's folder when it is there: nothing is made anew in one that went missing. */
  function present(c: ChannelRow): string {
    const folder = reachable(c);
    if (!existsSync(folder)) throw conflict(`the folder of ${c.title} is gone`);
    return folder;
  }

  /** The description and pictures of a channel, from YouTube into its row and folder. */
  async function describeChannel(c: ChannelRow, signal: AbortSignal) {
    present(c);
    const about = await ytdlp.about(c.youtube_id, signal);
    // One picture that cannot be had does not cost the description or the other one.
    const failed: unknown[] = [];
    const picture = (url: string) =>
      fetchPicture(url, deps.fetch, signal).catch((error: unknown) => {
        failed.push(error);
        return null;
      });
    const poster = await picture(about.poster);
    const backdrop = await picture(about.backdrop);
    signal.throwIfAborted();
    // Deleted, or renamed, while YouTube was asked.
    const now = channelBy(c.youtube_id);
    if (!now) return;
    present(now);
    if (poster) savePicture(now, "poster", poster);
    if (backdrop) savePicture(now, "fanart", backdrop);
    addToNfo(join(folderOf(now), "tvshow.nfo"), [["plot", about.description]]);
    db.query("UPDATE youtube_channels SET description = ? WHERE id = ?").run(
      about.description,
      c.id,
    );
    folderChanged(folderOf(now));
    changed();
    if (failed.length) throw failed[0];
    db.query("UPDATE youtube_channels SET details = ? WHERE id = ?").run(
      detailTries,
      c.id,
    );
  }

  /** The date, description and thumbnail a video's files lack, mostly after a match. */
  async function describeVideo(v: VideoRow, signal: AbortSignal) {
    const c = channel(v.channel_id);
    const stem = v.path.slice(0, -extension(v.path).length);
    let nfo = read(`${stem}.nfo`)?.toString() ?? "";
    // A match made before these were put right left them as the other downloader wrote them.
    let repaired = false;
    if (dayDates(nfo) !== nfo) {
      present(c);
      nfo = dayDates(nfo);
      writeFileSync(`${stem}.nfo`, nfo);
      repaired = true;
    }
    if (!existsSync(`${stem}-thumb.jpg`) && existsSync(`${stem}.jpg`)) {
      present(c);
      renameSync(`${stem}.jpg`, `${stem}-thumb.jpg`);
      repaired = true;
    }
    if (repaired) folderChanged(folderOf(c));
    const done = () =>
      db
        .query("UPDATE youtube_videos SET details = ? WHERE id = ?")
        .run(detailTries, v.id);
    if (
      existsSync(`${stem}-thumb.jpg`) &&
      hasTag(nfo, "plot") &&
      hasTag(nfo, "aired")
    )
      return void done();
    present(c);
    if (!existsSync(v.path)) throw conflict(`${v.title} is gone`);
    // In the Root folder, so deleting the channel meanwhile leaves no folder of it behind.
    const temp = join(c.root_folder, ".kestrel-youtube-details");
    try {
      rmSync(temp, { recursive: true, force: true });
      mkdirSync(temp, { recursive: true });
      const got = await ytdlp.details(
        (v.youtube_id ?? v.copy_of)!,
        temp,
        signal,
      );
      signal.throwIfAborted();
      // Deleted while YouTube was asked.
      // Or renamed, which the next pass picks up.
      const current = db
        .query<{ path: string }, [number]>(
          "SELECT path FROM youtube_videos WHERE id = ?",
        )
        .get(v.id);
      if (current?.path !== v.path) return;
      if (got.thumbnail && !existsSync(`${stem}-thumb.jpg`)) {
        renameSync(got.thumbnail, `${stem}-thumb.jpg`);
        const poster = join(folderOf(c), "poster.jpg");
        if (!pictureOf(c, "poster")) copyFileSync(`${stem}-thumb.jpg`, poster);
      }
      addToNfo(`${stem}.nfo`, [
        ["plot", got.description],
        ["aired", got.aired],
      ]);
      done();
      folderChanged(folderOf(c));
      changed();
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }

  function lookUp(link: Link, signal: AbortSignal): Promise<Listing> {
    if (link.kind === "channel")
      return ytdlp.channel(link.path, channelLimit, signal);
    if (link.kind === "playlist") return ytdlp.playlist(link.id, signal);
    return ytdlp.video(link.id, signal);
  }

  /** What a link names, and the playlist whose season it is; a video in a playlist is its owner's. */
  async function listingOf(link: Link, signal: AbortSignal) {
    let listing = await lookUp(link, signal);
    let playlist = { id: "", title: "" };
    if (link.kind === "playlist")
      playlist = { id: link.id, title: listing.title };
    if (link.kind === "video" && link.list) {
      try {
        const list = await ytdlp.playlist(link.list, signal);
        playlist = { id: link.list, title: list.title };
        listing = { ...list, videos: listing.videos };
      } catch (error) {
        signal.throwIfAborted();
        // Filed now, the video would stay outside its playlist's season.
        if (error instanceof YoutubeRefused) throw error;
        // A private list: the video itself is still there to fetch.
      }
    }
    return { listing, playlist };
  }

  /** Keeps downloads apart, also those of two requests. The first one starts at once. */
  async function pause(signal: AbortSignal): Promise<void> {
    const { least, most } = pauseMs;
    const since = Math.max(0, now() - downloadedAt);
    const left = least + Math.random() * (most - least) - since;
    if (left > 0) await wait(left, signal);
  }

  async function fetchOne(
    ref: Ref,
    row: DownloadRow,
    owner: Listing,
    playlist: { id: string; title: string },
    temp: string,
    signal: AbortSignal,
    into: ChannelRow | null,
  ): Promise<void> {
    rmSync(temp, { recursive: true, force: true });
    mkdirSync(temp, { recursive: true });
    const got = await ytdlp.download(ref.id, temp, signal);
    signal.throwIfAborted();
    // A playlist is filed under its owner, whoever made the videos in it.
    const id = owner.channelId || got.channelId;
    if (!id) throw new Error("YouTube named no channel for this video");
    // Asked again while this one downloaded.
    if (known(ref.id)) return;
    // Asked before the file is in the show: a media server must not see it there under a rating it does not have.
    const kids = ref.kids ?? (await askKids(ref.id, signal));
    const found = into
      ? channel(into.id)
      : showFor(
          row.show,
          playlist.id,
          { id, name: owner.channelName || got.channelName },
          row.root_folder,
        );
    // One from before the marker gets it first, so the new video lands beside the others.
    const c = existsSync(folderOf(found)) ? mark(found) : found;
    const season = ensureSeason(
      c,
      playlist.id,
      playlist.id ? playlist.title : looseSeason.title,
    );
    const dir = prepare(c, season);
    const number = takeNumber(c, season);
    const stem = join(
      dir,
      episodeStem(c.title, season, number, got.title, ref.id),
    );
    const size = statSync(got.video).size;
    // The channel may be in another Root folder, and so on another disk, than the download was made on.
    place(got.video, `${stem}.mp4`);
    if (got.thumbnail) {
      const poster = join(folderOf(c), "poster.jpg");
      if (!pictureOf(c, "poster")) copyFileSync(got.thumbnail, poster);
      place(got.thumbnail, `${stem}-thumb.jpg`);
    }
    writeFileSync(
      `${stem}.nfo`,
      episodeNfo(
        {
          title: got.title,
          show: c.title,
          season,
          number,
          description: got.description,
          aired: got.aired,
        },
        ref.id,
      ),
    );
    insertVideo(
      {
        youtube_id: ref.id,
        channel_id: c.id,
        season,
        number,
        title: got.title,
        path: `${stem}.mp4`,
        size,
      },
      detailTries,
    );
    db.query("UPDATE youtube_downloads SET channel_id = ? WHERE id = ?").run(
      c.id,
      row.id,
    );
    db.query("UPDATE youtube_videos SET kids = ? WHERE youtube_id = ?").run(
      kids,
      ref.id,
    );
    rate(channel(c.id));
    folderChanged(folderOf(c));
    history.record({
      kind: "youtube_downloaded",
      message: `Downloaded ${got.title} from ${c.title}`,
      reason: into ? `new in ${owner.title}` : "asked for from YouTube",
      data: { channel_id: c.id },
    });
  }

  /** What a follow's download fetches, without asking YouTube again, and the show it goes into. */
  function followedOf(row: DownloadRow) {
    const f = row.videos && row.follow_id && follows.row(row.follow_id);
    if (!f) return null;
    return {
      id: f.id,
      show: channel(f.channel_id),
      listing: {
        channelId: "",
        channelName: "",
        title: f.title,
        videos: JSON.parse(row.videos!) as Ref[],
      },
      playlist:
        f.kind === "playlist"
          ? { id: f.youtube_id, title: f.title }
          : { id: "", title: "" },
    };
  }

  /** The next download asked for by hand, which goes before those of follows. */
  const byHand = () =>
    db
      .query<DownloadRow, []>(
        "SELECT * FROM youtube_downloads WHERE status = 'queued' AND videos IS NULL ORDER BY id LIMIT 1",
      )
      .get();

  async function runOne(row: DownloadRow, signal: AbortSignal): Promise<void> {
    const update = (set: Partial<DownloadRow>) => {
      const next = { ...download(row.id), ...set };
      db.query(
        "UPDATE youtube_downloads SET status = ?, title = ?, total = ?, done = ?, error = ?, channel_id = ?, finished_at = ? WHERE id = ?",
      ).run(
        next.status,
        next.title,
        next.total,
        next.done,
        next.error,
        next.channel_id,
        next.finished_at,
        row.id,
      );
      changed();
    };
    // Kept from here on: looking the link up can take a while, or fail.
    update({
      status: "running",
      error: "",
      channel_id: row.channel_id ?? expected(row)?.id ?? null,
    });
    const had = brought.get(row.id) ?? new Set();
    brought.set(row.id, had);
    let temp = join(row.root_folder, `.kestrel-youtube-${row.id}`);
    const failures: string[] = [];
    const followed = followedOf(row);
    try {
      const link = parseLink(row.url);
      if (!link) throw new Error("not a YouTube link");
      const { listing, playlist } = followed ?? (await listingOf(link, signal));
      // Where the videos will go, when that show is already there: the download is made on its disk.
      const there = followed
        ? followed.show
        : row.show
          ? showCalled(row.show)
          : (remembered(playlist.id) ??
            (listing.channelId ? channelBy(listing.channelId) : null));
      if (there) {
        update({ channel_id: there.id });
        // A follow waits for its folder, below.
        if (!followed) reachable(there);
        temp = join(there.root_folder, `.kestrel-youtube-${row.id}`);
      }
      // A channel lists its newest first; numbered oldest first, later videos go on at the end.
      const videos = listing.videos.filter((v) => !v.membersOnly);
      if (link.kind === "channel" && !followed) videos.reverse();
      if (!videos.length) throw new Error("there is no video to download here");
      update({
        title: listing.title || listing.channelName,
        total: videos.length,
      });
      let done = 0;
      let refusal: YoutubeRefused | null = null;
      for (const ref of videos) {
        signal.throwIfAborted();
        if (followed) {
          if (follows.wants(followed.id, ref.id) === "now") await pause(signal);
          // All of this may have changed in the pause.
          const held = () =>
            byHand() || deps.albums?.next() || follows.waiting();
          if (held()) return update({ status: "queued" });
          // The video before may have given the show its kids rating.
          const suited = ref.kids
            ? "marked"
            : await suits(channel(followed.show.id), ref.id, signal);
          if (suited === "marked") ref.kids = 1;
          if (held()) return update({ status: "queued" });
          // What is left still waits in the follow, which decides about it anew.
          if (
            follows.obstacle(followed.show) ||
            (suited !== "yes" && suited !== "marked")
          )
            break;
          const wants = follows.wants(followed.id, ref.id);
          if (wants === "later") {
            failures.push(`${ref.title}: it failed before the wait`);
            continue;
          }
          if (!wants) had.add(ref.id);
        }
        try {
          if (!known(ref.id) && !had.has(ref.id)) {
            if (!followed) await pause(signal);
            const before = follows.refusals();
            try {
              await fetchOne(
                ref,
                row,
                listing,
                playlist,
                temp,
                signal,
                followed?.show ?? null,
              );
            } finally {
              downloadedAt = now();
            }
            refusals = 0;
            follows.answered(before);
            had.add(ref.id);
          }
          // Also one that a second copy of is there.
          if (followed) follows.settle(ref.id);
          update({ done: ++done });
        } catch (error) {
          signal.throwIfAborted();
          // Asking on for the others would only make YouTube refuse for longer.
          if (error instanceof YoutubeRefused) {
            refusal = error;
            break;
          }
          if (followed) follows.failed(ref.id);
          failures.push(`${ref.title}: ${message(error)}`);
        }
      }
      // Also when every video was there already, and so none was filed.
      const chosen = row.show && playlist.id ? showCalled(row.show) : null;
      if (chosen) remember(playlist.id, chosen);
      if (refusal) throw refusal;
      if (failures.length)
        throw new Error(
          `${failures.length} of ${videos.length} videos failed. ${failures[0]}`,
        );
      if (followed && !done) {
        db.query("DELETE FROM youtube_downloads WHERE id = ?").run(row.id);
        brought.delete(row.id);
        return changed();
      }
      // When they were all there already, maybe in another show than asked for, it is the one that has them.
      const has = had.size
        ? undefined
        : videos.map((v) => showOf(v.id)).find((id) => id !== null);
      update({
        status: "done",
        total: done,
        finished_at: now(),
        ...(has && { channel_id: has }),
      });
      refusals = 0;
      brought.delete(row.id);
    } catch (error) {
      if (signal.aborted) return;
      if (!(error instanceof YoutubeRefused)) return fail(row, message(error));
      // Only follows wait for what a follow was refused, and they do not give up.
      if (followed) {
        follows.refused(error);
        return update({ status: "queued" });
      }
      update({ status: "queued" });
      wasRefused(error);
    } finally {
      rmSync(temp, { recursive: true, force: true });
      // Once for the whole request, not per video.
      if (!waiting() && !follows.waiting()) deps.describeSoon();
    }
  }

  /** Puts off what a person asked for, or gives up on all of it after the last wait. */
  function wasRefused(error: YoutubeRefused): void {
    const wait = refusalWaitsMs[refusals++];
    if (wait !== undefined) {
      waitUntil = now() + wait;
      return changed();
    }
    refusals = 0;
    // The others would only be refused too.
    follows.refused(error, true);
    const why = (again: string) =>
      `YouTube still refuses after several tries. ${again} in a few hours. ${error.advice}`.trim();
    for (const queued of db
      .query<DownloadRow, []>(
        "SELECT * FROM youtube_downloads WHERE status = 'queued' AND videos IS NULL ORDER BY id",
      )
      .all())
      fail(queued, why("Paste the link again"));
    deps.albums?.giveUp(why("Try again"));
  }

  /** One track of an Album, after the pause in which it may have been canceled. */
  async function albumTrack(signal: AbortSignal): Promise<void> {
    await pause(signal);
    const step = deps.albums?.next();
    if (!step) return;
    const before = follows.refusals();
    try {
      await step.run(AbortSignal.any([signal, step.signal]));
      refusals = 0;
      follows.answered(before);
    } catch (error) {
      signal.throwIfAborted();
      if (step.signal.aborted) return;
      if (error instanceof YoutubeRefused) wasRefused(error);
      else step.failed(message(error));
    } finally {
      downloadedAt = now();
    }
  }

  function fail(row: DownloadRow, error: string): void {
    refusals = 0;
    brought.delete(row.id);
    db.query(
      "UPDATE youtube_downloads SET status = 'failed', error = ?, finished_at = ? WHERE id = ?",
    ).run(error, now(), row.id);
    changed();
    history.record({
      kind: "youtube_failed",
      message: `A YouTube download failed: ${error}`,
      reason: row.url,
    });
  }

  /** The folders of the series Root folders that no Series and no channel has, and that hold no Root folder. */
  function folders() {
    // "Title (Year)" or an id tag names a Movie or Series, which Adoption takes in, not a channel.
    const titled = /\((19|20)\d\d\)|[[{](tmdb|tvdb|imdb)(id)?[-=]/i;
    const { movies, series } = deps.roots();
    const filed = recordedPaths(
      db
        .query<{ root_folder: string; folder: string }, []>(
          "SELECT root_folder, folder FROM youtube_channels UNION ALL SELECT root_folder, folder FROM titles WHERE folder IS NOT NULL",
        )
        .all()
        .map((r) => join(r.root_folder, r.folder)),
    );
    const roots = [...movies, ...series];
    const rootsOpened = recordedPaths(roots);
    const held = recordedPaths(
      db
        .query<{ path: string }, []>("SELECT path FROM files")
        .all()
        .map((r) => r.path),
    );
    return series.flatMap((root) => {
      let entries;
      try {
        entries = readdirSync(root, { withFileTypes: true });
      } catch {
        return [];
      }
      return entries
        .filter((d) => {
          const path = join(root, d.name);
          return (
            d.isDirectory() &&
            !/^[.@#]/.test(d.name) &&
            d.name !== "lost+found" &&
            !titled.test(d.name) &&
            !rootsOpened.has(path) &&
            !roots.some((r) => isInside(r, path)) &&
            !filed.has(path)
          );
        })
        .flatMap((d) => {
          const path = join(root, d.name);
          const videos = videoFiles(path);
          // Matching moves every video: a folder with one a Version holds is left alone.
          if (!videos.length || videos.some((v) => held.has(v))) return [];
          return [{ root, name: d.name, path, videos: videos.length }];
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  /** Moves a downloaded file into place, copying when the place is on another disk. */
  function place(from: string, to: string): void {
    try {
      renameSync(from, to);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
      copyFileSync(from, to);
      rmSync(from);
    }
  }

  /** Removes `dir` and what is below it, only where it holds no file. */
  function removeEmpty(dir: string): void {
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true }))
        if (entry.isDirectory()) removeEmpty(join(dir, entry.name));
      rmdirSync(dir);
    } catch {
      // not empty
    }
  }

  /** An NFO that is there keeps what it says but its place and show; otherwise a new one is written. */
  function writeEpisodeNfo(
    path: string,
    episode: Parameters<typeof episodeNfo>[0],
    id: string,
  ): void {
    let old = "";
    try {
      old = readFileSync(path, "utf8");
    } catch {
      // none yet
    }
    const show = episodeNfo(episode, id).match(
      /<showtitle>.*<\/showtitle>/,
    )?.[0];
    writeFileSync(
      path,
      /<season>[^<]*<\/season>/.test(old) &&
        /<episode>[^<]*<\/episode>/.test(old)
        ? dayDates(old)
            .replace(
              /<season>[^<]*<\/season>/,
              `<season>${episode.season}</season>`,
            )
            .replace(
              /<episode>[^<]*<\/episode>/,
              `<episode>${episode.number}</episode>`,
            )
            .replace(/<showtitle>[^<]*<\/showtitle>/, () => show ?? "")
        : episodeNfo(episode, id),
    );
  }

  function askedLink(url: string): Link {
    const link = parseLink(url);
    if (!link)
      throw invalidFields([
        {
          field: "url",
          code: "invalid",
          message: "Paste a YouTube video, playlist or channel link",
        },
      ]);
    return link;
  }

  function askedRoot(rootFolder?: string | null): string {
    const root = pickRootFolder(deps.roots(), "series", rootFolder ?? "");
    if (!root)
      throw invalidFields([
        {
          field: "root_folder",
          code: "invalid",
          message: "Choose one of the series Root folders",
        },
      ]);
    return root;
  }

  const follows = createFollows({
    store,
    history,
    documents: deps.documents,
    now,
    wait,
    disk: deps.disk ?? diskSpace,
    changed,
    kick: deps.kick,
    held: waiting,
    unreachable: (error) => unreachable.test(message(error)),
    lookUp,
    known,
    channel,
    reachable,
    suits,
  });

  /** The ids of a show's videos, those of second copies too. */
  const idsOf = (videos: VideoRow[]) =>
    videos.flatMap((v) => v.youtube_id ?? v.copy_of ?? []);

  /** Stops and removes the downloads of a follow that ends; without it they would fetch the whole list. */
  function endFollow(id: number): void {
    for (const d of db
      .query<{ id: number }, [number]>(
        "SELECT id FROM youtube_downloads WHERE follow_id = ? AND status IN ('queued', 'running')",
      )
      .all(id))
      dropDownload(d.id);
    follows.remove(id);
  }

  function dropDownload(id: number): void {
    if (running?.id === id) running.abort.abort();
    db.query("DELETE FROM youtube_downloads WHERE id = ?").run(id);
    brought.delete(id);
  }

  return {
    add(url: string, rootFolder?: string | null, asked = "") {
      const show = showAsked(asked);
      askedLink(url);
      const root = askedRoot(rootFolder);
      const same = db
        .query<DownloadRow, [string, string]>(
          "SELECT * FROM youtube_downloads WHERE url = ? AND show = ? AND videos IS NULL AND status IN ('queued', 'running')",
        )
        .get(url.trim(), show);
      if (same) return shown(same);
      const { lastInsertRowid } = db
        .query(
          "INSERT INTO youtube_downloads (url, show, root_folder, status, created_at) VALUES (?, ?, ?, 'queued', ?)",
        )
        .run(url.trim(), show, root, now());
      changed();
      deps.kick();
      return shown(download(Number(lastInsertRowid)));
    },

    downloads: () =>
      db
        .query<DownloadRow, []>(
          "SELECT * FROM youtube_downloads ORDER BY id DESC",
        )
        .all()
        .map(shown),

    /** Ends a wait: there are new cookies to ask with. */
    tryNow(): void {
      waitUntil = 0;
      refusals = 0;
      follows.answered();
      changed();
      deps.kick();
    },

    removeDownload(id: number): void {
      const { status, videos } = download(id);
      dropDownload(id);
      // A follow does not bring what was stopped.
      if (status === "queued" || status === "running")
        for (const v of JSON.parse(videos ?? "[]") as Ref[])
          follows.settle(v.id);
      // The next request is not the one that was refused.
      if (
        !db
          .query(
            "SELECT 1 FROM youtube_downloads WHERE videos IS NULL AND status IN ('queued', 'running')",
          )
          .get()
      )
        refusals = 0;
      changed();
    },

    /** One pass of the queue. */
    async run(signal: AbortSignal): Promise<void> {
      for (;;) {
        signal.throwIfAborted();
        if (waiting()) return;
        if (deps.albums?.next()) {
          await albumTrack(signal);
          continue;
        }
        const row =
          byHand() ??
          (follows.waiting()
            ? null
            : db
                .query<DownloadRow, []>(
                  "SELECT * FROM youtube_downloads WHERE status = 'queued' ORDER BY id LIMIT 1",
                )
                .get());
        if (!row) return;
        const abort = new AbortController();
        running = { id: row.id, abort };
        try {
          await runOne(row, AbortSignal.any([signal, abort.signal]));
        } catch (error) {
          // Removed while it ran.
          if (!abort.signal.aborted) throw error;
        } finally {
          running = null;
        }
      }
    },

    follows: follows.list,
    followPass: follows.run,

    /**
     * Follows a channel or playlist: its new videos come by themselves into the show named, else where its downloads
     * go. What is in it now is left, or downloaded as if asked for by hand.
     */
    async follow(
      asked: {
        url: string;
        root_folder?: string | null;
        show?: string;
        existing?: boolean;
      },
      signal: AbortSignal,
    ) {
      const link = askedLink(asked.url);
      const root = askedRoot(asked.root_folder);
      const name = showAsked(asked.show ?? "");
      const follow = await follows.add(link, signal, (listing) => {
        const playlist = link.kind === "playlist" ? link.id : "";
        if (!name && !listing.channelId && !remembered(playlist))
          throw invalidFields([
            {
              field: "show",
              code: "required",
              message:
                "YouTube names no channel for this playlist: name a show",
            },
          ]);
        const c = showFor(
          name,
          playlist,
          { id: listing.channelId, name: listing.channelName },
          root,
        );
        prepareShow(c);
        // A download by hand goes there too.
        if (playlist) remember(playlist, c);
        return c;
      });
      const c = channel(follow.channel_id);
      folderChanged(folderOf(c));
      deps.describeSoon();
      if (asked.existing)
        this.add(
          asked.url,
          c.root_folder,
          link.kind === "playlist" || c.youtube_id === follow.youtube_id
            ? ""
            : c.title,
        );
      return follow;
    },

    unfollow(id: number): void {
      if (!follows.row(id)) throw notFound("no such follow");
      endFollow(id);
      changed();
    },

    channels: () =>
      db
        .query<ChannelRow, []>(
          "SELECT * FROM youtube_channels ORDER BY title COLLATE NOCASE",
        )
        .all()
        .map(summary),

    channel(id: number) {
      const c = channel(id);
      const videos = videosOf(c);
      const seasons = db
        .query<
          { number: number; title: string; playlist_id: string },
          [number]
        >(
          "SELECT number, title, playlist_id FROM youtube_seasons WHERE channel_id = ? ORDER BY number",
        )
        .all(c.id)
        .map((s) => ({
          ...s,
          videos: videos.filter((v) => v.season === s.number),
        }))
        .filter((s) => s.videos.length);
      return { channel: summary(c), seasons };
    },

    /**
     * Gives a show another name: its folder, files and NFOs follow. It stays the same channel's, with its rating and
     * videos.
     */
    rename(id: number, asked: string) {
      const c = channel(id);
      const title = showAsked(asked);
      if (!safeName(title, 70))
        throw invalidFields([
          { field: "title", code: "required", message: "Name the show" },
        ]);
      if (title === c.title) return summary(c);
      const same = showCalled(title);
      if (same && same.id !== id)
        throw conflict(`there is a show called ${same.title} already`);
      if (running)
        throw conflict("a YouTube download is running; try again after it");
      const named = { ...c, title };
      const folder =
        showName(title) === c.folder
          ? c.folder
          : freeFolder(c.root_folder, title, c.youtube_id);
      // Refused under the name it still has.
      present(c);
      const { done } = refile(named, folder, true);
      const queued = db
        .query<DownloadRow, []>("SELECT * FROM youtube_downloads")
        .all()
        .filter((d) => sameName(d.show, c.title));
      for (const d of queued)
        db.query("UPDATE youtube_downloads SET show = ? WHERE id = ?").run(
          title,
          d.id,
        );
      deps.describeSoon();
      history.record({
        kind: "youtube_matched",
        message: `Renamed ${c.title} to ${title}`,
        reason: "renamed in the Library",
        data: { channel_id: id, renamed: done },
      });
      changed();
      return summary(channel(id));
    },

    /** Sets a show's age rating, "" for none; null leaves it to Kestrel again. */
    setRating(id: number, rating: string | null) {
      present(channel(id));
      db.query("UPDATE youtube_channels SET rating = ? WHERE id = ?").run(
        rating,
        id,
      );
      // Choosing writes over what is there; going back to Kestrel's own leaves a rating written by hand.
      rate(channel(id), rating !== null);
      return summary(channel(id));
    },

    removeVideo(id: number): void {
      const v = video(id);
      const c = channel(v.channel_id);
      const folder = reachable(c);
      if (isInside(v.path, folder))
        for (const path of [...sidecars(v.path), v.path])
          rmSync(path, { force: true });
      db.query("DELETE FROM youtube_videos WHERE id = ?").run(id);
      for (const gone of idsOf([v])) follows.deleted(gone);
      rate(c);
      folderChanged(folder);
      history.record({
        kind: "youtube_deleted",
        message: `Deleted ${v.title} from ${c.title}`,
        reason: "deleted from the Library",
      });
    },

    removeChannel(id: number): void {
      const c = channel(id);
      if (running)
        throw conflict("a YouTube download is running; try again after it");
      const folder = reachable(c);
      if (!isInside(folder, c.root_folder))
        throw conflict("the channel's folder is not inside its Root folder");
      // A video put there by hand is not Kestrel's to delete.
      const videos = videosOf(c);
      const own = new Set(videos.map((v) => v.path));
      const others = videoFiles(folder).filter((f) => !own.has(f));
      if (others.length)
        throw conflict(
          `the folder holds ${others.length} videos Kestrel did not file, such as ${basename(others[0]!)}; move them out first`,
        );
      rmSync(folder, { recursive: true, force: true });
      for (const f of follows.list()) if (f.channel_id === id) endFollow(f.id);
      db.query("DELETE FROM youtube_channels WHERE id = ?").run(id);
      for (const gone of idsOf(videos)) follows.deleted(gone);
      folderChanged(folder);
      history.record({
        kind: "youtube_deleted",
        message: `Deleted the channel ${c.title}`,
        reason: "deleted from the Library",
      });
    },

    thumbnail(id: number): string {
      const v = video(id);
      const path = `${v.path.slice(0, -extension(v.path).length)}-thumb.jpg`;
      try {
        if (lstatSync(path).isFile()) return path;
      } catch {
        // gone from disk
      }
      throw notFound("this video has no thumbnail");
    },

    folders,

    async search(query: string, signal?: AbortSignal) {
      const found = await ytdlp.channels(query.slice(0, 100), signal);
      return found.map((c) => ({
        name: c.name,
        url: `https://www.youtube.com/channel/${c.id}`,
      }));
    },

    /**
     * Fills in the descriptions, dates and pictures that channels and their videos lack. One that fails is tried
     * again on a later pass, three times in all.
     */
    async describe(signal: AbortSignal) {
      /** False when YouTube cannot be asked at all, which ends the pass. */
      const attempt = async (
        table: "youtube_channels" | "youtube_videos",
        id: number,
        work: () => Promise<void>,
      ) => {
        const key = `${table} ${id}`;
        if (now() - (failedAt.get(key) ?? -retryAfterMs) < retryAfterMs)
          return true;
        try {
          await work();
        } catch (error) {
          signal.throwIfAborted();
          // A folder that is away says nothing about YouTube: the try does not count.
          if (error instanceof Problem && error.status === 409) return true;
          console.warn(`YouTube details: ${message(error)}`);
          if (
            error instanceof YoutubeRefused ||
            unreachable.test(message(error))
          )
            return false;
          failedAt.set(key, now());
          db.query(
            `UPDATE ${table} SET details = details + 1 WHERE id = ?`,
          ).run(id);
        }
        return true;
      };
      for (const c of db
        .query<ChannelRow, []>("SELECT * FROM youtube_channels ORDER BY id")
        .all()) {
        try {
          mark(c);
        } catch (error) {
          // A folder that is away waits for the next pass.
          if (!(error instanceof Problem))
            console.warn(`YouTube rename of ${c.title}: ${message(error)}`);
        }
      }
      if (waiting()) return;
      const channels = db
        .query<ChannelRow, [number]>(
          "SELECT * FROM youtube_channels WHERE details < ? AND youtube_id NOT LIKE 'show:%' ORDER BY id",
        )
        .all(detailTries);
      // One YouTube does not say about is asked again, three times in all.
      const unasked = db
        .query<{ video: string; kids: number | null }, [number]>(
          "SELECT coalesce(youtube_id, copy_of) AS video, kids FROM youtube_videos WHERE video IS NOT NULL AND (kids IS NULL OR (kids < 0 AND kids > ?)) ORDER BY id",
        )
        .all(-detailTries);
      // Those that could not be had last time go last, so that they do not keep the others waiting.
      const failed = (v: { video: string }) =>
        Number(failedAt.has(`kids ${v.video}`));
      unasked.sort((a, b) => failed(a) - failed(b));
      let refused = 0;
      for (const v of unasked) {
        signal.throwIfAborted();
        const key = `kids ${v.video}`;
        if (now() - (failedAt.get(key) ?? -retryAfterMs) < retryAfterMs)
          continue;
        const kids = await askKids(v.video, signal);
        if (kids === null) {
          failedAt.set(key, now() - retryAfterMs);
          // Three in a row: YouTube cannot be asked just now.
          if (++refused === 3) break;
          continue;
        }
        refused = 0;
        if (kids < 0) failedAt.set(key, now());
        else failedAt.delete(key);
        db.query(
          "UPDATE youtube_videos SET kids = ?1 WHERE youtube_id = ?2 OR copy_of = ?2",
        ).run(kids < 0 ? (v.kids ?? 0) - 1 : kids, v.video);
      }
      for (const c of db
        .query<ChannelRow, []>("SELECT * FROM youtube_channels ORDER BY id")
        .all()) {
        try {
          present(c);
          rate(c);
        } catch (error) {
          if (!(error instanceof Problem))
            console.warn(`YouTube rating of ${c.title}: ${message(error)}`);
        }
      }
      for (const c of channels) {
        signal.throwIfAborted();
        const work = () => describeChannel(c, signal);
        if (!(await attempt("youtube_channels", c.id, work))) return;
      }
      const videos = db
        .query<VideoRow, [number]>(
          "SELECT * FROM youtube_videos WHERE details < ? AND coalesce(youtube_id, copy_of) IS NOT NULL ORDER BY id",
        )
        .all(detailTries);
      for (const v of videos) {
        signal.throwIfAborted();
        const work = () => describeVideo(v, signal);
        if (!(await attempt("youtube_videos", v.id, work))) return;
      }
      // A matched folder has its thumbnails only now.
      for (const c of db
        .query<ChannelRow, []>("SELECT * FROM youtube_channels ORDER BY id")
        .all()
        .filter(custom)) {
        try {
          present(c);
          posterFromVideo(c);
        } catch (error) {
          if (!(error instanceof Problem))
            console.warn(`YouTube poster of ${c.title}: ${message(error)}`);
        }
      }
    },

    /** What a link names, to fill in a request: the show it goes into unless another is chosen. */
    async lookup(url: string, signal: AbortSignal): Promise<{ show: string }> {
      const link = parseLink(url);
      if (!link)
        throw invalidFields([
          {
            field: "url",
            code: "invalid",
            message: "Paste a YouTube video, playlist or channel link",
          },
        ]);
      const playlist =
        link.kind === "playlist"
          ? link.id
          : link.kind === "video"
            ? (link.list ?? "")
            : "";
      const before = remembered(playlist);
      if (before) return { show: before.title };
      const listing =
        link.kind === "channel"
          ? await ytdlp.channel(link.path, 1, signal)
          : (await listingOf(link, signal)).listing;
      return {
        show: channelBy(listing.channelId)?.title ?? listing.channelName,
      };
    },

    /** The path of a channel's poster. */
    poster(id: number): string {
      const path = pictureOf(channel(id), "poster");
      if (!path || !lstatSync(path).isFile())
        throw notFound("the channel has no poster");
      return path;
    },

    /**
     * Ties a folder to a channel, or to the show named. A file known to be one of its videos takes that video's name and the season of its
     * playlist; the others keep their names as titles in season 1. A channel that already has a folder takes the files
     * into it. No file is deleted, and a failure leaves every file where it was.
     */
    async match(path: string, url: string, signal: AbortSignal, asked = "") {
      const show = showAsked(asked);
      const wanted = () => {
        const folder = folders().find((f) => f.path === path);
        if (!folder) throw notFound("that is not a folder that can be matched");
        return folder;
      };
      wanted();
      const link = parseLink(url);
      if (link?.kind !== "channel")
        throw invalidFields([
          {
            field: "url",
            code: "invalid",
            message: "Paste the channel's link",
          },
        ]);
      const listing = await ytdlp.channel(link.path, matchVideos, signal);
      if (!listing.channelId) throw new Error("YouTube named no channel here");
      const playlists = new Map<string, { id: string; title: string }[]>();
      const sizes = new Map<string, number>();
      const videos = [...listing.videos];
      const lists = await ytdlp.playlistsOf(link.path, signal);
      for (const list of lists.slice(0, matchPlaylists)) {
        let inList: Ref[];
        try {
          inList = (await ytdlp.playlist(list.id, signal)).videos;
        } catch {
          signal.throwIfAborted();
          continue; // one list that cannot be read costs its season, not the match
        }
        sizes.set(list.id, inList.length);
        for (const v of inList) {
          playlists.set(v.id, [...(playlists.get(v.id) ?? []), list]);
          if (!videos.some((known) => known.id === v.id)) videos.push(v);
        }
      }

      // From here on nothing waits, so no download or second match gets in between.
      const folder = wanted();
      const found = identify(videoFiles(path), videos);
      // Oldest first, as a download numbers a channel: the listing has the newest first.
      const order = new Map(videos.map((v, i) => [v.id, i]));
      found.sort(
        (a, b) =>
          a.aired.localeCompare(b.aired) ||
          (order.get(b.id) ?? videos.length) -
            (order.get(a.id) ?? videos.length) ||
          a.file.localeCompare(b.file),
      );
      // A video in several playlists goes with the one that holds most of this folder.
      const holds = new Map<string, number>();
      for (const f of found)
        for (const list of playlists.get(f.id) ?? [])
          holds.set(list.id, (holds.get(list.id) ?? 0) + 1);
      // Of two that hold as much, the smaller is the more telling one.
      const nearest = (a: string, b: string) =>
        holds.get(b)! - holds.get(a)! || sizes.get(a)! - sizes.get(b)!;
      const listOf = (id: string) =>
        [...(playlists.get(id) ?? [])].sort((a, b) => nearest(a.id, b.id))[0];
      // The playlist most of the folder is in: asked for again, it goes where the folder went.
      const main = [...holds.keys()]
        .sort(nearest)
        .find((id) => holds.get(id)! * 2 > found.length);
      const done: Move[] = [];
      const nfos: (() => void)[] = [];
      let matched = 0;
      let channelId = 0;
      try {
        db.transaction(() => {
          const c = showFor(
            show,
            "",
            { id: listing.channelId, name: listing.channelName },
            folder.root,
            folder.name,
          );
          if (show && main) remember(main, c);
          channelId = c.id;
          for (const f of found) {
            // A video already filed stays one: this copy keeps its own name.
            const id = f.id && !known(f.id) ? f.id : "";
            const list = f.id ? listOf(f.id) : undefined;
            const season = ensureSeason(
              c,
              list?.id ?? "",
              list?.title ?? looseSeason.title,
            );
            const dir = prepare(c, season);
            const number = takeNumber(c, season);
            const title = f.title;
            const target = join(
              dir,
              episodeStem(c.title, season, number, title, id),
            );
            const moves = movesOf(f.file, target);
            renameAll(moves);
            done.push(...moves);
            const video = moves[0]![1];
            nfos.push(() =>
              writeEpisodeNfo(
                `${target}.nfo`,
                {
                  title,
                  show: c.title,
                  season,
                  number,
                  description: f.description,
                  aired: f.aired,
                },
                id,
              ),
            );
            insertVideo({
              youtube_id: id || null,
              channel_id: c.id,
              season,
              number,
              title,
              path: video,
              size: statSync(video).size,
            });
            if (id) matched++;
            else if (f.id)
              db.query(
                "UPDATE youtube_videos SET copy_of = ?1, kids = (SELECT max(kids) FROM youtube_videos WHERE youtube_id = ?1) WHERE path = ?2",
              ).run(f.id, video);
          }
        })();
      } catch (error) {
        undo(done);
        throw error;
      }
      for (const write of nfos) write();
      removeEmpty(path);
      const c = mark(channel(channelId));
      posterFromVideo(c);
      // Takes Kestrel's own rating away until the new videos are asked about.
      rate(channel(channelId));
      const unmatched = found.length - matched;
      folderChanged(path);
      folderChanged(folderOf(c));
      deps.describeSoon();
      history.record({
        kind: "youtube_matched",
        message: `Matched the folder ${folder.name} to ${c.title}: ${matched} videos known, ${unmatched} kept under their own names`,
        reason: "matched to a YouTube channel",
        data: { channel_id: c.id, renamed: done },
      });
      return { channel: summary(c), matched, unmatched };
    },
  };
}

export type Youtube = ReturnType<typeof createYoutube>;
