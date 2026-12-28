// Previous and next for a long set of results, with which of them are shown.
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef } from "react";
import { Button } from "./Button";

const number = new Intl.NumberFormat();

export function Pager({
  "aria-label": name,
  page,
  pageSize,
  total,
  onPageChange,
}: {
  "aria-label": string;
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  // What was last announced: only a change of page speaks, not the first show or a new total.
  const said = useRef<{ page: number; text: string } | null>(null);
  if (!(total > 0)) return null;
  const last = Math.max(1, Math.ceil(total / pageSize));
  const shown = Math.min(last, Math.max(1, Math.floor(page) || 1));
  const range = `${number.format((shown - 1) * pageSize + 1)}–${number.format(Math.min(shown * pageSize, total))} of ${number.format(total)}`;
  if (said.current?.page !== shown)
    said.current = {
      page: shown,
      text: said.current ? `Showing ${range}` : "",
    };
  return (
    <nav aria-label={name} className="flex items-center justify-end gap-3">
      <span aria-hidden className="text-sm text-muted-foreground tabular-nums">
        {range}
      </span>
      {total > pageSize && (
        <div className="flex gap-1">
          <Button
            variant="tertiary"
            size="small"
            svgOnly
            aria-label="Previous Page"
            disabled={shown <= 1}
            onClick={() => onPageChange(shown - 1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button
            variant="tertiary"
            size="small"
            svgOnly
            aria-label="Next Page"
            disabled={shown >= last}
            onClick={() => onPageChange(shown + 1)}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      )}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {said.current.text}
      </div>
    </nav>
  );
}
