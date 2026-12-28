// Adoption: GET /adoption, POST /adoption/scan, PATCH /adoption (how its Titles are monitored), the plan's rows
// (a page at a time), PATCH a row, bulk edits of rows and POST /adoption/commit.
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  bulkAdoptionRows,
  commitAdoption,
  discardAdoption,
  getAdoption,
  listAdoptionRows,
  patchAdoption,
  patchAdoptionRow,
  reopenAdoption,
  retryAdoption,
  scanAdoption,
} from "@contract/adoption.ts";
import type { Body, Query, Reply } from "@contract/route.ts";
import { call } from "./v2";

export type Adoption = Reply<typeof getAdoption>;
export type AdoptionRow = Reply<typeof patchAdoptionRow>;
export type AdoptionFile = AdoptionRow["files"][number];
type AdoptionRowPatch = Body<typeof patchAdoptionRow>;
export type AdoptionRowsBulk = Body<typeof bulkAdoptionRows>;
export type AdoptionBulkRowResult = Reply<
  typeof bulkAdoptionRows
>["items"][number];
type AdoptionRowList = Reply<typeof listAdoptionRows>;
export type AdoptionOutcome = NonNullable<AdoptionRow["outcome"]>;
export type AdoptionOutcomes = NonNullable<Adoption["result"]>["outcomes"];
/** The entry a running scan or commit is working on. */
export type AdoptionCurrent = NonNullable<Adoption["progress"]["current"]>;
/** How an Adoption adds a Title: monitored, a Series from its future episodes on, or unmonitored. */
export type AdoptionMonitor = Adoption["monitor"];
/** The filters the rows can be asked for; `all` is every row. */
export type AdoptionFilter = NonNullable<
  Query<typeof listAdoptionRows>["filter"]
>;

/** The plan's state. It polls while a scan or a commit runs; the stream's `adoption` hint refreshes it otherwise. */
export function useAdoption() {
  return useQuery({
    queryKey: ["adoption"],
    refetchInterval: (q) =>
      q.state.data?.state === "scanning" || q.state.data?.state === "committing"
        ? 1000
        : false,
    queryFn: () => call(getAdoption),
  });
}

const PAGE = 100;

/**
 * The plan's rows a page at a time, in the server's Matched, Needs choice, Skipped order: the rows under review
 * that `filter` keeps, or, with `outcome`, the rows a finished commit kept that ended that way.
 */
export function useAdoptionRows(
  {
    filter = "all",
    outcome,
  }: { filter?: AdoptionFilter; outcome?: AdoptionOutcome },
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: ["adoption", "rows", filter, outcome ?? "plan"],
    enabled,
    initialPageParam: null as string | null,
    getNextPageParam: (last: AdoptionRowList) => last.next_cursor,
    queryFn: ({ pageParam }): Promise<AdoptionRowList> =>
      call(listAdoptionRows, {
        query: {
          limit: PAGE,
          ...(filter !== "all" && { filter }),
          ...(outcome && { outcome }),
          ...(pageParam && { cursor: pageParam }),
        },
      }),
  });
}

/** A plan exists: scanning, waiting for review or committing. */
export const planWaiting = (state: Adoption["state"] | undefined) =>
  state !== undefined && state !== "idle";

/** What the Settings button and the command menu say: a new scan replaces a stored plan, so a plan reads as one to review. */
export const adoptionLabel = (state: Adoption["state"] | undefined) =>
  planWaiting(state) ? "Review the Adoption Plan" : "Scan for Unmanaged Files";

function useAdoptionMutation<V, R = void>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["adoption"] }),
  });
}

export function useScan() {
  return useAdoptionMutation<void, Adoption>(() =>
    call(scanAdoption, { body: {} }),
  );
}

/** Chooses how the Titles the plan adds are monitored, unless a row has its own choice. */
export function usePatchPlan() {
  return useAdoptionMutation<AdoptionMonitor, Adoption>((monitor) =>
    call(patchAdoption, { body: { monitor } }),
  );
}

export function usePatchRow() {
  return useAdoptionMutation<
    { id: number; patch: AdoptionRowPatch },
    AdoptionRow
  >(({ id, patch }) => call(patchAdoptionRow, { params: { id }, body: patch }));
}

/** One action over many rows, by id or as every row of a filter; the answer says what happened to each. */
export function useBulkRows() {
  return useAdoptionMutation<AdoptionRowsBulk, Reply<typeof bulkAdoptionRows>>(
    (body) => call(bulkAdoptionRows, { body }),
  );
}

export function useCommit() {
  return useAdoptionMutation<number, Adoption>((revision) =>
    call(commitAdoption, { body: { revision } }),
  );
}

/** Plans the failed entries of the last commit again, without a new scan. */
export function useRetry() {
  return useAdoptionMutation<void, Adoption>(() => call(retryAdoption));
}

/** Puts the entries a commit left Not chosen back in the plan to settle, without a scan. */
export function useReopen() {
  return useAdoptionMutation<void, Adoption>(() => call(reopenAdoption));
}

export function useDiscard() {
  return useAdoptionMutation<void>(() => call(discardAdoption));
}
