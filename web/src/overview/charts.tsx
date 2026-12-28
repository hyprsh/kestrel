// chrome: domain-visual
// The Overview's chart parts the screens share, in plain React: the legend, swatch and screen-reader table. Grabs per day, the
// download client's speed, Indexers and the release groups use ColumnChart and BarList. They follow the dataviz rules: thin marks, a 2px gap
// between touching marks, a 4px rounded data end on a square baseline, a legend for two or more series, status colours only
// for status, text in text tokens, and a tooltip on every mark that shows on hover and on keyboard focus. Every chart also
// has a text alternative: a summary in its label and a table for screen readers, so nothing is only in a tooltip.
import type { ReactNode } from "react";

/**
 * The colour classes of the marks: imported and failed take the success and error tones (as ColumnChart
 * does), and Library quality takes a teal ramp from its darkest (best) step.
 */
export const mark = {
  imported: "bg-green-600",
  failed: "bg-destructive",
  quality: [
    "bg-teal-800 dark:bg-teal-200",
    "bg-teal-600",
    "bg-teal-300 dark:bg-teal-900",
  ],
} as const;

/** A legend swatch: the mark's colour beside text in the text token. */
export function Swatch({
  className,
  round,
}: {
  className: string;
  round?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={`inline-block size-2.5 shrink-0 ${round ? "rounded-full" : "rounded-xs"} ${className}`}
    />
  );
}

export function Legend({
  items,
}: {
  items: { label: string; className: string; value?: string }[];
}) {
  return (
    <span className="text-xs inline-flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <Swatch className={i.className} />
          {i.label}
          {i.value !== undefined && (
            <span className="tabular-nums">{i.value}</span>
          )}
        </span>
      ))}
    </span>
  );
}

/** Screen readers' twin of a chart: its rows as a table, hidden from sight. */
export function ChartTable({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: string[];
  rows: ReactNode[][];
}) {
  return (
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) =>
                j === 0 ? (
                  <th key={j} scope="row">
                    {c}
                  </th>
                ) : (
                  <td key={j}>{c}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
