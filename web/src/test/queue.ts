import { cancelGrab, listQueue } from "@contract/acquire.ts";
import type { Reply } from "@contract/route.ts";
import type { QueueItem } from "../api/queue";
import { expandCodes } from "../library/cellDetail";
import { server } from "./server";
import { on } from "./v2";

export type { QueueItem };

/** An active Grab of the Movie Paddington (Title 5), three quarters downloaded. */
export const queueItem = (over: Partial<QueueItem> = {}): QueueItem => ({
  grab_id: 1,
  album: null,
  title_id: 5,
  has_poster: false,
  version_id: 11,
  title: "Paddington",
  year: 2014,
  kind: "movie",
  slot: "hd",
  episodes: [],
  episode_ids: [],
  release_name: "Paddington.2014.1080p.BluRay.x264-GRP",
  indexer: "NZBgeek",
  from_youtube: false,
  size: 8000,
  score: 1450,
  phase: "downloading",
  phase_since: "2026-10-18T09:30:00Z",
  grabbed_at: "2026-10-18T09:00:00Z",
  bytes_total: 8000,
  bytes_left: 2000,
  bytes_per_second: 0,
  eta: 125,
  is_upgrade: false,
  score_delta: null,
  stuck: null,
  checking: null,
  ...over,
});

type Raw = Reply<typeof listQueue>["items"][number];

type Grab = Raw["grab"];
type Flat = Pick<QueueItem, "grab_id" | "slot" | "episodes" | "episode_ids"> &
  Omit<
    Grab,
    | "id"
    | "resolution"
    | "episodes"
    | "state"
    | "failure"
    | "failure_message"
    | "blocklist_reason"
    | "overridden"
    | "updated_at"
    | "album"
  > & { album?: Grab["album"] };

/** The server's shape of a fixture Grab, which the tests write flat, as the screens read it. */
export const rawGrab = ({
  grab_id,
  slot,
  episodes,
  episode_ids,
  ...grab
}: Flat): Grab => ({
  ...grab,
  id: grab_id,
  size: Math.round(grab.size),
  resolution: slot,
  episodes: expandCodes(episodes).map((code, n) => {
    const [, season, episode] = /S(\d+)E(\d+)/.exec(code)!;
    return {
      id: episode_ids[n] ?? n + 1,
      season: Number(season),
      episode: Number(episode),
    };
  }),
  state: "downloading",
  failure: null,
  failure_message: null,
  album: grab.album ?? null,
  blocklist_reason: null,
  overridden: false,
  updated_at: grab.grabbed_at,
});

export const rawQueueItem = ({
  eta,
  phase,
  phase_since,
  bytes_total,
  bytes_left,
  bytes_per_second,
  stuck,
  checking,
  ...grab
}: QueueItem): Raw => ({
  grab: {
    ...rawGrab(grab),
    state: phase === "importing" ? "importing" : "downloading",
  },
  phase,
  phase_since,
  bytes_total,
  bytes_left,
  bytes_per_second: bytes_per_second ?? 0,
  eta: eta === null ? null : new Date(Date.now() + eta * 1000).toISOString(),
  stuck,
  checking,
});

/** What GET /queue answers: the downloads of `fakeQueue` and the stalled Imports of `fakeGrabs`. The setup empties it. */
export const queueServed = {
  items: () => [] as QueueItem[],
  stalled: () => [] as Reply<typeof listQueue>["stalled"],
};

export const serveQueue = () =>
  on(listQueue, ({ response }) =>
    response(200).json({
      items: queueServed.items().map(rawQueueItem),
      stalled: queueServed.stalled(),
    }),
  );

export function resetQueue() {
  queueServed.items = () => [];
  queueServed.stalled = () => [];
}

/** GET /queue serving `items`, and POST /grabs/{id}/cancel taking a Grab off it and recording the request. */
export function fakeQueue(items: QueueItem[]) {
  const state = { items, cancels: [] as { id: string; body: unknown }[] };
  queueServed.items = () => state.items;
  server.use(
    serveQueue(),
    on(cancelGrab, async ({ params, request, response }) => {
      state.cancels.push({
        id: String(params.id),
        body: await request.clone().json(),
      });
      state.items = state.items.filter(
        (i) => String(i.grab_id) !== String(params.id),
      );
      return response(204).empty();
    }),
  );
  return state;
}

/** A Grab in the queue for a Title's Version, `pct` per cent downloaded. */
export const grab = (
  titleId: number,
  slot: "hd" | "uhd",
  pct: number,
): QueueItem => ({
  album: null,
  grab_id: titleId * 100,
  bytes_per_second: 0,
  title_id: titleId,
  has_poster: false,
  version_id: titleId * 10,
  title: "",
  year: null,
  kind: "movie",
  slot,
  episodes: [],
  episode_ids: [],
  release_name: "Some.Film.2014.1080p-GRP",
  indexer: "Fake",
  from_youtube: false,
  size: 100,
  score: 0,
  phase: "downloading",
  phase_since: "2026-10-17T12:00:00Z",
  grabbed_at: "2026-10-17T12:00:00Z",
  bytes_total: 100,
  bytes_left: 100 - pct,
  eta: null,
  is_upgrade: false,
  score_delta: null,
  stuck: null,
  checking: null,
});
