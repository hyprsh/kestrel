// Horizontal bars for ranking amounts, one row per item in the order given, scaled to the largest. With `columns` it is a
// table with more figures per row: where it is narrow they move to a second line under the label.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type BarItem = {
  key?: string;
  label: string;
  value: number;
  columns?: Record<string, ReactNode>;
};

/** Where an extra column shows: `first` moves under the label last. */
type Extra = { key: string; label: string; narrow?: "first" | "second" };

type Props = {
  items: BarItem[];
  "aria-label": string;
  /** Said after a value to a screen reader: "18 files imported". */
  unit: string;
  mono?: boolean;
  columns?: Extra[];
  labelHeader?: string;
  valueHeader?: string;
  onOpen?: (item: BarItem) => void;
};

const format = new Intl.NumberFormat().format;
// The table's width at which each column has room.
const column = {
  first: "hidden @sm:table-cell",
  second: "hidden @md:table-cell",
};
const under = { first: "@sm:hidden", second: "@md:hidden" };

export function BarList({
  items,
  unit,
  mono,
  columns,
  labelHeader,
  valueHeader,
  onOpen,
  "aria-label": name,
}: Props) {
  const max = Math.max(0, ...items.map((i) => i.value));
  const bar = (i: BarItem) => (
    <span aria-hidden className="block h-2 min-w-6 flex-1">
      {i.value > 0 && (
        <span
          className="block h-full min-w-0.5 rounded-r bg-primary"
          style={{ width: `${(i.value / max) * 100}%` }}
        />
      )}
    </span>
  );
  const value = (i: BarItem) => (
    <span className="shrink-0 text-right whitespace-nowrap text-muted-foreground tabular-nums">
      {format(i.value)}
      <span className="sr-only"> {unit}</span>
    </span>
  );
  const label = cn("block truncate", mono && "font-mono");

  if (!columns) {
    return (
      <ul role="list" aria-label={name} className="min-w-0 text-sm">
        {items.map((i) => (
          <li
            key={i.key ?? i.label}
            className="grid h-9 grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-center gap-3 px-2 touch:h-11"
          >
            <span className={label} title={i.label}>
              {i.label}
            </span>
            <span className="sr-only">, </span>
            {bar(i)}
            {value(i)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="@container min-w-0">
      <table
        aria-label={name}
        className="w-full text-sm [&_td]:px-1.5 [&_th]:px-1.5"
      >
        <thead className="text-xs text-muted-foreground">
          <tr className="h-8">
            <th scope="col" className="text-left font-medium">
              {labelHeader}
            </th>
            <th scope="col" className="text-right font-medium">
              {valueHeader}
            </th>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cn(
                  "text-right font-medium",
                  c.narrow && column[c.narrow],
                )}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            // A press anywhere on the row is the label button's.
            <tr
              key={i.key ?? i.label}
              className="h-9 cursor-pointer hover:bg-muted touch:h-11"
              onClick={(e) => {
                // A click that ends a text selection is only that.
                const selection = window.getSelection();
                if (
                  selection &&
                  !selection.isCollapsed &&
                  e.currentTarget.contains(selection.anchorNode)
                )
                  return;
                onOpen?.(i);
              }}
            >
              {/* No width of its own to insist on (max-w-0), so a long name is cut off and the figures keep their room. */}
              <th
                scope="row"
                className="w-2/5 max-w-0 rounded-l-xl text-left font-normal"
              >
                <button
                  type="button"
                  title={i.label}
                  className={cn(
                    label,
                    "max-w-full cursor-pointer rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                >
                  {i.label}
                </button>
                <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  {columns.map(
                    (c) =>
                      c.narrow && (
                        <span
                          key={c.key}
                          className={cn("whitespace-nowrap", under[c.narrow])}
                        >
                          {c.label} {i.columns?.[c.key]}
                        </span>
                      ),
                  )}
                </span>
              </th>
              <td>
                <span className="flex min-w-16 items-center gap-2">
                  {bar(i)}
                  {value(i)}
                </span>
              </td>
              {columns.map((c) => (
                <td
                  key={c.key}
                  className={cn(
                    "text-right whitespace-nowrap text-muted-foreground tabular-nums last:rounded-r-xl",
                    c.narrow && column[c.narrow],
                  )}
                >
                  {i.columns?.[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
