// Upcoming (GET /upcoming) and Recently added (GET /recent). Both sit under the ['titles']
// key, so the stream's `title` hints refetch them when an Import or an edit lands.
import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { listRecentlyAdded, listUpcoming } from "@contract/library.ts";
import type { Reply } from "@contract/route.ts";
import { slotVersions, type Resolution } from "../library/slots";
import { call } from "./v2";

type Agenda = Reply<typeof listUpcoming>;
type Raw = Agenda["items"][number];

/** A Version as an entry shows it: nothing to do yet, out with no file, or filled. */
export type UpcomingSlot = {
  slot: Resolution;
  version_id: number;
  state: "not_out" | "wanted" | "imported";
  wanted_since: string | null;
  long_missing: boolean;
  quality: string | null;
};

/** An entry, flattened: a Movie's release or an episode, with its Versions. */
export type UpcomingItem = Pick<
  Raw,
  | "date"
  | "kind"
  | "title_id"
  | "title"
  | "year"
  | "has_poster"
  | "network"
  | "overview"
  | "monitored"
  | "released"
> & {
  release_type: NonNullable<Raw["release"]>["type"] | null;
  searchable_from: string | null;
  /** Whether this is the date that makes a Movie searchable. */
  searchable: boolean;
  dates: NonNullable<Raw["release"]>["dates"];
  season: number | null;
  episode: number | null;
  episode_id: number | null;
  episode_name: string | null;
  air_at: string | null;
  markers: NonNullable<Raw["episode"]>["markers"];
  slots: UpcomingSlot[];
};

/** A Title with no date to put it on. */
export type UndatedItem = Omit<Agenda["undated"][number], "versions"> & {
  slots: UpcomingSlot[];
};

const states = {
  filled: "imported",
  wanted: "wanted",
  downloading: "wanted",
  unmonitored: "not_out",
  unreleased: "not_out",
} as const;

const slotsIn = (versions: Raw["versions"]): UpcomingSlot[] =>
  slotVersions({ versions }).map((v) => ({
    slot: v.slot,
    version_id: v.id,
    state: states[v.state],
    wanted_since: v.wanted_since,
    long_missing: v.long_missing,
    quality: v.quality,
  }));

/** A monitored entry without the Versions it is not wanted in (an episode left out of 4K); with no other left, it is not monitored. */
function wantedSlots({
  monitored,
  versions,
}: Raw): Pick<UpcomingItem, "monitored" | "slots"> {
  const all = slotsIn(versions);
  const wanted = all.filter(
    (s) => !monitored || versions[s.slot]!.state !== "unmonitored",
  );
  return wanted.length
    ? { monitored, slots: wanted }
    : { monitored: false, slots: all };
}

const flat = (raw: Raw): UpcomingItem => {
  const { release, episode, versions: _, ...i } = raw;
  return {
    ...i,
    ...wantedSlots(raw),
    release_type: release?.type ?? null,
    searchable_from: release?.searchable_from ?? null,
    searchable: release?.searchable ?? false,
    dates: release?.dates ?? [],
    season: episode?.season ?? null,
    episode: episode?.number ?? null,
    episode_id: episode?.id ?? null,
    episode_name: episode?.name ?? null,
    air_at: episode?.air_at ?? null,
    markers: episode?.markers ?? [],
  };
};

/** A local calendar day as YYYY-MM-DD, `plusDays` from today. */
export function dayString(plusDays = 0, now = new Date()): string {
  const d = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + plusDays,
  );
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The local calendar day an entry falls on: where its air time lands in the browser's time zone (an
 * episode that airs at 21:00 in New York is on the next day's timeline in Berlin), else its date.
 */
export function localDay(item: Pick<UpcomingItem, "date" | "air_at">): string {
  if (!item.air_at) return item.date;
  // Asked for in sorts and groupings of thousands of entries, and an entry does not change: worked out once.
  let day = localDays.get(item);
  if (day === undefined)
    localDays.set(item, (day = dayString(0, new Date(item.air_at))));
  return day;
}
const localDays = new WeakMap<object, string>();

async function fetchAgenda(from: string, to: string, unmonitored = false) {
  const data = await call(listUpcoming, {
    query: { from, to, ...(unmonitored ? { unmonitored } : {}) },
  });
  // The server orders by air date; air times can move an entry to another local day, so order again (stable).
  const items = data.items
    .map(flat)
    .sort((a, b) => localDay(a).localeCompare(localDay(b)));
  return {
    items,
    undated: data.undated.map(({ versions, ...u }): UndatedItem => ({
      ...u,
      slots: slotsIn(versions),
    })),
  };
}

/** The entries from today to `days` days on (both included). */
export function useUpcoming(days: number) {
  const from = dayString();
  const to = dayString(days);
  const q = useQuery({
    queryKey: ["titles", "upcoming", from, to],
    queryFn: () => fetchAgenda(from, to),
  });
  return { ...q, data: q.data?.items };
}

export type AgendaChunk = { from: string; to: string };

/**
 * The timeline as chunks (a month each, `to` included, unmonitored entries too), each its own query so a chunk is fetched once and the
 * others stay on screen while one loads. `items` are the chunks' entries in order, `undated` the Titles with no
 * date yet (the same in every answer), and `pending` and `counts` say per chunk whether it has not answered and how many entries it holds.
 */
export function useAgendaChunks(chunks: readonly AgendaChunk[]) {
  const results = useQueries({
    queries: chunks.map((c) => ({
      queryKey: ["titles", "upcoming", c.from, c.to, "unmonitored"],
      queryFn: () => fetchAgenda(c.from, c.to, true),
    })),
  });
  const signature = results.map((r) => `${r.status}${r.dataUpdatedAt}`).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `results` is a new array on every render; the signature says when it changed
  return useMemo(() => {
    const seen = new Set<string>();
    const items: UpcomingItem[] = [];
    for (const r of results) {
      for (const i of r.data?.items ?? []) {
        const key = `${i.date}|${i.kind}|${i.title_id}|${i.season ?? ""}|${i.episode ?? ""}|${i.release_type ?? ""}`;
        if (!seen.has(key)) {
          seen.add(key);
          items.push(i);
        }
      }
    }
    items.sort((a, b) => localDay(a).localeCompare(localDay(b)));
    return {
      items,
      undated: results.find((r) => r.data)?.data?.undated ?? [],
      pending: results.map((r) => r.isPending),
      counts: results.map((r) => r.data?.items.length ?? 0),
      anyData: results.some((r) => r.data),
      failed: results.some((r) => r.isError),
    };
  }, [signature]);
}

export type RecentItem = Reply<typeof listRecentlyAdded>["items"][number];

export function useRecent() {
  return useQuery({
    queryKey: ["titles", "recent"],
    queryFn: () => call(listRecentlyAdded),
  });
}
