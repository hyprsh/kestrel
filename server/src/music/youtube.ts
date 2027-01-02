/**
 * Albums from YouTube Music, for what usenet lacks. A person asks for it, sees what was found and confirms. Only an album
 * the Import would take as a whole can be downloaded. Its Grab is followed like any other, but Kestrel is the download
 * client: it gets one track at a time in the queue of the YouTube downloads, into a hidden folder of the music folder.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ReleaseExpired } from "../acquire/grab.ts";
import { cacheTtlMs } from "../acquire/releases.ts";
import { conflict } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import type { Item } from "../plugins/download-client.ts";
import {
  type ListedAlbum,
  type TrackTags,
  YoutubeRefused,
  type YtDlp,
} from "../youtube/ytdlp.ts";
import type { AlbumFiles } from "./import.ts";
import { searchTexts } from "./match.ts";
import type { Track } from "./musicbrainz.ts";
import { compare, type Compared, type TrackFile } from "./tracks.ts";

/** How many of the albums a search finds are looked at; each costs a few seconds. */
const maxLooked = 5;
/** How many that do not fit are shown. */
const maxShown = 3;
/** As for a search of the indexers: a proxy gives up after 60 s. */
const searchDeadlineMs = 50_000;
/** What YouTube's sound takes up. */
const bytesPerMs = 130_000 / 8 / 1000;
const maxTries = 3;
const folderPrefix = ".kestrel-youtube-album-";
/** Only what `add` names so is ever deleted without a Grab. */
const ownFolder =
  /^\.kestrel-youtube-album-youtube-[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

export interface OnlineAlbum {
  /** The id of its list on YouTube. */
  id: string;
  title: string;
  artist: string;
  /** Whether it is the album, so that it can be downloaded. */
  fits: boolean;
  tracks: Compared["tracks"];
  missing: Track[];
}

interface Held extends OnlineAlbum {
  /** Of one that fits, each track's video and tags, in the album's order. */
  videos: Video[];
}

interface Video {
  id: string;
  lengthMs: number;
  tags: TrackTags;
}

/** What the Grab keeps of it, in `verdict`. */
interface Plan {
  folder: string;
  videos: Video[];
}

interface AlbumRecord {
  id: number;
  mbid: string;
  release_mbid: string;
  artist: string;
  title: string;
  type: string;
  year: number | null;
}

export interface AlbumVideosDeps {
  store: Store;
  history: History;
  roots: () => string[];
  files: Pick<AlbumFiles, "editionFor" | "ready">;
  ytdlp: Pick<YtDlp, "albums" | "album" | "audio">;
  /** Starts the YouTube queue. */
  kick: () => void;
  /** Told when a download moved, so that it is looked at soon. */
  moved: () => void;
  now: () => number;
}

/** One track to download, as the YouTube queue runs it. */
export interface Step {
  signal: AbortSignal;
  run: (signal: AbortSignal) => Promise<void>;
  /** It did not work: it is tried again a few times. */
  failed: (why: string) => void;
}

const sizeOf = (videos: Video[]) =>
  Math.round(videos.reduce((sum, v) => sum + v.lengthMs, 0) * bytesPerMs);

export type AlbumVideos = ReturnType<typeof createAlbumVideos>;

export function createAlbumVideos({
  store: { db },
  history,
  roots,
  files,
  ytdlp,
  kick,
  moved,
  now,
}: AlbumVideosDeps) {
  const held = new Map<number, { at: number; items: Held[] }>();
  /** Why a download ended, by its job. Lost in a restart, after which it is tried again. */
  const failed = new Map<string, string>();
  const tries = new Map<string, number>();
  /** Removed jobs, whose Grab is gone or ended in a moment. */
  const gone = new Set<string>();
  let running: {
    plan: Plan & { job: string };
    abort: AbortController;
    done: Promise<void>;
  } | null = null;
  /** YouTube refused the last track, and its queue waits. */
  let refused = false;
  let tidied = false;

  const albumOf = (id: number) =>
    db
      .query<AlbumRecord, [number]>(
        "SELECT id, mbid, release_mbid, artist, title, type, year FROM albums WHERE id = ?",
      )
      .get(id)!;

  const tracksOf = (id: number) =>
    db
      .query<Track, [number]>(
        "SELECT disc, number, title, artist, length_ms AS lengthMs FROM album_tracks WHERE album_id = ? ORDER BY disc, number",
      )
      .all(id);

  /** The downloads that are not over, the oldest first. */
  const active = () =>
    db
      .query<{ job: string; state: string; verdict: string }, []>(
        "SELECT client_job_id AS job, state, verdict FROM grabs WHERE protocol = 'youtube' AND state NOT IN ('imported', 'failed') ORDER BY id",
      )
      .all()
      .map(({ job, state, verdict }) => ({ job, state, ...planIn(verdict) }));

  const planIn = (verdict: string) =>
    (JSON.parse(verdict) as { youtube: Plan }).youtube;

  /** Where the finished tracks are, apart from the one being made. */
  const tracksIn = ({ folder }: Plan) => join(folder, "tracks");
  /** Whether every track came, so that its Import is next. */
  const isWhole = ({ state }: { state: string }) =>
    state !== "sent" && state !== "downloading";
  /** Its music folder can be taken out of Settings while it runs. */
  const isIn = ({ folder }: Plan) =>
    roots().some((root) => resolve(root) === resolve(dirname(folder)));

  const fileOf = (plan: Plan, i: number) =>
    join(tracksIn(plan), `${String(i + 1).padStart(4, "0")}.m4a`);

  /** Deletes what a run left that died after its Grab ended. False if a music folder is not there. */
  function tidy(): boolean {
    const keep = new Set(active().map((plan) => plan.folder));
    for (const root of roots()) {
      let names: string[];
      try {
        names = readdirSync(root);
      } catch {
        return false;
      }
      for (const name of names) {
        const folder = join(root, name);
        if (ownFolder.test(name) && !keep.has(folder))
          try {
            rmSync(folder, { recursive: true, force: true });
          } catch (error) {
            // The queue is shared: what cannot be deleted must not stop the videos.
            console.warn(`deleting ${folder} failed:`, error);
          }
      }
    }
    return true;
  }

  /** Whether an album on YouTube is this one. `others`: also as another edition than the one Kestrel holds. */
  async function judge(
    album: AlbumRecord,
    found: ListedAlbum,
    others: boolean,
    signal: AbortSignal,
  ): Promise<Held> {
    const numbered = found.tracks.map((t, i): TrackFile => ({
      path: String(i + 1),
      lengthMs: t.lengthMs,
      disc: null,
      number: i + 1,
      title: t.title,
    }));
    const compared = compare(numbered, tracksOf(album.id));
    const edition = await files.editionFor(album, numbered, others, signal);
    const base = {
      id: found.list,
      title: found.title,
      artist: found.artist,
    };
    if (typeof edition === "string")
      return { ...base, ...compared, fits: false, videos: [] };
    const discs = Math.max(...edition.tracks.map((t) => t.disc));
    return {
      ...base,
      fits: true,
      tracks: found.tracks.map(({ title, lengthMs }) => ({
        title,
        lengthMs,
        problem: null,
        expectedMs: null,
      })),
      missing: [],
      videos: edition.tracks.map((track, i) => {
        const { id, lengthMs } = found.tracks[edition.files[i]!.number! - 1]!;
        return {
          id,
          lengthMs,
          tags: {
            title: track.title,
            artist: track.artist,
            album: album.title,
            albumArtist: album.artist,
            year: album.year,
            track: track.number,
            tracks: edition.tracks.filter((t) => t.disc === track.disc).length,
            disc: track.disc,
            discs,
          },
        };
      }),
    };
  }

  function start(video: Video, plan: Plan & { job: string }, i: number): Step {
    const abort = new AbortController();
    return {
      signal: abort.signal,
      async run(signal) {
        const done = Promise.withResolvers<void>();
        running = { plan, abort, done: done.promise };
        const work = join(plan.folder, "work");
        refused = false;
        try {
          // Not with the folders above, which are gone with an unmounted disk.
          if (!existsSync(plan.folder)) mkdirSync(plan.folder);
          mkdirSync(tracksIn(plan), { recursive: true });
          rmSync(work, { recursive: true, force: true });
          mkdirSync(work);
          const file = await ytdlp.audio(video.id, work, video.tags, signal);
          signal.throwIfAborted();
          renameSync(file, fileOf(plan, i));
          tries.delete(plan.job);
        } catch (error) {
          refused = error instanceof YoutubeRefused;
          throw error;
        } finally {
          try {
            rmSync(work, { recursive: true, force: true });
          } finally {
            running = null;
            done.resolve();
            moved();
          }
        }
      },
      failed(why) {
        const n = (tries.get(plan.job) ?? 0) + 1;
        tries.set(plan.job, n);
        if (n >= maxTries) failed.set(plan.job, why);
        moved();
      },
    };
  }

  return {
    /** What YouTube Music has of an Album: the first that fits, else the nearest. */
    async find(albumId: number, asker: AbortSignal): Promise<OnlineAlbum[]> {
      const signal = AbortSignal.any([
        asker,
        AbortSignal.timeout(searchDeadlineMs),
      ]);
      const album = albumOf(albumId);
      const tracks = tracksOf(albumId);
      const [text] = searchTexts({ ...album, tracks });
      const items: Held[] = [];
      const keep = (all: Held[]) => {
        held.set(albumId, { at: now(), items: all });
        return all;
      };
      if (!text) return keep([]);
      const ids = (await ytdlp.albums(text, maxLooked, signal)).slice(
        0,
        maxLooked,
      );
      const looked: ListedAlbum[] = [];
      let wrong: unknown = null;
      try {
        for (const id of ids) {
          let found: ListedAlbum;
          try {
            found = await ytdlp.album(id, signal);
          } catch (error) {
            if (signal.aborted || error instanceof YoutubeRefused) throw error;
            // One that cannot be had here says nothing about the next.
            wrong ??= error;
            continue;
          }
          if (!found.list || !found.tracks.length) continue;
          looked.push(found);
          const item = await judge(album, found, false, signal);
          if (item.fits) return keep([item]);
          items.push(item);
        }
        // The others, which MusicBrainz is asked for: one request a second.
        for (const [i, found] of looked.entries()) {
          if (items[i]!.missing.length === tracks.length) continue;
          const item = await judge(album, found, true, signal);
          if (item.fits) return keep([item]);
        }
      } catch (error) {
        asker.throwIfAborted();
        // What was seen until then is an answer too.
        if (!items.length) throw error;
      }
      const near = items
        .filter((i) => i.missing.length * 2 <= tracks.length)
        .sort((a, b) => a.missing.length - b.missing.length)
        .slice(0, maxShown);
      // It may have been the album.
      if (!near.length && wrong) throw wrong;
      return keep(near);
    },

    /** Starts the download of one that `find` showed, and returns its Grab. */
    add(albumId: number, listId: string): number {
      if (!files.ready()) throw conflict("The music folder cannot be reached");
      const found = held.get(albumId);
      const item =
        found && now() - found.at < cacheTtlMs
          ? found.items.find((i) => i.id === listId)
          : undefined;
      if (!item?.fits) throw new ReleaseExpired();
      const album = albumOf(albumId);
      const job = `youtube-${crypto.randomUUID()}`;
      const plan: Plan = {
        folder: join(roots()[0]!, `${folderPrefix}${job}`),
        videos: item.videos,
      };
      const name = `${album.artist} - ${album.title} (YouTube)`;
      const at = now();
      const id = Number(
        db
          .query(
            `INSERT INTO grabs (album_id, protocol, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict,
               client_job_id, state, created_at, updated_at)
             VALUES (?, 'youtube', ?, ?, 'YouTube', ?, ?, 0, '{}', ?, ?, 'sent', ?, ?)`,
          )
          .run(
            albumId,
            item.id,
            name,
            sizeOf(item.videos),
            at,
            JSON.stringify({ by: "by_hand", youtube: plan }),
            job,
            at,
            at,
          ).lastInsertRowid,
      );
      history.record({
        kind: "grab",
        albumId,
        grabId: id,
        message: `Downloading ${album.title} by ${album.artist} from YouTube`,
        reason: "chosen by hand",
        data: { by: "by_hand" },
      });
      held.delete(albumId);
      kick();
      return id;
    },

    forget: (albumId: number) => void held.delete(albumId),

    /** The next track to get; null when nothing waits. */
    next(): Step | null {
      if (!roots().length) return null;
      const plans = active();
      if (!plans.length && tidied) return null;
      // Of an unmounted disk the folder can be left, which must not be filled.
      if (!files.ready()) return null;
      tidied ||= tidy();
      for (const plan of plans) {
        // One that is whole is left to its Import.
        if (isWhole(plan)) continue;
        if (gone.has(plan.job) || failed.has(plan.job) || !isIn(plan)) continue;
        const i = plan.videos.findIndex((_, n) => !existsSync(fileOf(plan, n)));
        if (i >= 0) return start(plan.videos[i]!, plan, i);
      }
      return null;
    },

    /** YouTube refused too often: none of them can be had now. */
    giveUp(why: string): void {
      for (const { job } of active()) failed.set(job, why);
      moved();
    },

    /** These downloads as a download client would list them. */
    list(): Item[] {
      const on = roots().length > 0;
      return active()
        .filter((plan) => !gone.has(plan.job))
        .map((plan) => {
          const left = plan.videos.filter(
            (_, i) => !existsSync(fileOf(plan, i)),
          );
          const why = !on
            ? "Music was switched off"
            : !left.length
              ? undefined
              : !isIn(plan)
                ? "Its music folder was taken out of Settings"
                : isWhole(plan) && files.ready()
                  ? "Some of its downloaded tracks are gone"
                  : failed.get(plan.job);
          const phase =
            why !== undefined
              ? "failed"
              : !left.length
                ? "completed"
                : !refused &&
                    (left.length < plan.videos.length ||
                      running?.plan.job === plan.job)
                  ? "downloading"
                  : "queued";
          return {
            clientId: plan.job,
            name: "",
            category: "",
            phase,
            failure: phase === "failed" ? "other" : null,
            bytesTotal: sizeOf(plan.videos),
            bytesLeft: sizeOf(left),
            etaMs: 0,
            bytesPerSecond: 0,
            // Without all of them it could pass for a shorter edition.
            outputPath: left.length ? "" : tracksIn(plan),
            canRemove: true,
            message: why ?? "",
          };
        });
    },

    /** Stops a download and deletes what it left. */
    async remove(job: string): Promise<void> {
      const grab = db
        .query<{ verdict: string }, [string]>(
          "SELECT verdict FROM grabs WHERE protocol = 'youtube' AND client_job_id = ?",
        )
        .get(job);
      if (!grab) return;
      const left = new Set(active().map((plan) => plan.job));
      for (const old of gone) if (!left.has(old)) gone.delete(old);
      gone.add(job);
      try {
        if (running?.plan.job === job) {
          running.abort.abort();
          await running.done;
        }
        rmSync(planIn(grab.verdict).folder, { recursive: true, force: true });
      } catch (error) {
        gone.delete(job);
        throw error;
      }
      failed.delete(job);
      tries.delete(job);
    },

    /** Music may have been switched off, or a folder taken out: what runs there is stopped, and the download poll ends it. */
    check(): void {
      if (running && !isIn(running.plan)) running.abort.abort();
      if (active().some((plan) => !isIn(plan))) moved();
    },
  };
}
