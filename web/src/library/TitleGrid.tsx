// chrome: domain-visual
// The phone's Library: posters three to a row, each with its title and how it stands. A cursor listbox like the table,
// drawn a screenful at a time.
import {
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { TitleRow } from "../api/queries";
import type { QueueItem } from "../api/queue";
import { Entity } from "../components/Entity";
import { Skeleton } from "../components/Skeleton";
import { PosterSkeleton, TitlePoster } from "../poster";
import { stateLine, toneText } from "./rowState";
import { useWindowedRows } from "./TitleRows";

const COLUMNS = 3;
/**
 * A row of posters before it is measured: a 2:3 poster a third of the screen, less the gaps, with two lines under it.
 * Every row is that tall, so a saved scroll position lands where it was.
 */
const estimate = () => ((window.innerWidth - 56) / COLUMNS) * 1.5 + 56;

export function TitleGrid({
  rows,
  index,
  loading,
  grabs,
  now,
  listRef,
  onPick,
  scrollMemory,
  lead,
  activeId,
}: {
  rows: TitleRow[];
  /** The cursor's Title. */
  index: number;
  loading: boolean;
  grabs: Map<number, QueueItem[]>;
  now: number;
  /** The scroller, which holds the listbox. */
  listRef: RefObject<HTMLDivElement | null>;
  onPick: (row: TitleRow) => void;
  /** Where the grid was scrolled to, kept by the caller while a Title's page is up, and put back. */
  scrollMemory: RefObject<number>;
  /** Rows above the posters in the same listbox (the Episode and Season results of the filter). */
  lead?: ReactNode;
  activeId?: string;
}) {
  const lines = Math.ceil(rows.length / COLUMNS);
  const [topOffset, setTopOffset] = useState(0);
  const { virtualizer, items, total } = useWindowedRows(
    lines,
    listRef,
    index < 0 ? index : Math.floor(index / COLUMNS),
    true,
    topOffset,
    undefined,
    estimate(),
    true,
  );
  useLayoutEffect(() => {
    const scroller = listRef.current;
    const grid = scroller?.querySelector<HTMLElement>("[data-posters]");
    if (!grid || !scroller) return;
    grid
      .querySelectorAll<HTMLElement>("[data-index]")
      .forEach((el) => virtualizer.measureElement(el));
    // Without its own margin, which stands for the rows skipped above it.
    const top =
      grid.getBoundingClientRect().top -
      (parseFloat(grid.style.marginTop) || 0) -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop;
    setTopOffset((t) => (Math.abs(t - top) > 1 ? top : t));
  });
  useEffect(() => {
    const scroller = listRef.current;
    if (!scroller) return;
    const saved = scrollMemory.current;
    const frame = requestAnimationFrame(() => (scroller.scrollTop = saved));
    const save = () => (scrollMemory.current = scroller.scrollTop);
    scroller.addEventListener("scroll", save, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", save);
    };
  }, [listRef, scrollMemory]);
  const drawn = items
    ? items.map((v) => v.index)
    : Array.from({ length: lines }, (_, i) => i);
  const startPad = items && items.length > 0 ? items[0].start - topOffset : 0;
  const endPad =
    items && items.length > 0
      ? Math.max(0, total + topOffset - items[items.length - 1].end)
      : 0;
  return (
    <div ref={listRef} className="min-h-0 flex-1 overflow-auto dock-clear">
      <div
        // chrome-ok: a cursor listbox (aria-activedescendant) of posters; no component is one
        role="listbox"
        aria-label="Library"
        aria-busy={loading || undefined}
        aria-activedescendant={
          activeId ?? (rows[index] ? `title-${rows[index].id}` : undefined)
        }
        tabIndex={0}
        className="outline-none"
        onClick={(e) => {
          const id = (e.target as Element).closest('[role="option"]')?.id;
          const r = rows.find((x) => `title-${x.id}` === id);
          if (r) onPick(r);
        }}
      >
        {lead && <Entity.List role="presentation">{lead}</Entity.List>}
        {loading && (
          <div className="grid grid-cols-3 gap-3 p-4">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <PosterSkeleton size="fill" />
                <Skeleton width="80%" height={14} />
              </div>
            ))}
          </div>
        )}
        <div
          data-posters=""
          role="presentation"
          className="px-4 pt-3"
          style={{ marginTop: startPad, marginBottom: endPad }}
        >
          {drawn.map((line) => (
            <div
              key={line}
              data-index={line}
              role="presentation"
              className="grid grid-cols-3 gap-x-3 pb-4"
            >
              {rows.slice(line * COLUMNS, (line + 1) * COLUMNS).map((r, i) => {
                const state = stateLine(r, grabs.get(r.id) ?? [], now);
                return (
                  <div
                    key={r.id}
                    id={`title-${r.id}`}
                    // chrome-ok: an option of the listbox above
                    role="option"
                    aria-selected={line * COLUMNS + i === index}
                    className="flex min-w-0 cursor-pointer flex-col gap-1"
                  >
                    <TitlePoster
                      id={r.id}
                      hasPoster={r.has_poster}
                      size="fill"
                    />
                    <span className="truncate text-sm font-medium">
                      {r.title}
                    </span>
                    <span
                      className={`truncate text-xs ${toneText[state.tone]}`}
                    >
                      {state.short ?? state.text}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
