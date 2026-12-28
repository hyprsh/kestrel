// Stacked columns on one y scale: a tooltip on hover and focus, one Tab stop with arrow keys, and a table view. With
// `onOpen` a column and each of its parts open something; where columns are too narrow to hit, a press on the plot picks
// the nearest one and pins its tooltip, which holds the Open buttons.
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { Button } from "./Button";

export type Series = { key: string; label: string; tone?: "success" | "error" };
export type Column = { label: string; values: Record<string, number> };

type Props = {
  series: Series[];
  data: Column[];
  /** The plot's height in px. */
  height: number;
  "aria-label": string;
  valueFormatter?: (v: number) => string;
  onOpen?: (datum: Column, seriesKey?: string) => void;
};

// The hues of the Overview's legend.
const tones = { success: "bg-green-600", error: "bg-destructive" };
const colour = (s: Series) => (s.tone ? tones[s.tone] : "bg-primary");
const amount = (d: Column, s: Series) => Math.max(0, d.values[s.key] || 0);

/** Steps of 1, 2 or 5 times a power of ten from 0, at most five, the last at or above `max`. */
function ticksOf(max: number): number[] {
  if (!(max > 0)) return [0, 1];
  const mag = 10 ** Math.floor(Math.log10(max));
  const step =
    mag *
    ([0.1, 0.2, 0.5, 1, 2, 5, 10].find(
      (s) => Math.ceil(max / (s * mag) - 1e-9) <= 4,
    ) ?? 10);
  return Array.from({ length: Math.ceil(max / step - 1e-9) + 1 }, (_, i) =>
    Number((i * step).toPrecision(12)),
  );
}

const short = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumFractionDigits: 1,
});
const plain = new Intl.NumberFormat();

export function ColumnChart({
  series,
  data,
  height,
  valueFormatter,
  onOpen,
  "aria-label": label,
}: Props) {
  const fmt = valueFormatter ?? ((v: number) => plain.format(v));
  const [table, setTable] = useState(false);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [roving, setRoving] = useState(0);
  const [width, setWidth] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const plot = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  // A tap's click lands on whatever is under the finger once it lifts, which can be the tooltip it just pinned.
  const tapped = useRef<{ t: number; x: number; y: number } | null>(null);
  const tipBox = useRef<HTMLDivElement>(null);
  const n = data.length;

  useEffect(() => {
    const el = plot.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [table]);
  const touch =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse), (max-width: 639px)").matches;
  const pick = !!onOpen && width > 0 && width / n < (touch ? 44 : 24);
  const pinned = pick && picked !== null && picked < n ? picked : null;
  const shown = pinned ?? hovered ?? focused;
  const active = shown !== null && shown < n ? shown : null;

  // Escape, or a press or focus anywhere else, closes a pinned tooltip.
  useEffect(() => {
    if (pinned === null) return;
    const away = (e: Event) => {
      if (e.target instanceof Node && !root.current?.contains(e.target))
        setPicked(null);
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Focus inside the tooltip goes back to its column, not to the page.
      if (tipBox.current?.contains(document.activeElement))
        plot.current
          ?.querySelector<HTMLElement>(`[data-index="${pinned}"]`)
          ?.focus({ preventScroll: true });
      setPicked(null);
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
      document.removeEventListener("keydown", escape);
    };
  }, [pinned]);

  const total = (d: Column) => series.reduce((sum, s) => sum + amount(d, s), 0);
  const ticks = ticksOf(Math.max(0, ...data.map(total)));
  const max = ticks[ticks.length - 1]!;
  const name = (d: Column) =>
    `${d.label}: ${series.map((s) => `${fmt(amount(d, s))} ${s.label}`).join(", ")}`;
  const partName = (d: Column, s: Series) =>
    `Open ${d.label} ${s.label}: ${fmt(amount(d, s))}`;
  /** The parts of a column that open on their own: only where there is more than one series to tell apart. */
  const parts = (d: Column) =>
    onOpen && series.length > 1 ? series.filter((s) => amount(d, s) > 0) : [];

  const focusColumn = (i: number) =>
    plot.current
      ?.querySelector<HTMLElement>(`[data-index="${i}"]`)
      ?.focus({ preventScroll: true });
  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    const i = Number(t.dataset.index ?? t.dataset.column);
    if (Number.isNaN(i)) return;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      // Up goes from a column into its parts, bottom to top, and Down comes back.
      const marks = Array.from(
        t.parentElement!.querySelectorAll<HTMLElement>("[data-column]"),
      );
      const at = marks.indexOf(t);
      const to = e.key === "ArrowUp" ? marks[at + 1] : marks[at - 1];
      e.preventDefault();
      if (to) to.focus();
      else if (e.key === "ArrowDown" && at === 0) focusColumn(i);
      return;
    }
    const to =
      e.key === "ArrowRight"
        ? Math.min(n - 1, i + 1)
        : e.key === "ArrowLeft"
          ? Math.max(0, i - 1)
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? n - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    focusColumn(to);
  };
  const pickAt = (e: PointerEvent) => {
    const box = plot.current!.getBoundingClientRect();
    const i = Math.max(
      0,
      Math.min(n - 1, Math.floor(((e.clientX - box.left) / box.width) * n)),
    );
    setPicked(i);
    setRoving(i);
    focusColumn(i);
  };

  // Every nth label, counted back from the last, each kept inside the plot: one that would then touch its neighbour is
  // dropped.
  const textWidth = Math.max(1, ...data.map((d) => d.label.length)) * 7;
  const slotWidth = width / n;
  const every = Math.max(1, Math.ceil((textWidth + 8) / slotWidth));
  const xLabels: { at: number; left: number }[] = [];
  for (let i = n - 1; width > 0 && i >= 0; i -= every) {
    const left = Math.max(
      0,
      Math.min((i + 0.5) * slotWidth - textWidth / 2, width - textWidth),
    );
    if (!xLabels[0] || left + textWidth + 8 <= xLabels[0].left)
      xLabels.unshift({ at: i, left });
  }
  const gutter = Math.max(...ticks.map((t) => short.format(t).length)) * 7 + 12;

  const opener = (
    d: Column,
    s: Series | undefined,
    props: Record<string, unknown>,
    children?: ReactNode,
    key?: string,
  ) => (
    <button
      key={key}
      type="button"
      {...props}
      onClick={() => {
        setPicked(null);
        onOpen!(d, s?.key);
      }}
    >
      {children}
    </button>
  );

  const rows = (
    <table
      aria-label={label}
      className="w-full text-xs tabular-nums [&_td]:px-2 [&_td]:py-1.5 [&_td]:text-right [&_th]:px-2 [&_th]:py-1.5 [&_tr]:border-b"
    >
      <thead>
        <tr>
          <th scope="col" className="text-left">
            Label
          </th>
          {series.map((s) => (
            <th key={s.key} scope="col" className="text-right">
              {s.label}
            </th>
          ))}
          <th scope="col" className="text-right">
            Total
          </th>
        </tr>
      </thead>
      <tbody>
        {data.map((d) => (
          <tr key={d.label}>
            {/* Out of sight the table holds no buttons, so there is no second set of Tab stops. */}
            <th scope="row" className="text-left font-normal">
              {table && onOpen
                ? opener(
                    d,
                    undefined,
                    { className: "underline", "aria-label": `Open ${name(d)}` },
                    d.label,
                  )
                : d.label}
            </th>
            {series.map((s) => (
              <td key={s.key}>
                {table && parts(d).includes(s)
                  ? opener(
                      d,
                      s,
                      { className: "underline", "aria-label": partName(d, s) },
                      fmt(amount(d, s)),
                    )
                  : fmt(amount(d, s))}
              </td>
            ))}
            <td>{fmt(total(d))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  const tip = !table && active !== null ? data[active]! : null;

  return (
    <div ref={root} className="relative flex w-full min-w-0 flex-col gap-2">
      <Button
        variant="tertiary"
        size="small"
        className="self-end text-muted-foreground"
        onClick={() => setTable(!table)}
      >
        {table ? "View as Chart" : "View as Table"}
      </Button>
      {!table && (
        <div
          className="grid gap-x-2 pt-2"
          style={{ gridTemplateColumns: `${gutter}px minmax(0, 1fr)` }}
        >
          <div
            aria-hidden
            className="relative text-xs text-muted-foreground tabular-nums"
            style={{ height }}
          >
            {ticks.map((t) => (
              <span
                key={t}
                className="absolute right-0 translate-y-1/2 whitespace-nowrap"
                style={{ bottom: `${(t / max) * 100}%` }}
              >
                {short.format(t)}
              </span>
            ))}
          </div>
          <div className="min-w-0">
            <div
              ref={plot}
              role="group"
              aria-label={label}
              className={cn(
                "relative flex",
                pick && "cursor-pointer touch-pan-y select-none",
              )}
              style={{ height }}
              onKeyDown={onKeyDown}
              onPointerDown={(e) => {
                if (!pick || e.button !== 0) return;
                e.preventDefault();
                dragging.current = true;
                e.currentTarget.setPointerCapture?.(e.pointerId);
                pickAt(e);
              }}
              onPointerMove={(e) => dragging.current && pickAt(e)}
              onPointerUp={(e) => {
                if (dragging.current && e.pointerType !== "mouse")
                  tapped.current = {
                    t: Date.now(),
                    x: e.clientX,
                    y: e.clientY,
                  };
                dragging.current = false;
              }}
              onPointerCancel={() => (dragging.current = false)}
            >
              {ticks.map((t) => (
                <span
                  key={t}
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 border-t border-foreground/10"
                  style={{ bottom: `${(t / max) * 100}%` }}
                />
              ))}
              {data.map((d, i) => {
                const slot = {
                  "data-index": i,
                  tabIndex: Math.min(roving, n - 1) === i ? 0 : -1,
                };
                const cover = cn(
                  "absolute inset-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  pick && "pointer-events-none",
                );
                let bottom = 0;
                const stack = series.flatMap((s) => {
                  const part = {
                    s,
                    bottom,
                    height: (amount(d, s) / max) * height,
                  };
                  bottom += part.height;
                  return amount(d, s) > 0 ? [part] : [];
                });
                return (
                  <div
                    key={d.label}
                    className={cn(
                      "relative h-full min-w-0 flex-1 rounded-sm",
                      active === i && "bg-muted",
                    )}
                    onMouseEnter={() => setHovered(i)}
                    onMouseLeave={() => setHovered(null)}
                    onFocus={() => {
                      setFocused(i);
                      setRoving(i);
                      setPicked((p) => (p === null ? p : i));
                    }}
                    onBlur={() => setFocused(null)}
                  >
                    <div
                      aria-hidden
                      className="absolute inset-y-0 left-1/2 w-6 max-w-[calc(100%-2px)] -translate-x-1/2"
                    >
                      {stack.map((p, at) => (
                        <span
                          key={p.s.key}
                          className={cn(
                            "absolute inset-x-0",
                            colour(p.s),
                            at === stack.length - 1 && "rounded-t",
                          )}
                          style={{
                            bottom: p.bottom + (at > 0 ? 2 : 0),
                            height: Math.max(2, p.height - (at > 0 ? 2 : 0)),
                          }}
                        />
                      ))}
                    </div>
                    {onOpen ? (
                      opener(d, undefined, {
                        ...slot,
                        className: cn(cover, "cursor-pointer"),
                        "aria-label": `Open ${name(d)}`,
                      })
                    ) : (
                      <div
                        role="img"
                        {...slot}
                        aria-label={name(d)}
                        className={cover}
                      />
                    )}
                    {parts(d).length > 0 && (
                      <div className="pointer-events-none absolute inset-y-0 left-1/2 w-6 max-w-full -translate-x-1/2">
                        {stack.map((p) => {
                          const props = {
                            "data-column": i,
                            tabIndex: -1,
                            "aria-label": partName(d, p.s),
                            // A part under 8px is no target for a pointer: the column takes the press.
                            className: cn(
                              "absolute inset-x-0 cursor-pointer outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring",
                              !pick && p.height >= 8 && "pointer-events-auto",
                            ),
                            style: { bottom: p.bottom, height: p.height },
                          };
                          return opener(d, p.s, props, undefined, p.s.key);
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div
              aria-hidden
              className="relative mt-2 h-4 text-xs text-muted-foreground tabular-nums"
            >
              {xLabels.map(({ at, left }) => (
                <span
                  key={data[at]!.label}
                  className="absolute top-0 text-center whitespace-nowrap"
                  style={{ left, width: textWidth }}
                >
                  {data[at]!.label}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
      {/* A table keeps its own size whatever it is given, so the box around it is what is hidden. */}
      <div className={table ? undefined : "sr-only"}>{rows}</div>
      {tip && (
        // Hidden from assistive technology until pinned: the column's name carries the same figures.
        <div
          aria-hidden={pinned === null || undefined}
          role={pinned !== null ? "group" : undefined}
          aria-label={pinned !== null ? tip.label : undefined}
          ref={tipBox}
          onClickCapture={(e) => {
            const tap = tapped.current;
            tapped.current = null;
            if (
              tap &&
              Date.now() - tap.t < 800 &&
              Math.abs(e.clientX - tap.x) < 12 &&
              Math.abs(e.clientY - tap.y) < 12
            )
              e.stopPropagation();
          }}
          onPointerDown={(e) => e.preventDefault()}
          className={cn(
            "absolute top-0 z-(--z-tooltip) min-w-35 -translate-x-1/2 rounded-2xl bg-popover px-3 py-2 text-xs shadow-lg ring-1 ring-foreground/10",
            pinned === null && "pointer-events-none",
          )}
          style={{
            left: `clamp(70px, ${((active! + 0.5) / n) * 100}%, calc(100% - 70px))`,
          }}
        >
          <div className="mb-1 font-semibold">{tip.label}</div>
          {[...series].reverse().map((s) => {
            const cells = (
              <>
                <span className={cn("size-2 shrink-0 rounded-xs", colour(s))} />
                <span className="flex-1 text-left">{s.label}</span>
                <span className="tabular-nums">{fmt(amount(tip, s))}</span>
              </>
            );
            return pinned !== null && parts(tip).includes(s) ? (
              opener(
                tip,
                s,
                {
                  className:
                    "flex w-full items-center gap-2 underline touch:min-h-11",
                  "aria-label": partName(tip, s),
                },
                cells,
                s.key,
              )
            ) : (
              <div key={s.key} className="flex items-center gap-2">
                {cells}
              </div>
            );
          })}
          <div className="mt-1 flex gap-4 border-t pt-1 font-semibold">
            <span className="flex-1">Total</span>
            <span className="tabular-nums">{fmt(total(tip))}</span>
          </div>
          {pinned !== null &&
            opener(
              tip,
              undefined,
              {
                className:
                  "mt-2 w-full rounded-xl bg-muted py-2 font-medium touch:min-h-11",
                "aria-label": `Open ${name(tip)}`,
              },
              "Open",
            )}
        </div>
      )}
    </div>
  );
}
