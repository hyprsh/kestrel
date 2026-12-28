// The Log (GET /events) and the Blocklist (GET/DELETE /blocklist). The stream's `log` and
// `blocklist` hints invalidate these keys (live/stream.ts).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getEventsHistogram,
  getEventsSummary,
  listEvents,
} from "@contract/events.ts";
import { getGrab, listBlocklist, unblock } from "@contract/acquire.ts";
import type { Query, Reply } from "@contract/route.ts";
import type { Resolution } from "../library/slots";
import { grabSteps } from "./activity";
import { call } from "./v2";

export type LogEvent = Reply<typeof listEvents>["items"][number];

/** What GET /events is asked for. A null list is no filter; an empty one matches nothing. */
export type LogFilter = {
  kinds: string[] | null;
  excludeKinds: string[];
  slots: Resolution[] | null;
  excludeSlots: Resolution[];
  titleIds: number[] | null;
  excludeTitleIds: number[];
  /** Trigger kinds (`by:person`): events started by one of them. */
  triggers: string[] | null;
  excludeTriggers: string[];
  routine: boolean;
};

const matchesNothing = (f: LogFilter) =>
  [f.kinds, f.slots, f.titleIds, f.triggers].some((l) => l?.length === 0);

/** How many events one request for the Log asks for; fewer back means there are no more. */
export const EVENTS_PAGE = 200;

/** One request for the Log for `f`: the newest events, or those before the event with id `before`. */
export async function fetchEvents(
  f: LogFilter,
  before?: number,
): Promise<LogEvent[]> {
  if (matchesNothing(f)) return [];
  const query: Query<typeof listEvents> = {
    ...(f.kinds && { kind: f.kinds }),
    ...(f.excludeKinds.length > 0 && { exclude_kind: f.excludeKinds }),
    ...(f.slots && { resolution: f.slots }),
    ...(f.excludeSlots.length > 0 && { exclude_resolution: f.excludeSlots }),
    ...(f.titleIds && { title_id: f.titleIds }),
    ...(f.excludeTitleIds.length > 0 && {
      exclude_title_id: f.excludeTitleIds,
    }),
    ...(f.triggers && { trigger: f.triggers }),
    ...(f.excludeTriggers.length > 0 && { exclude_trigger: f.excludeTriggers }),
    ...(f.routine && { routine: true }),
    ...(before !== undefined && { before }),
    limit: EVENTS_PAGE,
  };
  return (await call(listEvents, { query })).items;
}

/** The newest events for `f`; `enabled` false waits, such as for the Titles a `title:` filter names. The stream's `log` hint refetches it. */
export function useEvents(f: LogFilter, enabled = true) {
  return useQuery({
    queryKey: ["log", f],
    enabled,
    queryFn: () => fetchEvents(f),
  });
}

/** The earlier events of the same kind as an opened error, to say whether it happened before. Off until `kind` is known. */
export function useSameKind(kind: string | undefined) {
  return useQuery({
    queryKey: ["log", "same", kind],
    enabled: kind !== undefined,
    queryFn: () =>
      fetchEvents({
        kinds: [kind!],
        excludeKinds: [],
        slots: null,
        excludeSlots: [],
        titleIds: null,
        excludeTitleIds: [],
        triggers: null,
        excludeTriggers: [],
        routine: false,
      }),
  });
}

/** The newest TRaSH update entry, for Settings' "What changed"; undefined while none is recorded. */
export function useLatestTrashUpdate() {
  return useQuery({
    queryKey: ["log", "latest", "trash_updated"],
    queryFn: async () =>
      (await call(listEvents, { query: { kind: ["trash_updated"], limit: 1 } }))
        .items[0] ?? null,
  });
}

export type EventsHistogram = Reply<typeof getEventsHistogram>;

/** Events per 4 hours over the last `days` days, by severity (GET /events/histogram), for the Log's strip. */
export function useEventsHistogram(days: number) {
  return useQuery({
    queryKey: ["log", "histogram", days],
    queryFn: () => call(getEventsHistogram, { query: { bucket: "4h", days } }),
  });
}

/** The Grab an opened Log event is about, and its steps: Release, indexer, Score, Custom Formats, who chose it and where it stands now. */
export function useGrabOfEvent(id: number | null) {
  const grab = useQuery({
    queryKey: ["grabs", "one", id],
    enabled: id !== null,
    queryFn: () => call(getGrab, { params: { id: id! } }),
  });
  const steps = useQuery(grabSteps(id));
  return { grab: grab.data, steps: steps.data };
}

export type EventsSummary = Reply<typeof getEventsSummary>;

/** What the Log holds: events per kind, the oldest one's time and how long routine events are kept (GET /events/summary). */
export function useEventsSummary() {
  return useQuery({
    queryKey: ["log", "summary"],
    queryFn: () => call(getEventsSummary),
  });
}

export function useBlocklist() {
  return useQuery({
    queryKey: ["blocklist"],
    queryFn: async () => (await call(listBlocklist)).items,
  });
}

export function useUnblock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(unblock, { params: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["blocklist"] }),
  });
}
