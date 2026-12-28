// chrome: layout
// The bordered card a full-page table sits in: it fills what is left of the page, and its content scrolls inside it.
import type { ReactNode } from "react";

export function TableFrame({
  footer,
  children,
}: {
  /** One line of status under the table: keys, counts. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-4 mb-4 flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border">
      {children}
      {footer && (
        <footer className="text-xs flex shrink-0 items-center justify-between gap-3 border-t px-4 py-2 text-muted-foreground">
          {footer}
        </footer>
      )}
    </div>
  );
}
