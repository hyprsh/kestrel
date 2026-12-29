// chrome: domain-visual
// The Library: posters in a grid that is one cursor listbox, drawn a screenful at a time. A card has the poster, the
// title and a line saying why the Title is in its state (toned by it); a desktop's also has its year and tick box. A
// phone has three to a row and takes TitleRows instead to tick.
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
import type { Selection } from "../selection";
import { FitLine } from "./FitLine";
import { MonitorMark } from "./MonitorToggle";
import { isMonitoredRow, stateLine, toneText } from "./rowState";
import { TickBox } from "./TickBox";
import { useWindowedRows } from "./TitleRows";

/** A desktop's card is at least this wide, with this gap to the next; the grid pads this much at each side. */
const CARD = 150;
const GAP = 12;
const PAD = 16;
/** Without a measured width (before the first layout), as on a laptop. */
const COLUMNS = 6;
/** A phone's cards to a row, however wide. */
const PHONE_COLUMNS = 3;
/** A row is its poster, half as tall again as the card is wide, and this: the two lines of text and the spacing. */
const UNDER = { desktop: 54, phone: 56 };

/** How many cards a row holds in a grid this wide. */
const fit = (width: number) =>
  width > 0
    ? Math.max(1, Math.floor((width - 2 * PAD + GAP) / (CARD + GAP)))
    : COLUMNS;

export type GridLayout = { width: number; columns: number };
export const gridLayout = (): GridLayout => ({ width: 0, columns: COLUMNS });

export function TitleGrid({
  rows,
  index,
  loading,
  grabs,
  now,
  selection,
  listRef,
  onPick,
  lead,
  navOffset = 0,
  activeId,
  foot,
  scrollMemory,
  layout,
  phone = false,
}: {
  rows: TitleRow[];
  /** The cursor's Title. */
  index: number;
  loading: boolean;
  grabs: Map<number, QueueItem[]>;
  now: number;
  selection: Selection;
  /** The scroller, which holds the listbox. */
  listRef: RefObject<HTMLDivElement | null>;
  onPick: (row: TitleRow) => void;
  /** Rows above the Titles in the same listbox (the Episode and Season results of the filter). */
  lead?: ReactNode;
  /** How many options come before the Titles, so `data-nav` numbers keep running. */
  navOffset?: number;
  /** The cursor's option when it is on one of the `lead` rows. */
  activeId?: string;
  /** Last in the scroller, so a sticky ActionBar for the ticked Titles rests at its foot. */
  foot?: ReactNode;
  /** Where the grid was scrolled to, kept by the screen while the grid is gone, and put back. */
  scrollMemory: RefObject<number>;
  /**
   * Kept at the grid's width and the number of cards in a row: the arrow keys go by the row, and a grid drawn again (back
   * from a Title's page) starts at the right width, so its scroll position means what it meant.
   */
  layout: { current: GridLayout };
  phone?: boolean;
}) {
  const [width, setWidth] = useState(layout.current.width);
  const cols = phone ? PHONE_COLUMNS : fit(width);
  layout.current = { width, columns: cols };
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [listRef]);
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
  // Where the Titles start in the scroller: below the `lead` rows.
  const [topOffset, setTopOffset] = useState(0);
  const around = 2 * PAD + (cols - 1) * GAP;
  const card =
    width > 0
      ? (width - around) / cols
      : phone
        ? (window.innerWidth - around) / cols
        : CARD;
  const { virtualizer, items, total } = useWindowedRows(
    Math.ceil(rows.length / cols),
    listRef,
    index < 0 ? -1 : Math.floor(index / cols),
    phone,
    topOffset,
    scrollMemory.current,
    Math.round(card * 1.5) + (phone ? UNDER.phone : UNDER.desktop),
    // A phone's list keeps its own place.
    phone,
    // A desktop's row is many cards: fewer of them around the view than a list draws rows.
    { cursor: index, overscan: phone ? 8 : 2 },
  );
  // Heights measured at another width are wrong for every row, drawn or not.
  useLayoutEffect(() => virtualizer.measure(), [width]);
  useLayoutEffect(() => {
    const scroller = listRef.current;
    const list = scroller?.querySelector<HTMLElement>("[role=listbox]");
    if (!list || !scroller) return;
    list
      .querySelectorAll<HTMLElement>("[data-index]")
      .forEach((el) => virtualizer.measureElement(el));
    const leads = list.querySelector<HTMLElement>("[data-lead]");
    const top =
      list.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop +
      (leads?.offsetHeight ?? 0);
    setTopOffset((t) => (Math.abs(t - top) > 1 ? top : t));
  });
  const drawn = items
    ? items.map((v) => v.index)
    : Array.from({ length: Math.ceil(rows.length / cols) }, (_, i) => i);
  const startPad = items && items.length > 0 ? items[0].start - topOffset : 0;
  const endPad =
    items && items.length > 0
      ? Math.max(0, total + topOffset - items[items.length - 1].end)
      : 0;
  const grid = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };
  const cardsOf = (at: number) =>
    rows.slice(at * cols, (at + 1) * cols).map((r, n) => {
      const i = at * cols + n;
      const line = stateLine(r, grabs.get(r.id) ?? [], now);
      const monitored = isMonitoredRow(r);
      if (phone)
        return (
          <div
            key={r.id}
            id={`title-${r.id}`}
            // chrome-ok: an option of the cursor listbox
            role="option"
            aria-selected={i === index}
            data-nav={`lib-${i + navOffset}`}
            className="flex min-w-0 cursor-pointer flex-col gap-1"
          >
            <TitlePoster id={r.id} hasPoster={r.has_poster} size="fill" />
            <span className="truncate text-sm font-medium">{r.title}</span>
            <span className={`truncate text-xs ${toneText[line.tone]}`}>
              {line.short ?? line.text}
            </span>
          </div>
        );
      return (
        <div
          key={r.id}
          id={`title-${r.id}`}
          // chrome-ok: a card of the cursor listbox; Select and Combobox are pickers
          role="option"
          aria-selected={i === index}
          aria-current={i === index ? "true" : undefined}
          data-state={i === index ? "selected" : undefined}
          data-nav={`lib-${i + navOffset}`}
          data-monitored={monitored ? "on" : "off"}
          className="group flex min-w-0 cursor-pointer flex-col gap-1 rounded-xl p-1 data-[state=selected]:bg-muted data-[state=selected]:ring-2 data-[state=selected]:ring-ring"
        >
          <span className="relative block">
            <span className={monitored ? "contents" : "opacity-55"}>
              <TitlePoster id={r.id} hasPoster={r.has_poster} size="fill" />
            </span>
            {/* Shown once it is wanted: under the pointer, on a touch screen, or while any Title is ticked. */}
            <span
              className={`absolute top-1.5 left-1.5 rounded-md bg-background/90 p-1 group-hover:opacity-100 pointer-coarse:opacity-100 ${selection.count > 0 ? "" : "opacity-0"}`}
            >
              <TickBox
                selection={selection}
                id={r.id}
                name={r.title}
                tabIndex={-1}
              />
            </span>
            <span
              title={monitored ? "Monitored" : "Not monitored"}
              data-monitor-mark={monitored ? "on" : "off"}
              className={
                monitored
                  ? "sr-only"
                  : "absolute top-1.5 right-1.5 rounded-md bg-background/90 p-1"
              }
            >
              <MonitorMark monitored={monitored} />
            </span>
          </span>
          {/* The name gives way before the year, which is always shown. */}
          <span className="flex min-w-0 text-sm font-medium">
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
          <FitLine
            key={line.text}
            data-state-line=""
            text={line.text}
            short={line.short}
            className={`text-xs ${toneText[line.tone]}`}
          />
        </div>
      );
    });
  return (
    <div
      ref={listRef}
      className={`min-h-0 flex-1 overflow-auto dock-clear ${phone ? "" : "pt-1"}`}
    >
      <div
        // chrome-ok: a cursor listbox (aria-activedescendant) over a grid of cards; no component is one, Select and Combobox are pickers
        role="listbox"
        aria-label="Library"
        aria-busy={loading || undefined}
        aria-activedescendant={
          activeId ?? (rows[index] ? `title-${rows[index].id}` : undefined)
        }
        tabIndex={0}
        className={`outline-none ${phone ? "" : "px-3"}`}
        onClick={(e) => {
          // One handler for the listbox: cards are plain options, so Tab has one stop and aria-activedescendant stays valid.
          const id = (e.target as Element).closest('[role="option"]')?.id;
          const r = rows.find((x) => `title-${x.id}` === id);
          if (r) onPick(r);
        }}
      >
        {loading && (
          <div
            aria-hidden
            className={`grid gap-3 ${phone ? "p-4" : ""}`}
            style={grid}
          >
            {Array.from({ length: cols * 2 }, (_, i) => (
              <div key={i} className="flex flex-col gap-2 p-1">
                <PosterSkeleton size="fill" />
                <Skeleton width="60%" height={14} />
              </div>
            ))}
          </div>
        )}
        {lead && (
          <div data-lead="" role="presentation">
            <Entity.List role="presentation">{lead}</Entity.List>
          </div>
        )}
        {startPad > 0 && <div aria-hidden style={{ height: startPad }} />}
        {drawn.map((at) => (
          <div
            key={at}
            role="presentation"
            data-index={at}
            className={`grid gap-x-3 ${phone ? "px-4 pb-4" : "pb-3"} ${phone && at === 0 ? "pt-3" : ""}`}
            style={grid}
          >
            {cardsOf(at)}
          </div>
        ))}
        {endPad > 0 && <div aria-hidden style={{ height: endPad }} />}
      </div>
      {foot}
    </div>
  );
}
