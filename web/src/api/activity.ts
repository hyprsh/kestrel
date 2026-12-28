// Activity's reads and actions beyond the queue: GET /grabs (the finished Grabs a page at a time) and its summary, the queue's stalled
// Imports with retry and discard, and the stream's `activity` frames.
import {
  queryOptions,
  skipToken,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { usePluginInstances } from "./queries";
import {
  discardGrab,
  getGrabsSummary,
  getGrabSteps,
  listGrabs,
  listQueue,
  retryImport,
  unblock,
} from "@contract/acquire.ts";
import type { Query, Reply } from "@contract/route.ts";
import type { getActivity } from "@contract/system.ts";
import { grabFields } from "./queue";
import { call } from "./v2";

type Raw = Reply<typeof listGrabs>["items"][number];
type Stall = { reason: string; since: string; next_at: string | null };

const entry = (g: Raw, stalled: Stall | null = null) => {
  const { state, failure, failure_message, blocklist_reason, updated_at } = g;
  return {
    ...grabFields(g),
    ...{ state, failure, failure_message, blocklist_reason, updated_at },
    stalled,
  };
};

/** A Grab of Activity's lists: stalled, or finished. */
export type GrabEntry = ReturnType<typeof entry>;
type ActivitySnapshot = Reply<typeof getActivity>;

/**
 * The background work running now, as the stream's `activity` frames put it in the cache
 * (live/stream.ts). The stream sends one on connect and on every reconnect, so this reads no
 * GET /activity: until the first frame it is undefined.
 */
export function useActivity() {
  return useQuery<ActivitySnapshot>({
    queryKey: ["activity"],
    queryFn: skipToken,
  }).data;
}

/** The most a page of Done and Failed Grabs holds; more load as the list is scrolled. */
const PAGE = 50;

/**
 * What narrows the Grab history on the server: the filter's words, kinds, Slots and ids, the UTC days the Grabs finished on (`day`,
 * or the first and last of a range, `from` and `to`) and the indexers (ids) they came from.
 */
export type GrabsFilter = {
  q: string;
  kind: string[] | null;
  slot: string[] | null;
  grab: number[] | null;
  day: string[] | null;
  from: string | null;
  to: string | null;
  indexer: number[] | null;
};

type Narrow = Query<typeof getGrabsSummary>;

function filterQuery(f: GrabsFilter): Narrow {
  return {
    q: f.q.trim() || undefined,
    kind: (f.kind ?? undefined) as Narrow["kind"],
    resolution: (f.slot ?? undefined) as Narrow["resolution"],
    grab: f.grab ?? undefined,
    day: f.day ?? undefined,
    from: f.from ?? undefined,
    to: f.to ?? undefined,
    indexer: f.indexer ?? undefined,
  };
}

/**
 * Imported and failed Grabs that pass `f`, newest first, a page at a time as far back as there are any.
 * `states` is the history stages shown; with none the query waits.
 */
export function useFinishedGrabs(
  f: GrabsFilter,
  states: readonly ("imported" | "failed")[],
) {
  return useInfiniteQuery({
    queryKey: ["grabs", "finished", f, states],
    enabled: states.length > 0,
    initialPageParam: null as string | null,
    getNextPageParam: (last: {
      items: GrabEntry[];
      next_cursor: string | null;
    }) => last.next_cursor,
    queryFn: async ({ pageParam }) => {
      const page = await call(listGrabs, {
        query: {
          ...filterQuery(f),
          state: [...states],
          limit: PAGE,
          cursor: pageParam ?? undefined,
        },
      });
      return {
        items: page.items.map((g) => entry(g)),
        next_cursor: page.next_cursor,
      };
    },
  });
}

/** How many Done and Failed Grabs pass `f` over all the history, and when the oldest happened. */
export function useGrabsSummary(f: GrabsFilter) {
  return useQuery({
    queryKey: ["grabs", "summary", f],
    queryFn: () => call(getGrabsSummary, { query: filterQuery(f) }),
  });
}

/** Imports that wait for the environment, longest first. */
export function useStalledGrabs() {
  return useQuery({
    // Under ['queue']: the stream's `queue` hints cover a stalled Grab that was removed with its Title.
    queryKey: ["queue", "stalled"],
    queryFn: async () =>
      (await call(listQueue)).stalled.map(({ grab, ...stall }) =>
        entry(grab, stall),
      ),
  });
}

/** Retry a stalled Import now, or discard it (its files go and the Version is Wanted again). */
export function useStalledImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: number; action: "retry" | "discard" }) =>
      call(action === "retry" ? retryImport : discardGrab, { params: { id } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["grabs"] });
      void qc.invalidateQueries({ queryKey: ["queue"] });
      void qc.invalidateQueries({ queryKey: ["attention"] });
    },
  });
}

/** A Grab's steps with its Custom Formats as the facts list reads them. */
export const grabSteps = (id: number | null) =>
  queryOptions({
    queryKey: ["grabs", "steps", id],
    enabled: id !== null,
    queryFn: () => call(getGrabSteps, { params: { id: id! } }),
    select: (s) => ({
      ...s,
      formats: s.formats.map((f) => ({ name: f.name, points: f.score })),
    }),
  });

export type GrabSteps = ReturnType<
  NonNullable<ReturnType<typeof grabSteps>["select"]>
>;

/** What happened to one Grab (GET /grabs/{id}/steps), read when its History row is opened. */
export function useGrabSteps(id: number | null) {
  return useQuery(grabSteps(id));
}

/** Takes a Grab's Release off the Blocklist (DELETE /blocklist/{id}); the opened row's steps and the Blocklist reload. */
export function useRemoveFromBlocklist() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(unblock, { params: { id } }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["grabs"] }),
        qc.invalidateQueries({ queryKey: ["blocklist"] }),
      ]),
  });
}

/** The enabled download client with the highest priority: its name and, when it has a `url` setting, where to open it. */
export function useDownloadClient() {
  const { data } = usePluginInstances();
  const client = data
    ?.filter((i) => i.contract === "download_client.v1" && i.enabled)
    .sort((a, b) => a.priority - b.priority)[0];
  if (!client) return null;
  const url = client.config?.url;
  return {
    name: client.name,
    url: typeof url === "string" && /^https?:\/\//.test(url) ? url : null,
  };
}
