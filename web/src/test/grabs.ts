import {
  discardGrab,
  getGrabsSummary,
  getGrabSteps,
  listBlocklist,
  listGrabs,
  listReleases,
  retryImport,
  unblock,
} from "@contract/acquire.ts";
import type { Reply } from "@contract/route.ts";
import type { Release } from "../api/grabs";
import type { GrabEntry } from "../api/activity";
import { queueServed, rawGrab, serveQueue } from "./queue";
import { server } from "./server";
import { on } from "./v2";

type Blocked = Reply<typeof listBlocklist>["items"][number];
type GrabSteps = Reply<typeof getGrabSteps>;

/** A Grab of the Movie Paddington (Title 5) in HD that was imported an hour ago. */
export const grabEntry = (over: Partial<GrabEntry> = {}): GrabEntry => ({
  grab_id: 21,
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
  size: 8 * 1024 ** 3,
  score: 1450,
  is_upgrade: false,
  score_delta: null,
  state: "imported",
  failure: null,
  failure_message: null,
  blocklist_reason: null,
  stalled: null,
  grabbed_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
  updated_at: new Date(Date.now() - 3600_000).toISOString(),
  ...over,
});

/** A Blocklist entry made by "Cancel and Blocklist", so with no Grab left behind. */
export const blockedEntry = (over: Partial<Blocked> = {}): Blocked => ({
  id: 7,
  release_name: "Paddington.2014.1080p.BluRay.x264-BAD",
  indexer_id: 1,
  reason: "canceled and blocklisted",
  size: 1,
  published_at: new Date(Date.now() - 86_400_000).toISOString(),
  created_at: new Date(Date.now() - 600_000).toISOString(),
  title_id: 5,
  title: null,
  album: null,
  grab_id: null,
  ...over,
});

/** Whether a Grab passes the server's `q`, `kind`, `resolution`, `grab`, `day`, `from` and `to` filters (`indexer` is not checked: a Grab has no indexer id). */
function passes(g: GrabEntry, q: URLSearchParams): boolean {
  const words = (q.get("q") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const kinds = q.getAll("kind");
  const slots = q.getAll("resolution");
  const ids = q.getAll("grab");
  const days = q.getAll("day");
  const day = g.updated_at.slice(0, 10);
  return (
    (days.length === 0 || days.includes(day)) &&
    (!q.get("from") || day >= q.get("from")!) &&
    (!q.get("to") || day <= q.get("to")!) &&
    words.every((w) =>
      [g.title, g.release_name, g.indexer].some((h) =>
        h.toLowerCase().includes(w),
      ),
    ) &&
    (kinds.length === 0 || (g.kind !== null && kinds.includes(g.kind))) &&
    (slots.length === 0 || (g.slot !== null && slots.includes(g.slot))) &&
    (ids.length === 0 || ids.includes(String(g.grab_id)))
  );
}

/** The server's shape of a fixture Grab. */
const rawEntry = ({
  state,
  failure,
  failure_message,
  blocklist_reason,
  updated_at,
  stalled: _,
  ...grab
}: GrabEntry) => ({
  ...rawGrab(grab),
  ...{ state, failure, failure_message, blocklist_reason, updated_at },
});

/**
 * GET /grabs answering the Activity screen's reads (finished Grabs a page at a time) from `grabs` by state, filter and
 * `limit`/`cursor` (the cursor is the offset); GET /grabs/summary counting the finished ones; GET /queue's stalled Imports
 * beside `fakeQueue`'s downloads; and GET /blocklist serving `blocked`.
 * Returns the queries the screen sent and the Imports it retried or discarded.
 */
export function fakeGrabs(grabs: GrabEntry[], blocked: Blocked[] = []) {
  const state = {
    grabs,
    queries: [] as URLSearchParams[],
    sent: [] as string[],
  };
  const finished = (q: URLSearchParams) =>
    state.grabs.filter(
      (g) => (g.state === "imported" || g.state === "failed") && passes(g, q),
    );
  queueServed.stalled = () =>
    state.grabs.flatMap((g) =>
      g.stalled ? [{ grab: rawEntry(g), ...g.stalled }] : [],
    );
  server.use(
    on(getGrabsSummary, ({ request, response }) => {
      const list = finished(new URL(request.url).searchParams);
      const times = list.map((g) => g.updated_at).sort();
      return response(200).json({
        imported: list.filter((g) => g.state === "imported").length,
        failed: list.filter((g) => g.state === "failed").length,
        oldest: times[0] ?? null,
      });
    }),
    on(listGrabs, ({ request, response }) => {
      const q = new URL(request.url).searchParams;
      state.queries.push(q);
      const states = q.getAll("state");
      const all = state.grabs.filter(
        (g) =>
          (states.length === 0 || states.includes(g.state)) && passes(g, q),
      );
      const from = Number(q.get("cursor") ?? 0);
      const limit = Number(q.get("limit") ?? 100);
      const items = all.slice(from, from + limit).map(rawEntry);
      return response(200).json({
        items,
        next_cursor: from + limit < all.length ? String(from + limit) : null,
      });
    }),
    serveQueue(),
    on(
      retryImport,
      ({ params, response }) => (
        state.sent.push(`retry ${params.id}`),
        response(204).empty()
      ),
    ),
    on(
      discardGrab,
      ({ params, response }) => (
        state.sent.push(`discard ${params.id}`),
        response(204).empty()
      ),
    ),
    on(listBlocklist, ({ response }) => response(200).json({ items: blocked })),
  );
  return state;
}

/** What happened to a Grab, grabbed by the search pass an hour and a half ago and imported a minute ago, with its Movie file. */
export const stepsOf = (over: Partial<GrabSteps> = {}): GrabSteps => ({
  grab_id: 21,
  grabbed_at: new Date(Date.now() - 90 * 60_000).toISOString(),
  grabbed_by: "by_search",
  download_started_at: new Date(Date.now() - 85 * 60_000).toISOString(),
  download_finished_at: new Date(Date.now() - 75 * 60_000).toISOString(),
  ended_at: new Date(Date.now() - 60_000).toISOString(),
  files: [
    {
      episode: null,
      path: "/media/movies/Paddington (2014)/Paddington (2014) - [Bluray-1080p].mkv",
    },
  ],
  formats: [{ id: "remux", name: "Remux Tier 01", score: 1600 }],
  quality: "Bluray-1080p",
  video_codec: "H.264",
  hdr: null,
  audio_codec: "DTS-HD MA",
  audio_channels: "5.1",
  release_group: "GRP",
  blocklist_id: null,
  blocklisted_at: null,
  still_wanted: false,
  why: null,
  replaced: null,
  ...over,
});

/** GET /grabs/{id}/steps answering from `steps` by Grab id, and DELETE /blocklist/{id} recording the ids removed. */
export function fakeSteps(steps: GrabSteps[]) {
  const state = { asked: [] as number[], unblocked: [] as number[] };
  server.use(
    on(getGrabSteps, ({ params, response }) => {
      state.asked.push(Number(params.id));
      const s = steps.find((x) => x.grab_id === Number(params.id));
      return s
        ? response(200).json(s)
        : response("default").json(
            {
              type: "about:blank",
              title: "x",
              status: 404,
              code: "not_found",
              detail: "no such Grab",
            },
            { status: 404 },
          );
    }),
    on(
      unblock,
      ({ params, response }) => (
        state.unblocked.push(Number(params.id)),
        response(204).empty()
      ),
    ),
  );
  return state;
}

type Listed = Reply<typeof listReleases>;
type Found = Listed["items"][number];

/** The server's shape of a fixture Release, which the tests write as the screen reads it. */
const rawRelease = ({
  release_id,
  custom_formats,
  fits,
  rejections,
  season,
  episodes,
  pack,
  covers,
  size_limit,
  ...r
}: Release): Found => ({
  ...r,
  video_codec: r.video_codec ?? "",
  hdr: r.hdr ?? "",
  audio_codec: r.audio_codec ?? "",
  audio_channels: r.audio_channels ?? "",
  id: release_id,
  size: Math.round(r.size),
  indexer_id: 1,
  formats: custom_formats.map((f) => ({
    id: f.name,
    name: f.name,
    score: f.points,
  })),
  fits:
    fits === "this_slot"
      ? "this_version"
      : fits === "other_slot"
        ? "other_version"
        : "none",
  rejections: rejections.map(({ code, overridable }) => ({
    code,
    overridable,
  })),
  series:
    season === undefined
      ? null
      : { season, episodes: episodes ?? [], pack: !!pack },
  covers: covers.map((c) => ({
    episode:
      c.season === undefined || c.episode === undefined
        ? null
        : { season: c.season, episode: c.episode },
    state: c.state,
    file_score: c.file_score ?? null,
  })),
  size_limit: { min: size_limit.min ?? 0, max: size_limit.max ?? 0 },
});

/** A Release that fits, as the screen reads it. */
export const releaseOf = (
  release_id: string,
  name: string,
  over: Partial<Release> = {},
): Release => ({
  release_id,
  name,
  indexer: "Alpha",
  indexer_id: 1,
  size: 8 * 1024 ** 3,
  published_at: "2026-10-16T12:00:00Z",
  quality: "Bluray-1080p",
  languages: ["English"],
  custom_formats: [],
  score: 0,
  fits: "this_slot",
  rejections: [],
  video_codec: "",
  hdr: "",
  audio_codec: "",
  audio_channels: "",
  group: "",
  info_url: "",
  grabs: 0,
  grab_id: null,
  covers: [],
  size_limit: { per_episode: false },
  ...over,
});

/** A manual search's answer. */
export const releaseList = ({
  items = [],
  failures = [],
  searched_at = new Date().toISOString(),
}: {
  items?: Release[];
  failures?: Listed["failures"];
  searched_at?: string;
} = {}): Listed => ({
  items: items.map(rawRelease),
  failures,
  searched_at,
  indexers_asked: 3,
});

/** The fixtures' Version ids: 11 is Title 1 in HD, 12 in 4K. */
export const versionNumber = (params: { id: unknown; resolution: unknown }) =>
  Number(params.id) * 10 + (params.resolution === "uhd" ? 2 : 1);

/** The season and episodes a manual search asked for; null when it asked for the whole Version. */
export function searchedScope(request: Request) {
  const q = new URL(request.url).searchParams;
  if (!q.has("season") && !q.has("episode_id")) return null;
  return {
    ...(q.has("season") ? { season: Number(q.get("season")) } : {}),
    ...(q.has("episode_id")
      ? { episode_ids: q.getAll("episode_id").map(Number) }
      : {}),
  };
}
