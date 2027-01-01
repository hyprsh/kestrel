// Activity's pipeline: which stage each Grab and YouTube download is in, from the queue, GET /grabs, the Blocklist and the
// YouTube downloads.
import type { listBlocklist } from "@contract/acquire.ts";
import type { Reply } from "@contract/route.ts";
import type { GrabEntry } from "../api/activity";
import type { TitleRow } from "../api/queries";
import { albumName, type QueueItem } from "../api/queue";
import type { Download } from "../api/youtube";

import { phases } from "../grabs/phase";

export type BlocklistEntry = Reply<typeof listBlocklist>["items"][number];

/** The stages in pipeline order; `stage:` takes these names. */
export const stages = [
  "searching",
  "queued",
  "downloading",
  "processing",
  "importing",
  "stalled",
  "done",
  "failed",
] as const;
export type Stage = (typeof stages)[number];

export const stageLabel: Record<Stage, string> = {
  searching: "Searching",
  queued: "Queued",
  downloading: "Downloading",
  processing: "Post-processing",
  importing: "Importing",
  stalled: "Stalled",
  done: "Done",
  failed: "Failed",
};

/** A row of the list: an active Grab, a stalled or finished one, a Release blocklisted without a Grab left, or a YouTube download. */
export type Entry =
  | { type: "active"; key: string; stage: Stage; item: QueueItem }
  | { type: "grab"; key: string; stage: Stage; grab: GrabEntry }
  | {
      type: "blocked";
      key: string;
      stage: Stage;
      entry: BlocklistEntry;
      title?: TitleRow;
    }
  | { type: "youtube"; key: string; stage: Stage; download: Download };

const youtubeStage: Record<Download["status"], Stage> = {
  queued: "queued",
  running: "downloading",
  done: "done",
  failed: "failed",
};

/** When a YouTube download ended; one from before that was kept has only the time it was asked for. */
export const downloadEnd = (d: Download) => d.finished_at ?? d.created_at;

/**
 * Every row in stage order: active Grabs as the queue lists them (oldest first), stalled
 * Imports, then Done and Failed newest first. Failed also holds the Blocklist entries no Grab is
 * left for, such as a Release canceled and blocklisted. YouTube downloads come in whole, like the Blocklist. `reach` is the time the loaded Done and
 * Failed pages go back to while older ones are still to load (null when they are all loaded):
 * such an entry waits until the list reaches it, so the rows stay in order as pages come in.
 */
export function entriesOf(
  queue: readonly QueueItem[],
  stalled: readonly GrabEntry[],
  finished: readonly GrabEntry[],
  blocked: readonly BlocklistEntry[],
  titles: readonly TitleRow[],
  youtube: readonly Download[],
  reach: number | null,
): Entry[] {
  const videos = youtube.map((download) => ({
    type: "youtube" as const,
    key: `y${download.id}`,
    stage: youtubeStage[download.status],
    download,
    at: downloadEnd(download),
  }));
  const isEnded = (e: { stage: Stage }) =>
    e.stage === "done" || e.stage === "failed";
  const reached = (at: string) => reach === null || Date.parse(at) >= reach;
  const active: Entry[] = queue.map((item) => ({
    type: "active",
    key: `g${item.grab_id}`,
    stage: phases[item.phase].stage,
    item,
  }));
  const held: Entry[] = stalled.map((grab) => ({
    type: "grab",
    key: `g${grab.grab_id}`,
    stage: "stalled",
    grab,
  }));
  const ended: (Entry & { at: string })[] = [
    ...finished.map((grab) => ({
      type: "grab" as const,
      key: `g${grab.grab_id}`,
      stage:
        grab.state === "imported" ? ("done" as const) : ("failed" as const),
      grab,
      at: grab.updated_at,
    })),
    ...blocked
      .filter((b) => b.grab_id === null && reached(b.created_at))
      .map((entry) => ({
        type: "blocked" as const,
        key: `b${entry.id}`,
        stage: "failed" as const,
        entry,
        title: titles.find((t) => t.id === entry.title_id),
        at: entry.created_at,
      })),
    ...videos.filter((v) => isEnded(v) && reached(v.at)),
  ];
  // Newest first by the minute the row shows, then by key (the Grab's id, numerically), so rows that ended in the same
  // minute keep one order however the pages arrive.
  const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
  ended.sort(
    (a, b) =>
      minute(b.at) - minute(a.at) ||
      a.key.localeCompare(b.key, undefined, { numeric: true }),
  );
  // The list is newest first; what waits or runs is oldest first, as the queue is.
  const going = videos.filter((v) => !isEnded(v)).reverse();
  return [...active, ...going, ...held, ...ended];
}

/** What the filters look at: the Grab's id, the Title's kind and the Slot, when known, and the words to match. */
export function facetsOf(e: Entry): {
  grab: number | null;
  kind: string | null;
  slot: string | null;
  text: string[];
} {
  switch (e.type) {
    case "active":
      return {
        grab: e.item.grab_id,
        kind: e.item.kind,
        slot: e.item.slot,
        text: [e.item.title, e.item.release_name, e.item.indexer],
      };
    case "grab":
      return {
        grab: e.grab.grab_id,
        kind: e.grab.kind,
        slot: e.grab.slot,
        text: [e.grab.title, e.grab.release_name, e.grab.indexer],
      };
    case "blocked":
      return {
        grab: e.entry.grab_id,
        kind: e.entry.album ? "music" : (e.title?.kind ?? null),
        slot: null,
        text: [
          e.entry.album ? albumName(e.entry.album) : (e.title?.title ?? ""),
          e.entry.release_name,
          e.entry.reason,
        ],
      };
    case "youtube":
      return {
        grab: null,
        kind: "youtube",
        slot: null,
        text: [e.download.title, e.download.url],
      };
  }
}
