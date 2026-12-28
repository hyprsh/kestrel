// Requests from outside Kestrel (GET /requests). Their status is derived on read, so the
// stream's `title`, `grab` and `request` hints refetch every ['requests'] key (live/stream.ts);
// download progress between those comes from the live queue (requests/RequestRow.tsx).
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getRequest, listRequests } from "@contract/requests.ts";
import type { Query, Reply } from "@contract/route.ts";
import { call } from "./v2";

type Raw = Reply<typeof getRequest>;
type RawResolution = Raw["resolutions"][number];

/** A Request's Version in one resolution, as the screens read it: its `slot`. */
export type RequestSlot = Omit<RawResolution, "resolution" | "profile_key"> & {
  slot: RawResolution["resolution"];
  profile: string | null;
};
export type Request = Omit<Raw, "resolutions"> & { slots: RequestSlot[] };
type RequestList = {
  items: Request[];
  next_cursor: string | null;
  total: number;
};

const flat = ({ resolutions, ...request }: Raw): Request => ({
  ...request,
  slots: resolutions.map(({ resolution, profile_key, ...rest }) => ({
    ...rest,
    slot: resolution,
    profile: profile_key,
  })),
});

async function list(query: Query<typeof listRequests>): Promise<RequestList> {
  const page = await call(listRequests, { query });
  return { ...page, items: page.items.map(flat) };
}
type State = "open" | "completed" | "rejected";

/** What GET /requests is asked for. A null list is no filter; an empty one matches nothing. */
export type RequestFilter = {
  status: State[] | null;
  requester: string[] | null;
  source: string[] | null;
};

const PAGE = 50;

/** Every Request matching `f`, newest first, a page at a time. */
export function useRequestList(f: RequestFilter) {
  return useInfiniteQuery({
    queryKey: ["requests", "list", f],
    initialPageParam: null as string | null,
    getNextPageParam: (last: RequestList) => last.next_cursor,
    queryFn: async ({ pageParam }): Promise<RequestList> => {
      if ([f.status, f.requester, f.source].some((l) => l?.length === 0))
        return { items: [], next_cursor: null, total: 0 };
      return list({
        limit: PAGE,
        cursor: pageParam ?? undefined,
        status: f.status ?? undefined,
        requester: f.requester ?? undefined,
        source: f.source ?? undefined,
      });
    },
  });
}

/** The newest five Requests and how many there are in all, for the Overview. */
export function useRecentRequests() {
  return useQuery({
    queryKey: ["requests", "recent"],
    queryFn: () => list({ limit: 5 }),
  });
}

/** One Request by its id (GET /requests/{id}); a Request that is gone fails with a 404. */
export function useRequest(id: number | null) {
  return useQuery({
    queryKey: ["requests", "one", id],
    enabled: id !== null,
    retry: false,
    queryFn: async () => flat(await call(getRequest, { params: { id: id! } })),
  });
}
