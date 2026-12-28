// A phone's Library leads with rows of posters: what is downloading, what is Wanted and what was added last. The full list
// follows, so filtering, ticking and the keyboard stay with the list.
import { useMemo } from "react";
import type { TitleRow } from "../api/queries";
import type { QueueItem } from "../api/queue";
import { parseQuery, type Qualifier } from "../filter/query";
import { PosterRow, type PosterItem } from "../layout/PosterRow";
import { filterLibrary, withTab } from "./filter";
import { stateLine } from "./rowState";

/** How many posters a row holds; the list has the rest. */
const LIMIT = 10;

export function LibraryRows({
  all,
  profiles,
  qualifiers,
  grabs,
  now,
  onOpenTitle,
  query,
  onQuery,
}: {
  all: TitleRow[];
  profiles: Parameters<typeof filterLibrary>[2];
  qualifiers: Qualifier[];
  grabs: Map<number, QueueItem[]>;
  now: number;
  onOpenTitle: (row: TitleRow) => void;
  /** The Library's query, which holds at most a sort while these show. */
  query: string;
  onQuery: (query: string) => void;
}) {
  const grabbing = useMemo(() => new Set(grabs.keys()), [grabs]);
  const rows = (["downloading", "wanted"] as const).map((tab) => {
    const filtered = withTab(query, tab, qualifiers);
    return {
      title: tab === "downloading" ? "Downloading" : "Wanted",
      query: filtered,
      titles: filterLibrary(
        all,
        parseQuery(withTab("", tab, qualifiers), qualifiers),
        profiles,
        grabbing,
      ),
    };
  });
  const open = (id: number) => {
    const row = all.find((r) => r.id === id);
    if (row) onOpenTitle(row);
  };
  const item = (r: TitleRow, line: string): PosterItem => ({
    key: String(r.id),
    titleId: r.id,
    hasPoster: r.has_poster,
    name: r.title,
    line,
  });
  return (
    <div className="flex flex-col gap-4 px-2.5 pt-2 pb-3">
      {rows.map(
        (row) =>
          row.titles.length > 0 && (
            <PosterRow
              key={row.title}
              title={row.title}
              count={row.titles.length}
              link={{
                label: `All ${row.title}`,
                onOpen: () => onQuery(row.query),
              }}
              items={row.titles.slice(0, LIMIT).map((r) => {
                const line = stateLine(r, grabs.get(r.id) ?? [], now);
                return item(r, line.short ?? line.text);
              })}
              onOpenTitle={open}
            />
          ),
      )}
      <PosterRow
        title="Recently added"
        items={all
          .slice(0, LIMIT)
          .map((r) => item(r, r.year ? String(r.year) : ""))}
        onOpenTitle={open}
      />
      <h2 className="m-0 text-base font-semibold tracking-tight">All Titles</h2>
    </div>
  );
}
