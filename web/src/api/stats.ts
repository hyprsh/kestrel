// GET /stats: the Overview's dashboard figures for the last 7, 30 or 90 days.
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { Reply } from "@contract/route.ts";
import { getStats } from "@contract/stats.ts";
import { call } from "./v2";

export type Stats = Reply<typeof getStats>;
export type StatsRange = Stats["range"];

/**
 * The statistics for a range. Changing the range keeps the previous answer on screen until the new one is in
 * (`isPlaceholderData`), so the charts dim instead of jumping.
 */
export function useStats(range: StatsRange) {
  return useQuery({
    queryKey: ["stats", range],
    queryFn: () => call(getStats, { query: { range } }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}
