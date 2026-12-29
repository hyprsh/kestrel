// YouTube on request: a channel is a show and a playlist is a season, filed under a series Root folder. Channels are
// not Titles: they have no Versions, Profiles or searches.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { conflict, invalidFields, notFound } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import { extension, isInside, stemOf, videoExts } from "../imports/files.ts";
import { seasonFolder } from "../imports/naming.ts";
import { pickRootFolder, type RootFolders } from "../settings/root-folders.ts";
import {
  episodeNfo,
  episodeStem,
  safeName,
  seasonNfo,
  showNfo,
} from "./files.ts";
import { type Link, parseLink } from "./links.ts";
import type { Listing, Ref, YtDlp } from "./ytdlp.ts";

/** How many of a channel's newest videos one request brings. */
export const channelLimit = 50;
/** What the matcher reads of a channel. */
const matchVideos = 5000;
const matchPlaylists = 100;
/** The season of the videos asked for without a playlist. */
const looseSeason = { number: 1, playlist: "", title: "Videos" };

export interface ChannelRow {
  id: number;
  youtube_id: string;
  title: string;
  root_folder: string;
  folder: string;
  added_at: number;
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
}

interface VideoRow {
  id: number;
  youtube_id: string | null;
  channel_id: number;
  season: number;
  number: number;
  title: string;
  path: string;
  size: number;
  added_at: number;
}

export interface YoutubeDeps {
  store: Store;
  history: History;
  ytdlp: YtDlp;
  roots: () => RootFolders;
  folderChanged: (folder: string) => void;
  /** A download was queued, or one of its counts moved. */
  changed?: () => void;
  kick: () => void;
  now?: () => number;
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** A title as two sources would both write it. */
const plain = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

export function createYoutube(deps: YoutubeDeps) {
  const { store, history, ytdlp, folderChanged } = deps;
  const { db } = store;
  const now = deps.now ?? Date.now;
  const changed = () => deps.changed?.();
  let running: { id: number; abort: AbortController } | null = null;
  /** Channels a match or a delete is working in. */
  const busy = new Set<number>();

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
      .query("SELECT 1 FROM youtube_videos WHERE youtube_id = ?")
      .get(youtubeId);

  const folderOf = (c: ChannelRow) => join(c.root_folder, c.folder);
  const videosOf = (c: ChannelRow) =>
    db
      .query<VideoRow, [number]>(
        "SELECT * FROM youtube_videos WHERE channel_id = ? ORDER BY season, number",
      )
      .all(c.id);

  function summary(c: ChannelRow) {
    const counts = db
      .query<{ videos: number; size: number; cover: number | null }, [number]>(
        "SELECT count(*) AS videos, coalesce(sum(size), 0) AS size, max(id) AS cover FROM youtube_videos WHERE channel_id = ?",
      )
      .get(c.id)!;
    return { ...c, ...counts };
  }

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

  /** The channel's row, made when it is new. A channel stays in the Root folder it was first asked into. */
  function ensureChannel(
    youtubeId: string,
    name: string,
    root: string,
    folder?: string,
  ): ChannelRow {
    const found = db
      .query<ChannelRow, [string]>(
        "SELECT * FROM youtube_channels WHERE youtube_id = ?",
      )
      .get(youtubeId);
    if (found) return found;
    const title = name.trim() || youtubeId;
    const clean = safeName(title, 80) || youtubeId;
    const free =
      folder ??
      [clean, `${clean} (YouTube)`].find((f) => !taken(root, f)) ??
      `${clean} [${youtubeId}]`;
    db.query(
      "INSERT INTO youtube_channels (youtube_id, title, root_folder, folder, added_at) VALUES (?, ?, ?, ?, ?)",
    ).run(youtubeId, title, root, free, now());
    return ensureChannel(youtubeId, name, root);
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

  /** The season's folder, with the show's and the season's NFO. */
  function prepare(c: ChannelRow, season: number): string {
    const dir = join(folderOf(c), seasonFolder(season));
    mkdirSync(dir, { recursive: true });
    writeNew(join(folderOf(c), "tvshow.nfo"), showNfo(c.title, c.youtube_id));
    const { title } = db
      .query<{ title: string }, [number, number]>(
        "SELECT title FROM youtube_seasons WHERE channel_id = ? AND number = ?",
      )
      .get(c.id, season)!;
    writeNew(join(dir, "season.nfo"), seasonNfo(title, season));
    return dir;
  }

  function insertVideo(row: Omit<VideoRow, "id" | "added_at">): void {
    db.query(
      "INSERT INTO youtube_videos (youtube_id, channel_id, season, number, title, path, size, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      row.youtube_id,
      row.channel_id,
      row.season,
      row.number,
      row.title,
      row.path,
      row.size,
      now(),
    );
  }

  function lookUp(link: Link, signal: AbortSignal): Promise<Listing> {
    if (link.kind === "channel")
      return ytdlp.channel(link.path, channelLimit, signal);
    if (link.kind === "playlist") return ytdlp.playlist(link.id, signal);
    return ytdlp.video(link.id, signal);
  }

  async function fetchOne(
    ref: Ref,
    row: DownloadRow,
    owner: Listing,
    playlist: { id: string; title: string },
    temp: string,
    signal: AbortSignal,
  ): Promise<void> {
    rmSync(temp, { recursive: true, force: true });
    mkdirSync(temp, { recursive: true });
    const got = await ytdlp.download(ref.id, temp, signal);
    signal.throwIfAborted();
    // A playlist is filed under its owner, whoever made the videos in it.
    const id = owner.channelId || got.channelId;
    if (!id) throw new Error("YouTube named no channel for this video");
    const c = ensureChannel(
      id,
      owner.channelName || got.channelName,
      row.root_folder,
    );
    if (busy.has(c.id)) throw new Error("the channel is being changed");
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
    renameSync(got.video, `${stem}.mp4`);
    if (got.thumbnail) {
      const poster = join(folderOf(c), "poster.jpg");
      if (!existsSync(poster)) copyFileSync(got.thumbnail, poster);
      renameSync(got.thumbnail, `${stem}-thumb.jpg`);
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
    insertVideo({
      youtube_id: ref.id,
      channel_id: c.id,
      season,
      number,
      title: got.title,
      path: `${stem}.mp4`,
      size,
    });
    folderChanged(folderOf(c));
    history.record({
      kind: "youtube_downloaded",
      message: `Downloaded ${got.title} from ${c.title}`,
      reason: "asked for from YouTube",
      data: { channel_id: c.id },
    });
  }

  async function runOne(row: DownloadRow, signal: AbortSignal): Promise<void> {
    const update = (set: Partial<DownloadRow>) => {
      const next = { ...download(row.id), ...set };
      db.query(
        "UPDATE youtube_downloads SET status = ?, title = ?, total = ?, done = ?, error = ? WHERE id = ?",
      ).run(next.status, next.title, next.total, next.done, next.error, row.id);
      changed();
    };
    update({ status: "running", done: 0, error: "" });
    const temp = join(row.root_folder, `.kestrel-youtube-${row.id}`);
    const failures: string[] = [];
    try {
      const link = parseLink(row.url);
      if (!link) throw new Error("not a YouTube link");
      let listing = await lookUp(link, signal);
      let playlist = { id: "", title: "" };
      if (link.kind === "playlist")
        playlist = { id: link.id, title: listing.title };
      if (link.kind === "video" && link.list) {
        const list = await ytdlp.playlist(link.list, signal);
        playlist = { id: link.list, title: list.title };
        listing = { ...list, videos: listing.videos };
      }
      // A channel lists its newest first; numbered oldest first, later videos go on at the end.
      const videos =
        link.kind === "channel"
          ? [...listing.videos].reverse()
          : listing.videos;
      if (!videos.length) throw new Error("there is no video to download here");
      update({
        title: listing.title || listing.channelName,
        total: videos.length,
      });
      let done = 0;
      for (const ref of videos) {
        signal.throwIfAborted();
        try {
          if (!known(ref.id))
            await fetchOne(ref, row, listing, playlist, temp, signal);
          update({ done: ++done });
        } catch (error) {
          signal.throwIfAborted();
          failures.push(`${ref.title}: ${message(error)}`);
        }
      }
      if (failures.length)
        throw new Error(
          failures.length === 1
            ? failures[0]
            : `${failures.length} videos failed. ${failures[0]}`,
        );
      update({ status: "done" });
    } catch (error) {
      if (signal.aborted) return;
      update({ status: "failed", error: message(error) });
      history.record({
        kind: "youtube_failed",
        message: `A YouTube download failed: ${message(error)}`,
        reason: row.url,
      });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }

  /** The folders of the series Root folders that no Series and no channel has. */
  function folders() {
    return deps.roots().series.flatMap((root) => {
      let entries;
      try {
        entries = readdirSync(root, { withFileTypes: true });
      } catch {
        return [];
      }
      return entries
        .filter(
          (d) =>
            d.isDirectory() &&
            !/^[.@#]/.test(d.name) &&
            d.name !== "lost+found" &&
            !db
              .query(
                "SELECT 1 FROM youtube_channels WHERE root_folder = ?1 AND folder = ?2 UNION ALL SELECT 1 FROM titles WHERE root_folder = ?1 AND folder = ?2",
              )
              .get(root, d.name),
        )
        .map((d) => ({
          root,
          name: d.name,
          path: join(root, d.name),
          videos: videoFiles(join(root, d.name)).length,
        }))
        .filter((f) => f.videos > 0)
        .sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  function videoFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...videoFiles(path));
      else if (entry.isFile() && videoExts.has(extension(entry.name)))
        out.push(path);
    }
    return out.sort();
  }

  /** Renames the video and the files named after it, never onto another file. */
  function moveWith(from: string, to: string): void {
    const dir = dirname(from);
    const stem = stemOf(basename(from));
    const beside = readdirSync(dir).filter(
      (n) =>
        n !== basename(from) &&
        (n.startsWith(`${stem}.`) || n.startsWith(`${stem}-thumb.`)),
    );
    const moves = [
      [from, `${to}.${basename(from).slice(stem.length + 1)}`],
      ...beside.map((n) => [join(dir, n), `${to}${n.slice(stem.length)}`]),
    ] as [string, string][];
    for (const [source, target] of moves) {
      if (source !== target && !existsSync(target)) renameSync(source, target);
    }
  }

  return {
    add(url: string, rootFolder?: string | null): DownloadRow {
      if (!parseLink(url))
        throw invalidFields([
          {
            field: "url",
            code: "invalid",
            message: "Paste a YouTube video, playlist or channel link",
          },
        ]);
      const root = pickRootFolder(deps.roots(), "series", rootFolder ?? "");
      if (!root)
        throw invalidFields([
          {
            field: "root_folder",
            code: "invalid",
            message: "Choose one of the series Root folders",
          },
        ]);
      const waiting = db
        .query<DownloadRow, [string]>(
          "SELECT * FROM youtube_downloads WHERE url = ? AND status IN ('queued', 'running')",
        )
        .get(url.trim());
      if (waiting) return waiting;
      const { lastInsertRowid } = db
        .query(
          "INSERT INTO youtube_downloads (url, root_folder, status, created_at) VALUES (?, ?, 'queued', ?)",
        )
        .run(url.trim(), root, now());
      changed();
      deps.kick();
      return download(Number(lastInsertRowid));
    },

    downloads: () =>
      db
        .query<DownloadRow, []>(
          "SELECT * FROM youtube_downloads ORDER BY id DESC LIMIT 200",
        )
        .all(),

    removeDownload(id: number): void {
      download(id);
      if (running?.id === id) running.abort.abort();
      db.query("DELETE FROM youtube_downloads WHERE id = ?").run(id);
      changed();
    },

    /** One pass of the queue. */
    async run(signal: AbortSignal): Promise<void> {
      for (;;) {
        signal.throwIfAborted();
        const row = db
          .query<DownloadRow, []>(
            "SELECT * FROM youtube_downloads WHERE status = 'queued' ORDER BY id LIMIT 1",
          )
          .get();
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
        .query<{ number: number; title: string }, [number]>(
          "SELECT number, title FROM youtube_seasons WHERE channel_id = ? ORDER BY number",
        )
        .all(c.id)
        .map((s) => ({
          ...s,
          videos: videos.filter((v) => v.season === s.number),
        }))
        .filter((s) => s.videos.length);
      return { channel: summary(c), seasons };
    },

    removeVideo(id: number): void {
      const v = video(id);
      const c = channel(v.channel_id);
      if (busy.has(c.id)) throw conflict("the channel is being changed");
      const stem = v.path.slice(0, -extension(v.path).length);
      if (isInside(v.path, folderOf(c)))
        for (const path of [v.path, `${stem}.nfo`, `${stem}-thumb.jpg`])
          rmSync(path, { force: true });
      db.query("DELETE FROM youtube_videos WHERE id = ?").run(id);
      folderChanged(folderOf(c));
      history.record({
        kind: "youtube_deleted",
        message: `Deleted ${v.title} from ${c.title}`,
        reason: "deleted from the Library",
      });
    },

    removeChannel(id: number): void {
      const c = channel(id);
      if (busy.has(c.id) || running)
        throw conflict("a YouTube download is running; try again after it");
      const folder = folderOf(c);
      if (!isInside(folder, c.root_folder))
        throw conflict("the channel's folder is not inside its Root folder");
      rmSync(folder, { recursive: true, force: true });
      db.query("DELETE FROM youtube_channels WHERE id = ?").run(id);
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
     * Ties a folder to a channel. A video whose name holds a video's id, or is a video's title, takes that video's name
     * and the season of its playlist; the others keep their names as titles in season 1. Nothing is deleted.
     */
    async match(path: string, url: string, signal: AbortSignal) {
      const folder = folders().find((f) => f.path === path);
      if (!folder) throw notFound("that is not a folder that can be matched");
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
      const playlists = new Map<string, { id: string; title: string }>();
      const videos = [...listing.videos];
      for (const list of (await ytdlp.playlistsOf(link.path, signal)).slice(
        0,
        matchPlaylists,
      )) {
        for (const v of (await ytdlp.playlist(list.id, signal)).videos) {
          if (!playlists.has(v.id)) playlists.set(v.id, list);
          if (!videos.some((known) => known.id === v.id)) videos.push(v);
        }
      }
      const exists = db
        .query("SELECT 1 FROM youtube_channels WHERE youtube_id = ?")
        .get(listing.channelId);
      if (exists)
        throw conflict("that channel already has a folder in the Library");
      const c = ensureChannel(
        listing.channelId,
        listing.channelName,
        folder.root,
        folder.name,
      );
      busy.add(c.id);
      try {
        let matched = 0;
        let unmatched = 0;
        const used = new Set<string>();
        const files = videoFiles(path).map((file) => {
          const stem = stemOf(basename(file));
          const ref =
            videos.find((v) => !used.has(v.id) && stem.includes(v.id)) ??
            videos.find(
              (v) =>
                !used.has(v.id) &&
                plain(v.title).length > 3 &&
                plain(stem).endsWith(plain(v.title)),
            );
          if (ref) used.add(ref.id);
          return { file, stem, ref };
        });
        // Oldest first, as a download numbers a channel: the listing has the newest first.
        const order = new Map(videos.map((v, i) => [v.id, i]));
        const age = (id?: string) => (id ? order.get(id)! : videos.length);
        files.sort(
          (a, b) =>
            age(b.ref?.id) - age(a.ref?.id) || a.file.localeCompare(b.file),
        );
        for (const { file, stem, ref } of files) {
          const list = ref && playlists.get(ref.id);
          const season = ensureSeason(
            c,
            list?.id ?? "",
            list?.title ?? looseSeason.title,
          );
          const dir = prepare(c, season);
          const number = takeNumber(c, season);
          const title = ref?.title ?? stem;
          const target = join(
            dir,
            episodeStem(c.title, season, number, title, ref?.id ?? ""),
          );
          moveWith(file, target);
          const video = `${target}.${basename(file).slice(stem.length + 1)}`;
          writeNew(
            `${target}.nfo`,
            episodeNfo(
              {
                title,
                show: c.title,
                season,
                number,
                description: "",
                aired: "",
              },
              ref?.id ?? "",
            ),
          );
          insertVideo({
            youtube_id: ref?.id ?? null,
            channel_id: c.id,
            season,
            number,
            title,
            path: video,
            size: statSync(video).size,
          });
          if (ref) matched++;
          else unmatched++;
        }
        folderChanged(folderOf(c));
        history.record({
          kind: "youtube_matched",
          message: `Matched the folder ${folder.name} to ${c.title}: ${matched} videos known, ${unmatched} kept under their own names`,
          reason: "matched to a YouTube channel",
        });
        return { channel: summary(c), matched, unmatched };
      } finally {
        busy.delete(c.id);
      }
    },
  };
}

export type Youtube = ReturnType<typeof createYoutube>;
