// A month of days that each list their entries (not a date picker). The days are a grid with one Tab stop; Tab from a day
// walks its entries. Under 640px of its own width each day shows dots, and the selected day's entries list below.
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { Button } from "./Button";

export type MonthViewEntry = {
  key: string;
  date: Date;
  label: ReactNode;
  tone: "success" | "info" | "warning" | "error" | "neutral";
  /** A ring in place of a dot. */
  outline?: boolean;
  onOpen: () => void;
};

type Props = {
  label: string;
  /** Any day of the month shown. */
  month: Date;
  onMonthChange: (month: Date) => void;
  entries: MonthViewEntry[];
  onDayOpen: (day: Date) => void;
};

const PER_DAY = 3;
// The hues of the Slot legend under it.
const marks = {
  success: "bg-green-600",
  info: "bg-blue-600",
  warning: "bg-amber-500",
  error: "bg-destructive",
  neutral: "bg-muted-foreground",
};
const rings = {
  success: "border-green-600",
  info: "border-blue-600",
  warning: "border-amber-500",
  error: "border-destructive",
  neutral: "border-muted-foreground",
};

const titles = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
});
const shortDay = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const longDay = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const full = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
});

const add = (d: Date, days: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
const monthStart = (d: Date, n = 0) =>
  new Date(d.getFullYear(), d.getMonth() + n, 1);
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Days since Monday. */
const column = (d: Date) => (d.getDay() + 6) % 7;

/** The weeks of `month`, Monday first, from the week of the 1st to the week of its last day. */
function weeksOf(month: Date): Date[][] {
  const first = monthStart(month);
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const start = add(first, -column(first));
  return Array.from({ length: Math.ceil((column(first) + days) / 7) }, (_, w) =>
    Array.from({ length: 7 }, (_, c) => add(start, w * 7 + c)),
  );
}

function Mark({ entry }: { entry: MonthViewEntry }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        entry.outline
          ? cn("border-[1.5px]", rings[entry.tone])
          : marks[entry.tone],
      )}
    />
  );
}

function Entry({
  entry,
  tab,
  className,
}: {
  entry: MonthViewEntry;
  tab: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      tabIndex={tab ? 0 : -1}
      onClick={entry.onOpen}
      className={cn(
        "flex min-h-6 w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <Mark entry={entry} />
      <span className="truncate">{entry.label}</span>
    </button>
  );
}

export function MonthView({
  label,
  month: shown,
  onMonthChange,
  entries,
  onDayOpen,
}: Props) {
  const month = monthStart(shown);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<Date | null>(null);
  const [narrow, setNarrow] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  // The day to focus once a change of month has drawn it.
  const pending = useRef<Date | null>(null);

  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => setNarrow(el.clientWidth > 0 && el.clientWidth < 640);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const weeks = weeksOf(month);
  const byDay = new Map<string, MonthViewEntry[]>();
  for (const e of entries)
    byDay.set(iso(e.date), [...(byDay.get(iso(e.date)) ?? []), e]);
  const today = new Date();
  const onGrid = (d: Date) => d >= weeks[0]![0]! && d <= weeks.at(-1)![6]!;
  // The Tab stop: the focused day while it is on the grid, else today, else the 1st.
  const tabDay = iso(
    focus && onGrid(focus)
      ? focus
      : today.getMonth() === month.getMonth() &&
          today.getFullYear() === month.getFullYear()
        ? today
        : month,
  );

  const cellOf = (d: Date) =>
    grid.current?.querySelector<HTMLElement>(`[data-day="${iso(d)}"]`);
  useEffect(() => {
    if (!pending.current) return;
    cellOf(pending.current)?.focus();
    pending.current = null;
  });

  const activate = (d: Date) => (narrow ? setSelected(iso(d)) : onDayOpen(d));
  const goTo = (d: Date) => {
    setFocus(d);
    const cell = onGrid(d) && cellOf(d);
    if (cell) return cell.focus();
    pending.current = d;
    onMonthChange(monthStart(d));
  };
  const onKeyDown = (e: KeyboardEvent, d: Date) => {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey)
      return;
    const steps: Record<string, number> = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: 7,
      ArrowUp: -7,
      Home: -column(d),
      End: 6 - column(d),
    };
    if (e.key === "PageUp" || e.key === "PageDown") {
      // The shown month moves, and focus lands on the same day number, or the month's last.
      const next = monthStart(month, e.key === "PageUp" ? -1 : 1);
      const last = new Date(
        next.getFullYear(),
        next.getMonth() + 1,
        0,
      ).getDate();
      pending.current = new Date(
        next.getFullYear(),
        next.getMonth(),
        Math.min(d.getDate(), last),
      );
      setFocus(pending.current);
      onMonthChange(next);
    } else if (e.key === "Enter" || e.key === " ") activate(d);
    else if (e.key in steps) goTo(add(d, steps[e.key]!));
    else return;
    e.preventDefault();
  };

  const chosen = weeks.flat().find((d) => iso(d) === selected);

  return (
    <div ref={root} className="flex w-full min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 aria-live="polite" className="text-xl font-semibold tracking-tight">
          {titles.format(month)}
        </h2>
        <div className="flex items-center gap-1">
          <Button
            svgOnly
            variant="tertiary"
            size="small"
            aria-label="Previous Month"
            onClick={() => onMonthChange(monthStart(month, -1))}
          >
            <ChevronLeft />
          </Button>
          <Button
            svgOnly
            variant="tertiary"
            size="small"
            aria-label="Next Month"
            onClick={() => onMonthChange(monthStart(month, 1))}
          >
            <ChevronRight />
          </Button>
          <Button
            size="small"
            onClick={() => {
              setFocus(today);
              onMonthChange(monthStart(today));
            }}
          >
            Today
          </Button>
        </div>
      </div>
      <div
        ref={grid}
        role="grid"
        aria-label={`${label}, ${titles.format(month)}`}
        className="overflow-hidden rounded-2xl border bg-card"
      >
        <div
          role="row"
          className="grid grid-cols-7 bg-muted text-xs font-medium text-muted-foreground"
        >
          {weeks[0]!.map((d) => (
            <div
              key={iso(d)}
              role="columnheader"
              className={cn("px-2 py-1.5", narrow && "text-center")}
            >
              <span aria-hidden>{shortDay.format(d)}</span>
              <span className="sr-only">{longDay.format(d)}</span>
            </div>
          ))}
        </div>
        {weeks.map((week) => (
          <div
            key={iso(week[0]!)}
            role="row"
            className="grid grid-cols-7 border-t"
          >
            {week.map((d) => {
              const key = iso(d);
              const list = byDay.get(key) ?? [];
              const isToday = key === iso(today);
              const tab = key === tabDay;
              const more = list.length - PER_DAY;
              return (
                <div
                  key={key}
                  role="gridcell"
                  data-day={key}
                  tabIndex={tab ? 0 : -1}
                  aria-label={`${full.format(d)}, ${list.length} ${list.length === 1 ? "entry" : "entries"}${isToday ? ", today" : ""}`}
                  aria-selected={narrow ? key === selected : undefined}
                  aria-current={isToday ? "date" : undefined}
                  className={cn(
                    "relative flex min-w-0 flex-col gap-1 border-l outline-none first:border-l-0 focus-visible:z-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    narrow
                      ? "min-h-11 items-center gap-0.5 px-0.5 py-1"
                      : "min-h-28 p-1.5",
                    d.getMonth() !== month.getMonth() &&
                      "bg-muted/50 text-muted-foreground",
                    key === selected && narrow && "bg-accent",
                  )}
                  onClick={(e) => {
                    // Entries and "+N more" act on their own.
                    if ((e.target as HTMLElement).closest("button")) return;
                    setFocus(d);
                    activate(d);
                  }}
                  onFocus={() => setFocus(d)}
                  onKeyDown={(e) => onKeyDown(e, d)}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
                      !narrow && "self-start",
                      isToday && "font-bold ring-2 ring-foreground ring-inset",
                      narrow &&
                        key === selected &&
                        "bg-primary text-primary-foreground",
                    )}
                  >
                    {d.getDate()}
                  </span>
                  {!narrow && list.length > 0 && (
                    <ul className="flex min-w-0 flex-col gap-0.5">
                      {list.slice(0, PER_DAY).map((e) => (
                        <li key={e.key} className="min-w-0">
                          <Entry entry={e} tab={tab} />
                        </li>
                      ))}
                      {more > 0 && (
                        <li>
                          <button
                            type="button"
                            tabIndex={tab ? 0 : -1}
                            aria-label={`+${more} more, ${full.format(d)}`}
                            className="min-h-6 w-full cursor-pointer rounded-md px-1 text-left text-xs font-medium text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={() => onDayOpen(d)}
                          >
                            +{more} more
                          </button>
                        </li>
                      )}
                    </ul>
                  )}
                  {narrow && (
                    <span aria-hidden className="flex h-2 gap-0.5">
                      {list.slice(0, PER_DAY).map((e) => (
                        <Mark key={e.key} entry={e} />
                      ))}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {narrow && (
        <div className="flex flex-col gap-2 text-sm">
          {chosen && <h3 className="font-semibold">{full.format(chosen)}</h3>}
          {chosen && byDay.has(iso(chosen)) ? (
            <ul className="flex flex-col gap-0.5">
              {byDay.get(iso(chosen))!.map((e) => (
                <li key={e.key}>
                  <Entry entry={e} tab className="min-h-11 px-2 text-sm" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">
              {chosen ? "No entries" : "Select a day to see its entries"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
