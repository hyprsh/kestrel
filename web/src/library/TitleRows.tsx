// chrome: domain-visual
// The Library's list: a cursor listbox of rich rows. A row has its tick box, the poster, the title and year, a line
// saying why the Title is in its state (toned by it), a chip per Slot and the size on disk.
import { Entity } from "../components/Entity";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { TitleRow } from "../api/queries";
import type { QueueItem } from "../api/queue";
import { SkeletonRow } from "../loading";
import { TitlePoster } from "../poster";
import type { Selection } from "../selection";
import { KindIcon, size } from "./bits";
import { FitLine } from "./FitLine";
import { isMonitoredRow, stateLine, toneText } from "./rowState";
import { rowChips } from "./rowChips";
import { SlotPills } from "./SlotPills";
import { MonitorMark } from "./MonitorToggle";
import { TickBox } from "./TickBox";

/** What a row is estimated to take until it is measured. */
const ROW_ESTIMATE = { phone: 84, desktop: 102 };
/** Rows drawn above and below what shows. */
const OVERSCAN = 8;

/**
 * The rows to draw: only those in or near the scroller's view, with the height of the rest as margin on the first and last
 * so the scrollbar and the separators stay as they were. A scroller that cannot be measured (it has no height yet) draws all.
 * `scrollTo` keeps the cursor's row in view: a row that is not drawn has nothing to scroll into view.
 */
export function useWindowedRows(
  count: number,
  listRef: RefObject<HTMLDivElement | null>,
  index: number,
  phone: boolean,
  topOffset: number,
  /** Where the scroller was when it was last drawn, to start there. */
  initialOffset = 0,
  /** A row's height before it is measured. */
  estimate: number = phone ? ROW_ESTIMATE.phone : ROW_ESTIMATE.desktop,
  /** A list that keeps its own place does not scroll to the cursor it opens with. */
  keepsPlace = false,
  /**
   * For a grid, whose rows hold several options: the cursor's own number, so a move inside a row is followed and a change
   * of the number of cards in a row is not; and how many rows to draw around the view.
   */
  grid?: { cursor: number; overscan: number },
) {
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => listRef.current,
    estimateSize: () => estimate,
    overscan: grid?.overscan ?? OVERSCAN,
    scrollMargin: topOffset,
    initialOffset,
    // The scroller is measured only after the first commit. Until then the list is taken to be as tall as the window, so
    // that commit draws a screenful of rows rather than every Title (a Library opened from another screen has its Titles cached).
    initialRect: {
      width: 0,
      height: typeof window === "undefined" ? 0 : window.innerHeight,
    },
  });
  // A list that keeps its own place (scrollMemory) does not scroll to the cursor it opens with.
  const cursor = grid?.cursor ?? index;
  const opened = useRef<number | null>(keepsPlace ? cursor : null);
  const mounted = useRef(false);
  useEffect(() => {
    const first = !mounted.current;
    mounted.current = true;
    if (opened.current === cursor) return;
    opened.current = null;
    if (index < 0 || index >= count) return;
    // A desktop's first row is under whatever leads the list: to it is to the very top, where a new list already is.
    if (index === 0 && !phone) {
      if (!first) virtualizer.scrollToOffset(0);
    } else virtualizer.scrollToIndex(index, { align: "auto" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor]);
  const all = virtualizer.getVirtualItems(); // sets `scrollRect` from `initialRect` before it is measured
  const measured = (virtualizer.scrollRect?.height ?? 0) > 0;
  const items = measured ? all : null;
  const total = virtualizer.getTotalSize();
  return { virtualizer, items, total, measured };
}

export function TitleRows({
  rows,
  index,
  loading,
  grabs,
  now,
  selection,
  ticks,
  phone,
  listRef,
  onPick,
  header,
  scrollMemory,
  lead,
  navOffset = 0,
  activeId,
  single = false,
  profileName,
  onOpenSlot,
  foot,
}: {
  rows: TitleRow[];
  /** The cursor's row. */
  index: number;
  loading: boolean;
  grabs: Map<number, QueueItem[]>;
  now: number;
  selection: Selection;
  /** Whether the rows show their tick boxes. */
  ticks: boolean;
  phone: boolean;
  /** The scroller, which holds the listbox (EntityList takes no ref). */
  listRef: RefObject<HTMLDivElement | null>;
  onPick: (row: TitleRow) => void;
  /** Where the list was scrolled to, kept by the caller while the list is away (a phone's Title page) and put back. */
  scrollMemory?: RefObject<number>;
  /** Scrolls above the list and is no part of it (a phone's poster rows). */
  header?: ReactNode;
  /** Rows above the Titles in the same listbox (the Episode and Season results of the filter). */
  lead?: ReactNode;
  /** How many options come before the Titles, so `data-nav` numbers keep running. */
  navOffset?: number;
  /** The cursor's option when it is on one of the `lead` rows. */
  activeId?: string;
  /** Whether no Title in the Library has more than one Slot: the chips then drop the Slot name. */
  single?: boolean;
  profileName?: (key: string) => string;
  /** Opens the Title at one of its Slots (a chip's popover and the "+N" list go there). */
  onOpenSlot?: (row: TitleRow, slot: string) => void;
  /** Last in the scroller, so a sticky ActionBar for the ticked Titles rests at its foot. */
  foot?: ReactNode;
}) {
  // Where the Titles start in the scroller: below the `header` and the Episode results (the `lead` rows) the filter finds.
  const [topOffset, setTopOffset] = useState(0);
  const { virtualizer, items, total } = useWindowedRows(
    rows.length,
    listRef,
    index,
    phone,
    topOffset,
    undefined,
    undefined,
    scrollMemory !== undefined,
  );
  useLayoutEffect(() => {
    const scroller = listRef.current;
    const list = scroller?.querySelector<HTMLElement>("[role=listbox]");
    if (!list || !scroller) return;
    // Rows are plain Entity rows that take no ref, so the virtualizer is handed each drawn one to measure (and watch).
    list
      .querySelectorAll<HTMLElement>("[data-index]")
      .forEach((el) => virtualizer.measureElement(el));
    const lead = list.querySelectorAll(`[data-nav]:not([data-index])`);
    let above = 0;
    lead.forEach((el) => (above += (el as HTMLElement).offsetHeight));
    const top =
      list.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop +
      above;
    setTopOffset((t) => (Math.abs(t - top) > 1 ? top : t));
  });
  useEffect(() => {
    const scroller = listRef.current;
    if (!scroller || !scrollMemory) return;
    const saved = scrollMemory.current;
    // A frame later, so that it wins over the scroll to the cursor's row that the screen's keys do on opening.
    const frame = requestAnimationFrame(() => (scroller.scrollTop = saved));
    const save = () => (scrollMemory.current = scroller.scrollTop);
    scroller.addEventListener("scroll", save, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", save);
    };
  }, [listRef, scrollMemory]);
  const drawn = items ? items.map((v) => v.index) : rows.map((_, i) => i);
  const firstDrawn = drawn[0] ?? 0;
  const lastDrawn = drawn[drawn.length - 1] ?? -1;
  const startPad = items && items.length > 0 ? items[0].start - topOffset : 0;
  const endPad =
    items && items.length > 0
      ? // An item's end counts what is above the list; the total does not.
        Math.max(0, total + topOffset - items[items.length - 1].end)
      : 0;
  return (
    <div
      ref={listRef}
      className="min-h-0 flex-1 overflow-auto p-1.5 dock-clear"
    >
      {header}
      <Entity.List
        // chrome-ok: a cursor listbox (aria-activedescendant) over Entity rows; no component is one, Select and Combobox are pickers
        role="listbox"
        aria-label="Library"
        aria-busy={loading || undefined}
        aria-activedescendant={
          activeId ?? (rows[index] ? `title-${rows[index].id}` : undefined)
        }
        tabIndex={0}
        className="outline-none"
        onClick={(e) => {
          // One handler for the listbox: rows are plain options, so Tab has one stop and aria-activedescendant stays valid.
          const id = (e.target as Element).closest('[role="option"]')?.id;
          const r = rows.find((x) => `title-${x.id}` === id);
          if (r) onPick(r);
        }}
      >
        {loading &&
          Array.from({ length: 8 }, (_, i) => (
            <SkeletonRow key={i} index={i} poster={phone ? "md" : "sm"} />
          ))}
        {lead}
        {drawn.map((i) => {
          const r = rows[i];
          const g = grabs.get(r.id) ?? [];
          const line = stateLine(r, g, now);
          const monitored = isMonitoredRow(r);
          const chips = (
            <SlotPills
              chips={rowChips(r, g, {
                single,
                profileName,
                now,
                onOpen: onOpenSlot && ((slot) => onOpenSlot(r, slot)),
              })}
              max={phone ? 3 : 4}
              wrap
              align="start"
              tabIndex={-1}
              label={`${r.title} Versions`}
            />
          );
          // Unmonitored rows dim their chips with the poster.
          const dimmed = monitored ? "contents" : "opacity-60";
          return (
            <Entity
              key={r.id}
              data-index={i}
              style={
                i === firstDrawn && startPad > 0
                  ? { marginTop: startPad }
                  : i === lastDrawn && endPad > 0
                    ? { marginBottom: endPad }
                    : undefined
              }
              as="li"
              id={`title-${r.id}`}
              // chrome-ok: a row of the cursor listbox above; Select and Combobox are pickers
              role="option"
              aria-selected={i === index}
              current={i === index && !phone}
              data-nav={`lib-${i + navOffset}`}
              data-monitored={monitored ? "on" : "off"}
              className={`${phone ? "min-h-16" : ""} ${monitored ? "" : "bg-background"}`}
              left={
                <>
                  {ticks && (
                    <TickBox
                      selection={selection}
                      id={r.id}
                      name={r.title}
                      tabIndex={-1}
                    />
                  )}
                  <span className={monitored ? "contents" : "opacity-55"}>
                    <TitlePoster
                      id={r.id}
                      hasPoster={r.has_poster}
                      size={phone ? "md" : "sm"}
                    />
                  </span>
                </>
              }
              right={
                <span className="flex flex-col items-end gap-1.5">
                  <span className="flex items-center gap-2">
                    <KindIcon
                      kind={r.kind}
                      className="shrink-0 text-muted-foreground"
                    />
                    <span
                      title={monitored ? "Monitored" : "Not monitored"}
                      data-monitor-mark={monitored ? "on" : "off"}
                    >
                      <MonitorMark monitored={monitored} />
                    </span>
                  </span>
                  {!phone && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {r.size > 0 ? size(r.size) : "—"}
                    </span>
                  )}
                </span>
              }
            >
              <Entity.Content
                fill
                title={
                  // The name gives way before the year, which is always shown.
                  <span className="flex min-w-0">
                    <span
                      data-title
                      className={`min-w-0 truncate ${monitored ? "" : "text-muted-foreground"}`}
                    >
                      {r.title}
                    </span>
                    {r.year ? (
                      <span className="ml-1.5 shrink-0 font-normal text-muted-foreground">
                        {r.year}
                      </span>
                    ) : null}
                  </span>
                }
                description={
                  <span className="flex flex-col gap-1">
                    <FitLine
                      key={line.text}
                      data-state-line=""
                      text={line.text}
                      short={line.short}
                      className={toneText[line.tone]}
                    />
                    <span className={dimmed}>{chips}</span>
                  </span>
                }
              />
            </Entity>
          );
        })}
      </Entity.List>
      {foot}
    </div>
  );
}
