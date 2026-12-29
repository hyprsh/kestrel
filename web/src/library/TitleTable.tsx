// chrome: domain-visual
// The desktop's Library: shadcn's table as a cursor listbox. A row has its tick box, the poster, title and year, the
// kind, a line saying why the Title is in its state (toned by it), a chip per Slot, the monitor mark and the size on
// disk. A phone has TitleGrid, and TitleRows while ticking.
import {
  useLayoutEffect,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { TitleRow } from "../api/queries";
import type { QueueItem } from "../api/queue";
import { Skeleton } from "../components/Skeleton";
import { PosterSkeleton, TitlePoster } from "../poster";
import type { Selection } from "../selection";
import { size } from "./bits";
import { FitLine } from "./FitLine";
import { MonitorMark } from "./MonitorToggle";
import { rowChips } from "./rowChips";
import { isMonitoredRow, stateLine, toneText } from "./rowState";
import { SlotPills } from "./SlotPills";
import { TickBox } from "./TickBox";
import { useWindowedRows } from "./TitleRows";

/** The height of a table row, the poster's and its padding. */
const TABLE_ROW = 73;

/**
 * The end of a row that spans the table: its first cell spans the four columns every width shows, and these stand in the
 * type, monitored and size columns, hidden with them. A span over a hidden column would add a column of its own.
 */
export const restCells = (
  <>
    <TableCell className="p-0 max-[90rem]:hidden" />
    <TableCell className="p-0 max-xl:hidden" />
    <TableCell className="p-0 max-lg:hidden" />
  </>
);

export function TitleTable({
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
  single = false,
  profileName,
  onOpenSlot,
  foot,
  scroll,
}: {
  rows: TitleRow[];
  /** The cursor's row. */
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
  /** Whether no Title in the Library has more than one Slot: the chips then drop the Slot name. */
  single?: boolean;
  profileName?: (key: string) => string;
  /** Opens the Title at one of its Slots (a chip's popover and the "+N" list go there). */
  onOpenSlot?: (row: TitleRow, slot: string) => void;
  /** Last in the scroller, so a sticky ActionBar for the ticked Titles rests at its foot. */
  foot?: ReactNode;
  /** The scroll position, kept by the screen: the table is gone while a Title's page is open. */
  scroll?: { current: number };
}) {
  useLayoutEffect(() => {
    if (listRef.current && scroll) listRef.current.scrollTop = scroll.current;
  }, []);
  // Where the Titles start in the scroller: below the header and the `lead` rows.
  const [topOffset, setTopOffset] = useState(0);
  const { virtualizer, items, total } = useWindowedRows(
    rows.length,
    listRef,
    index,
    false,
    topOffset,
    scroll?.current,
    TABLE_ROW,
  );
  useLayoutEffect(() => {
    const scroller = listRef.current;
    const list = scroller?.querySelector<HTMLElement>("[role=listbox]");
    if (!list || !scroller) return;
    list
      .querySelectorAll<HTMLElement>("[data-index]")
      .forEach((el) => virtualizer.measureElement(el));
    let above = 0;
    list
      .querySelectorAll<HTMLElement>("[data-lead]")
      .forEach((el) => (above += el.offsetHeight));
    const top =
      list.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top +
      scroller.scrollTop +
      above;
    setTopOffset((t) => (Math.abs(t - top) > 1 ? top : t));
  });
  const drawn = items ? items.map((v) => v.index) : rows.map((_, i) => i);
  const startPad = items && items.length > 0 ? items[0].start - topOffset : 0;
  const endPad =
    items && items.length > 0
      ? Math.max(0, total - items[items.length - 1].end)
      : 0;
  // The rows not drawn still take their height, as one empty row on each side.
  const gap = (height: number) =>
    height > 0 && (
      <tr aria-hidden style={{ height }}>
        <td colSpan={4} />
        {restCells}
      </tr>
    );
  return (
    <div
      ref={listRef}
      onScroll={(e) => {
        if (scroll) scroll.current = e.currentTarget.scrollTop;
      }}
      className="min-h-0 flex-1 overflow-auto dock-clear"
    >
      {/* Fixed widths, so the columns do not shift as other rows are drawn. */}
      <Table role="presentation" className="table-fixed">
        {/* The column names are for the eye: a row's text already says what each part is. */}
        <TableHeader aria-hidden>
          <TableRow>
            <TableHead className="w-10" />
            {/* The name takes what the others leave. */}
            <TableHead>Title</TableHead>
            <TableHead className="w-24 max-[90rem]:hidden">Type</TableHead>
            <TableHead className="w-36 md:w-40 xl:w-52">Status</TableHead>
            <TableHead className="w-48">Versions</TableHead>
            <TableHead className="w-12 max-xl:hidden" />
            <TableHead className="w-20 text-right max-lg:hidden">
              Size
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          // chrome-ok: a cursor listbox (aria-activedescendant) over table rows; no component is one, Select and Combobox are pickers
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
              <TableRow key={i} aria-hidden>
                <TableCell />
                <TableCell colSpan={3}>
                  <span className="flex items-center gap-3">
                    <PosterSkeleton size="sm" />
                    <Skeleton width="40%" height={16} />
                  </span>
                </TableCell>
                {restCells}
              </TableRow>
            ))}
          {lead}
          {gap(startPad)}
          {drawn.map((i) => {
            const r = rows[i];
            const g = grabs.get(r.id) ?? [];
            const line = stateLine(r, g, now);
            const monitored = isMonitoredRow(r);
            return (
              <TableRow
                key={r.id}
                data-index={i}
                id={`title-${r.id}`}
                // chrome-ok: a row of the cursor listbox above; Select and Combobox are pickers
                role="option"
                aria-selected={i === index}
                aria-current={i === index ? "true" : undefined}
                data-state={i === index ? "selected" : undefined}
                data-nav={`lib-${i + navOffset}`}
                data-monitored={monitored ? "on" : "off"}
                className="cursor-pointer"
              >
                <TableCell>
                  <TickBox
                    selection={selection}
                    id={r.id}
                    name={r.title}
                    tabIndex={-1}
                  />
                </TableCell>
                {/* The name gives way before the year, which is always shown. */}
                <TableCell>
                  <span className="flex items-center gap-3">
                    <span className={monitored ? "contents" : "opacity-55"}>
                      <TitlePoster
                        id={r.id}
                        hasPoster={r.has_poster}
                        size="sm"
                      />
                    </span>
                    <span className="flex min-w-0 font-medium">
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
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground max-[90rem]:hidden">
                  {r.kind === "series" ? "Series" : "Movie"}
                </TableCell>
                <TableCell>
                  <FitLine
                    key={line.text}
                    data-state-line=""
                    text={line.text}
                    short={line.short}
                    className={toneText[line.tone]}
                  />
                </TableCell>
                {/* Unmonitored rows dim their chips with the poster. */}
                <TableCell className={monitored ? "" : "opacity-60"}>
                  <SlotPills
                    chips={rowChips(r, g, {
                      single,
                      profileName,
                      now,
                      onOpen: onOpenSlot && ((slot) => onOpenSlot(r, slot)),
                    })}
                    max={4}
                    align="start"
                    tabIndex={-1}
                    label={`${r.title} Versions`}
                  />
                </TableCell>
                <TableCell className="max-xl:hidden">
                  <span
                    title={monitored ? "Monitored" : "Not monitored"}
                    data-monitor-mark={monitored ? "on" : "off"}
                  >
                    <MonitorMark monitored={monitored} />
                  </span>
                </TableCell>
                <TableCell className="text-right text-muted-foreground tabular-nums max-lg:hidden">
                  {r.size > 0 ? size(r.size) : "—"}
                </TableCell>
              </TableRow>
            );
          })}
          {gap(endPad)}
        </TableBody>
      </Table>
      {foot}
    </div>
  );
}
