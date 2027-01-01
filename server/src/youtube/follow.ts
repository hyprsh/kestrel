// Following a channel or playlist: what was seen in it is remembered, and what is new is queued as a download.
import { conflict, invalidFields } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import { humanBytes, lowDiskFloor, type Space } from "../health/disk.ts";
import type { History } from "../history/history.ts";
import type { Documents } from "../settings/documents.ts";
import { channelUrl, type Link, playlistUrl } from "./links.ts";
import { type Listing, type Ref, YoutubeRefused } from "./ytdlp.ts";
import type { ChannelRow } from "./youtube.ts";

const minute = 60_000;
const hour = 60 * minute;
/** How often a list is looked at. */
export const checkEveryMs = 12 * hour;
/** Added to it, so that the household does not ask at the same minute every day. */
const spreadMs = 30 * minute;
/** Lists due this soon are looked at along: a video in two of them goes to the playlist only if both are known. */
const togetherMs = 2 * hour;
/** The next look after YouTube could not be reached. */
const retryMs = hour;
/** A new video waits this long: YouTube has 1080p only some hours after the upload. */
const ripeMs = 6 * hour;
/** The wait between two checks, between these two. */
const pauseMs = { least: 5_000, most: 10_000 };
const tries = 3;
/** One download's videos, so that a long list looks at the disk again on its way. */
const batch = 50;
/**
 * The waits after YouTube refused, one after the other: the first are a download's own. Where that one gives up, a
 * follow waits on, for longer.
 */
const refusalWaitsMs = [
  5 * minute,
  15 * minute,
  hour,
  12 * hour,
  24 * hour,
  48 * hour,
];
/** The first of the long ones, which the Log tells of. */
const longWait = 3;
const waitKey = "youtube_follow_wait";

export interface FollowRow {
  id: number;
  kind: "channel" | "playlist";
  youtube_id: string;
  title: string;
  channel_id: number;
  checked_at: number;
  next_check_at: number;
  error: string;
}

/** What is stored of a video when a list shows it. */
type State = "seen" | "waiting" | "closed";

interface FollowVideo extends Ref {
  tries: number;
  next_try_at: number;
}

/** What following needs of the downloads it is part of. */
interface Core {
  store: Store;
  history: History;
  documents: Documents;
  now: () => number;
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
  disk: (path: string) => Space;
  changed: () => void;
  kick: () => void;
  /** Whether the downloads asked for by hand wait because YouTube refused one. */
  held: () => boolean;
  /** Whether an error says YouTube cannot be reached. */
  unreachable: (error: unknown) => boolean;
  lookUp: (link: Link, signal: AbortSignal) => Promise<Listing>;
  known: (youtubeId: string) => boolean;
  channel: (id: number) => ChannelRow;
  reachable: (c: ChannelRow) => string;
  /** Whether a show takes a video: "marked" when it has to be "made for kids" and is, "later" when that cannot be told now. */
  suits: (
    c: ChannelRow,
    youtubeId: string,
    signal: AbortSignal,
  ) => Promise<"yes" | "marked" | "no" | "later" | "unmarked">;
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const between = ({ least, most }: typeof pauseMs) =>
  least + Math.random() * (most - least);

export function createFollows(core: Core) {
  const { history, documents, now } = core;
  const { db } = core.store;

  const row = (id: number) =>
    db
      .query<FollowRow, [number]>("SELECT * FROM youtube_follows WHERE id = ?")
      .get(id);
  /** Playlists first: a video that is in a followed channel too belongs to its playlist's season. */
  const all = () =>
    db
      .query<FollowRow, []>(
        "SELECT * FROM youtube_follows ORDER BY kind = 'channel', id",
      )
      .all();

  // Apart from the wait of what was asked for by hand, which a refused follow does not hold up. Stored, so that a
  // restart does not ask sooner.
  const refusal = () =>
    documents.get<{ count: number; until: number; reason: string }>(
      waitKey,
    ) ?? { count: 0, until: 0, reason: "" };
  const waitUntil = () => refusal().until;
  const waiting = () => now() < waitUntil();

  /** Refusals in this run of the server, also those that began no wait. */
  let heard = 0;

  /** `long` skips the short waits, which a download asked for by hand has been through. */
  function refused(error: YoutubeRefused, long = false): void {
    heard++;
    // One wait is enough for what was refused at the same time, and a long one is not made longer.
    if (!all().length || (waiting() && (!long || refusal().count > longWait)))
      return;
    const before = refusal().count;
    const count = long ? Math.max(before, longWait) : before;
    const until =
      now() + refusalWaitsMs[Math.min(count, refusalWaitsMs.length - 1)]!;
    documents.put(waitKey, {
      count: count + 1,
      until,
      reason: error.message,
    });
    if (before <= longWait && count >= longWait)
      history.record({
        kind: "youtube_failed",
        message: `The followed YouTube channels and playlists wait: ${error.message}`,
        reason: "Kestrel asks again by itself, after 12 to 48 hours",
      });
    core.changed();
  }

  /**
   * YouTube answered this server: the next refusal starts with the short wait again. Not when it refused something
   * else since there were `before` refusals, when the answer was asked for.
   */
  function answered(before = heard): void {
    if (refusal().count && heard === before)
      documents.put(waitKey, { count: 0, until: 0, reason: "" });
  }

  const waitingVideos = (f: FollowRow) =>
    db
      .query<FollowVideo, [number]>(
        "SELECT youtube_id AS id, title, tries, next_try_at FROM youtube_follow_videos WHERE follow_id = ? AND state = 'waiting' ORDER BY id",
      )
      .all(f.id);

  /** Nothing is left to do about a video: it is in the Library, or was stopped. */
  const settle = (youtubeId: string) =>
    db
      .query(
        "UPDATE youtube_follow_videos SET state = 'seen' WHERE youtube_id = ? AND state IN ('waiting', 'failed', 'skipped', 'closed')",
      )
      .run(youtubeId);

  /** A try at a video failed: the next one is at the next check, and the third was the last. */
  const failed = (youtubeId: string) =>
    db
      .query(
        "UPDATE youtube_follow_videos SET tries = tries + 1, next_try_at = ?, state = CASE WHEN tries + 1 < ? THEN 'waiting' ELSE 'failed' END WHERE youtube_id = ? AND state = 'waiting'",
      )
      .run(now() + checkEveryMs, tries, youtubeId);

  /** Why nothing can be filed in a show now, "" when it can. */
  function obstacle(c: ChannelRow): string {
    try {
      core.reachable(c);
      const { free, total } = core.disk(c.root_folder);
      const floor = lowDiskFloor(total);
      return free < floor
        ? `New videos wait until ${humanBytes(floor)} are free in ${c.root_folder}`
        : "";
    } catch (error) {
      return message(error);
    }
  }

  function view(f: FollowRow) {
    const counts = db
      .query<{ waiting: number; failed: number; skipped: number }, [number]>(
        "SELECT coalesce(sum(state = 'waiting'), 0) AS waiting, coalesce(sum(state = 'failed'), 0) AS failed, coalesce(sum(state = 'skipped'), 0) AS skipped FROM youtube_follow_videos WHERE follow_id = ?",
      )
      .get(f.id)!;
    const { until, reason } = refusal();
    const held = now() < until;
    return {
      ...f,
      ...counts,
      next_check_at: held ? Math.max(until, f.next_check_at) : f.next_check_at,
      error: held
        ? reason
        : (counts.waiting && obstacle(core.channel(f.channel_id))) || f.error,
    };
  }

  const linkOf = (f: FollowRow): Link =>
    f.kind === "playlist"
      ? { kind: "playlist", id: f.youtube_id }
      : { kind: "channel", path: `channel/${f.youtube_id}` };

  const deleted = (youtubeId: string) =>
    !!db
      .query("SELECT 1 FROM youtube_deleted WHERE youtube_id = ?")
      .get(youtubeId);

  // A playlist may hold a video twice.
  const meet = (f: FollowRow, v: Ref, state: State) =>
    db
      .query(
        "INSERT INTO youtube_follow_videos (follow_id, youtube_id, title, state, next_try_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (follow_id, youtube_id) DO UPDATE SET title = excluded.title, state = excluded.state, next_try_at = excluded.next_try_at",
      )
      .run(f.id, v.id, v.title, state, now() + ripeMs);

  /** Tells what is new in a list from what was there. */
  function compare(f: FollowRow, listing: Listing): void {
    const before = new Map(
      db
        .query<{ youtube_id: string; state: string }, [number]>(
          "SELECT youtube_id, state FROM youtube_follow_videos WHERE follow_id = ?",
        )
        .all(f.id)
        .map((v) => [v.youtube_id, v.state]),
    );
    const { videos } = listing;
    // A channel's list has its newest 50, newest first. When one of them is deleted on YouTube an old one moves up
    // into it at the end, and is not new.
    const oldest =
      f.kind === "channel" ? videos.findLastIndex((v) => before.has(v.id)) : -1;
    const met = videos.flatMap((v, i): { v: Ref; state: State }[] => {
      const state = before.get(v.id);
      // Nothing changes for one met before, but that it is not for members only any more.
      if (state && (state !== "closed" || v.membersOnly)) return [];
      if (core.known(v.id) || deleted(v.id)) return [{ v, state: "seen" }];
      if (v.membersOnly) return [{ v, state: "closed" }];
      const fresh = state === "closed" || oldest < 0 || i < oldest;
      return [{ v, state: fresh ? "waiting" : "seen" }];
    });
    // Oldest first, as a download numbers a channel.
    if (f.kind === "channel") met.reverse();
    db.transaction(() => {
      for (const { v, state } of met) meet(f, v, state);
      db.query(
        "UPDATE youtube_follows SET title = ?, checked_at = ? WHERE id = ?",
      ).run(listing.title || listing.channelName || f.title, now(), f.id);
    })();
  }

  /** Looks at the lists that are due. */
  async function check(signal: AbortSignal): Promise<void> {
    const due = all().filter((f) => f.next_check_at <= now() + togetherMs);
    if (!due.some((f) => f.next_check_at <= now())) return;
    const refusals = heard;
    const next = now() + checkEveryMs + Math.random() * spreadMs;
    for (const [i, f] of due.entries()) {
      if (i) await core.wait(between(pauseMs), signal);
      signal.throwIfAborted();
      if (core.held() || waiting()) return;
      let error = "";
      let at = next;
      try {
        const listing = await core.lookUp(linkOf(f), signal);
        signal.throwIfAborted();
        // Unfollowed while YouTube was asked.
        if (!row(f.id)) continue;
        compare(f, listing);
      } catch (thrown) {
        signal.throwIfAborted();
        if (thrown instanceof YoutubeRefused) return refused(thrown);
        error = message(thrown);
        if (core.unreachable(thrown)) at = now() + retryMs;
      }
      db.query(
        "UPDATE youtube_follows SET next_check_at = ?, error = ? WHERE id = ?",
      ).run(at, error, f.id);
      core.changed();
    }
    // While a download is refused, a list that can still be had does not say that is over.
    if (!db.query(`SELECT 1 FROM youtube_downloads WHERE ${active}`).get())
      answered(refusals);
  }

  /** The downloads of follows that wait or run. */
  const active = "videos IS NOT NULL AND status IN ('queued', 'running')";

  /** Queues the new videos that are due. */
  async function queue(signal: AbortSignal): Promise<void> {
    // One that waits in a playlist is left to it.
    const taken = new Set<string>();
    for (const f of all()) {
      const mine = waitingVideos(f).filter((v) => !taken.has(v.id));
      for (const v of mine) taken.add(v.id);
      const due = mine.filter((v) => v.next_try_at <= now()).slice(0, batch);
      if (
        !due.length ||
        db
          .query(
            `SELECT 1 FROM youtube_downloads WHERE ${active} AND follow_id = ?`,
          )
          .get(f.id)
      )
        continue;
      if (obstacle(core.channel(f.channel_id))) continue;
      const suiting = new Map<string, { kids?: 1 }>();
      for (const v of due) {
        // Deleted or unfollowed while the one before was asked about.
        if (!row(f.id)) break;
        const suits = await core.suits(
          core.channel(f.channel_id),
          v.id,
          signal,
        );
        signal.throwIfAborted();
        if (waiting()) return;
        if (suits === "yes") suiting.set(v.id, {});
        else if (suits === "marked") suiting.set(v.id, { kids: 1 });
        else if (suits === "no")
          db.query(
            "UPDATE youtube_follow_videos SET state = 'skipped' WHERE follow_id = ? AND youtube_id = ? AND state = 'waiting'",
          ).run(f.id, v.id);
        else if (suits === "unmarked") failed(v.id);
        else {
          // The others could not be told either.
          for (const other of due.filter((d) => !suiting.has(d.id)))
            db.query(
              "UPDATE youtube_follow_videos SET next_try_at = ? WHERE follow_id = ? AND youtube_id = ? AND state = 'waiting'",
            ).run(now() + retryMs, f.id, other.id);
          break;
        }
      }
      // Again from the database: one may have come or been deleted meanwhile.
      const videos = waitingVideos(f)
        .filter((v) => suiting.has(v.id))
        .map(({ id, title }): Ref => ({ id, title, ...suiting.get(id) }));
      core.changed();
      if (!videos.length) continue;
      db.query(
        "INSERT INTO youtube_downloads (url, root_folder, status, title, total, created_at, channel_id, follow_id, videos) VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?)",
      ).run(
        f.kind === "playlist"
          ? playlistUrl(f.youtube_id)
          : channelUrl(`channel/${f.youtube_id}`, "videos"),
        core.channel(f.channel_id).root_folder,
        row(f.id)!.title,
        videos.length,
        now(),
        f.channel_id,
        f.id,
        JSON.stringify(videos),
      );
      core.changed();
      core.kick();
    }
  }

  const followed = (youtubeId: string) =>
    db
      .query<FollowRow, [string]>(
        "SELECT * FROM youtube_follows WHERE youtube_id = ?",
      )
      .get(youtubeId);

  return {
    row,
    waitUntil,
    waiting,
    refusals: () => heard,
    refused,
    answered,
    obstacle,
    settle,
    failed,

    /** What a follow still wants of a video of its download: "now", "later" after a failed try, or nothing. */
    wants(followId: number, youtubeId: string) {
      const v = db
        .query<{ state: string; next_try_at: number }, [number, string]>(
          "SELECT state, next_try_at FROM youtube_follow_videos WHERE follow_id = ? AND youtube_id = ?",
        )
        .get(followId, youtubeId);
      if (v?.state === "failed") return "later";
      if (v?.state !== "waiting") return null;
      return v.next_try_at <= now() ? "now" : "later";
    },

    /** A video deleted in Kestrel is not new to any follow, also to one that begins later. */
    deleted(youtubeId: string): void {
      settle(youtubeId);
      db.query(
        "INSERT INTO youtube_deleted (youtube_id) VALUES (?) ON CONFLICT DO NOTHING",
      ).run(youtubeId);
    },

    list: () => all().map(view),

    /** Follows what a link names, into the show `showOf` finds or makes. What is in it now counts as seen. */
    async add(
      link: Link,
      signal: AbortSignal,
      showOf: (listing: Listing) => ChannelRow,
    ) {
      if (link.kind === "video")
        throw invalidFields([
          {
            field: "url",
            code: "invalid",
            message: "Paste the link of a YouTube channel or playlist",
          },
        ]);
      const fresh = (youtubeId: string) => {
        const same = followed(youtubeId);
        if (same) throw conflict(`${same.title} is followed already`);
      };
      if (link.kind === "playlist") fresh(link.id);
      const listing = await core.lookUp(link, signal);
      const youtubeId = link.kind === "playlist" ? link.id : listing.channelId;
      if (!youtubeId) throw new Error("YouTube named no channel here");
      fresh(youtubeId);
      const { id } = db.transaction(() => {
        const show = showOf(listing);
        const f = db
          .query<
            FollowRow,
            [string, string, string, number, number, number, number]
          >(
            // Looked at with the others, if there are any.
            "INSERT INTO youtube_follows (kind, youtube_id, title, channel_id, checked_at, next_check_at) VALUES (?, ?, ?, ?, ?, coalesce((SELECT min(next_check_at) FROM youtube_follows WHERE next_check_at > ?), ?)) RETURNING *",
          )
          .get(
            link.kind,
            youtubeId,
            listing.title || listing.channelName || show.title,
            show.id,
            now(),
            now(),
            now() + checkEveryMs,
          )!;
        for (const v of listing.videos)
          meet(f, v, v.membersOnly ? "closed" : "seen");
        return f;
      })();
      core.changed();
      return view(row(id)!);
    },

    remove(id: number): void {
      db.query("DELETE FROM youtube_follows WHERE id = ?").run(id);
      core.changed();
    },

    /** One pass: looks at the lists that are due, then queues what is. */
    async run(signal: AbortSignal): Promise<void> {
      if (core.held() || waiting()) return;
      await check(signal);
      if (core.held() || waiting()) return;
      await queue(signal);
    },
  };
}
