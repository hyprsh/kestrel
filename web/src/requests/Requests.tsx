// The Requests screen, behind the Overview's "View all": every Request from outside Kestrel,
// newest first, filtered by status:, requester: and source: (asked of the server) and free text
// on the Title and who asked (over the rows loaded). Off the sidebar; its place is "/requests".
import { parseQuery } from "../filter/query";
import { TitleBar } from "../components/TitleBar";
import { LoadMoreButton } from "../components/LoadMoreButton";
import { EmptyState } from "../components/EmptyState";
import { Note } from "../components/Note";
import { RowList } from "../layout/RowList";
import { usePhone } from "../responsive";
import { useEffect, useMemo, useState } from "react";
import { useRequest, useRequestList } from "../api/requests";
import { matchText } from "../fuzzy";
import { FilterBar } from "../filter/FilterBar";
import { FacetFilterButton } from "../layout/FilterButton";
import { FilterStrip } from "../layout/FilterStrip";
import { SidePanel } from "../layout/SidePanel";
import { useKey, useListNav } from "../keys";
import { SkeletonRows } from "../loading";
import { requestFilter, requestQualifiers } from "./filter";
import { RequestDetail } from "./RequestDetail";
import { RequestRow } from "./RequestRow";

/**
 * `query` is the filter field's text, kept by the Shell so it can live in the address bar. `requestId` is the Request the address
 * names ("/requests/12"): shown in its detail above the list, and on a phone as a screen of its own that `onCloseRequest` leaves.
 */
export function Requests({
  query,
  onQuery,
  requestId,
  onCloseRequest,
  onOpenTitle,
}: {
  query: string;
  onQuery: (query: string) => void;
  requestId: number | null;
  onCloseRequest: () => void;
  onOpenTitle: (id: number) => void;
}) {
  const [sel, setSel] = useState(0);
  // Requesters and sources are offered from what has been loaded: there is no list of them.
  const [seen, setSeen] = useState<{ requesters: string[]; sources: string[] }>(
    { requesters: [], sources: [] },
  );
  const qualifiers = useMemo(
    () => requestQualifiers(seen.requesters, seen.sources),
    [seen],
  );
  const parsed = useMemo(
    () => parseQuery(query, qualifiers),
    [query, qualifiers],
  );
  const list = useRequestList(useMemo(() => requestFilter(parsed), [parsed]));

  const loaded = useMemo(
    () => list.data?.pages.flatMap((p) => p.items) ?? [],
    [list.data],
  );
  const requesters = [
    ...new Set([...seen.requesters, ...loaded.map((r) => r.requester.name)]),
  ];
  const sources = [
    ...new Set([...seen.sources, ...loaded.map((r) => r.source)]),
  ];
  if (
    requesters.length !== seen.requesters.length ||
    sources.length !== seen.sources.length
  )
    setSeen({ requesters, sources });

  const phone = usePhone();
  const shown = useMemo(
    () =>
      loaded.filter((r) =>
        matchText(parsed.text, [r.title ?? "", r.requester.name, r.source]),
      ),
    [loaded, parsed.text],
  );
  const open = (i: number) => {
    const id = shown[i]?.title_id;
    if (id != null) onOpenTitle(id);
  };
  // The addressed Request is the selected row, scrolled into view. It may be on a page not loaded yet: the list is newest first, so
  // older pages are fetched until the loaded ones pass its date (a filtered-out Request stops there too, and only the detail shows).
  const addressed = useRequest(requestId).data;
  const at =
    requestId === null ? -1 : shown.findIndex((r) => r.id === requestId);
  useEffect(() => {
    if (at < 0) return;
    setSel(at);
    document
      .querySelector(`[data-nav="req-${at}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [at, phone]);
  const last = loaded[loaded.length - 1];
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    if (
      requestId === null ||
      !addressed ||
      at >= 0 ||
      !hasNextPage ||
      isFetchingNextPage ||
      !last
    )
      return;
    if (new Date(last.created_at) >= new Date(addressed.created_at))
      void fetchNextPage();
  }, [
    requestId,
    addressed,
    at,
    hasNextPage,
    isFetchingNextPage,
    last,
    fetchNextPage,
  ]);
  useListNav(
    "req",
    shown.length,
    Math.min(sel, Math.max(shown.length - 1, 0)),
    setSel,
    open,
  );
  useKey("/", (e) => {
    e.preventDefault();
    document.getElementById("requests-filter")?.focus();
  });

  if (phone && requestId !== null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <TitleBar always back={{ onClick: onCloseRequest }} title="Request" />
        <div className="min-h-0 flex-1 overflow-auto dock-clear">
          <RequestDetail
            id={requestId}
            onOpenTitle={onOpenTitle}
            onClose={onCloseRequest}
          />
        </div>
      </div>
    );
  }
  const detail = requestId !== null && (
    <RequestDetail
      id={requestId}
      onOpenTitle={onOpenTitle}
      onClose={onCloseRequest}
    />
  );

  const filter = (
    <FilterBar
      id="requests-filter"
      label="Filter Requests"
      placeholder="Filter, e.g. status:open requester:Anna …  /"
      value={query}
      onChange={onQuery}
      qualifiers={qualifiers}
    />
  );
  const menu = (
    <FacetFilterButton
      query={query}
      onQuery={onQuery}
      qualifiers={qualifiers}
    />
  );
  const total = list.data && (
    <span className="text-xs text-muted-foreground tabular">
      {list.data.pages[0].total} in all
    </span>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {phone ? (
        <SidePanel
          title="Requests"
          filter={filter}
          controls={
            <>
              {menu}
              {total}
            </>
          }
        />
      ) : (
        <>
          <h1 className="text-xl font-semibold tracking-tight px-4 pt-6 pb-2">
            Requests
          </h1>
          <FilterStrip>
            {filter}
            {menu}
            {total}
          </FilterStrip>
        </>
      )}
      <div className="min-h-0 flex-1 overflow-auto dock-clear">
        {detail}
        {list.isError && (
          <Note variant="error">The Requests could not be loaded.</Note>
        )}
        <div className="p-4">
          {list.isPending && (
            <SkeletonRows count={6} poster="sm" label="Loading Requests" />
          )}
          {list.data && shown.length === 0 && (
            <EmptyState description="No Request matches." />
          )}
          {shown.length > 0 && (
            <RowList aria-label="Requests">
              {shown.map((r, i) => (
                <RequestRow
                  key={r.id}
                  request={r}
                  nav={{
                    scope: "req",
                    index: i,
                    sel,
                    onSelect: () => setSel(i),
                  }}
                  onOpenTitle={onOpenTitle}
                />
              ))}
            </RowList>
          )}
          {list.hasNextPage && (
            <LoadMoreButton
              variant="secondary"
              size="small"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              Show Older Requests
            </LoadMoreButton>
          )}
        </div>
      </div>
    </div>
  );
}
