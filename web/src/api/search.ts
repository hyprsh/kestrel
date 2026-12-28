// The search pipeline: GET /search/status, kept live by the stream's `search` frames.
import { useQuery } from "@tanstack/react-query";
import { getSearchStatus } from "@contract/acquire.ts";
import type { Reply } from "@contract/route.ts";
import { call } from "./v2";

export type SearchStatus = Reply<typeof getSearchStatus>;

/** Kept live by the stream's `search` hints, one per Title; a running pass is also asked for its indexers' waits. */
export function useSearchStatus() {
  return useQuery({
    queryKey: ["search"],
    queryFn: () => call(getSearchStatus),
    refetchInterval: (q) => (q.state.data?.pass ? 2000 : false),
  });
}
