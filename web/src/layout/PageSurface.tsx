// chrome: layout
import type { ReactNode } from "react";

/** A page of its own, outside the shell, such as Login or the setup wizard: a centred card on the page background. */
export function PageSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center overflow-auto bg-background p-4 text-foreground">
      <div className="flex w-full max-w-80 flex-col gap-4 rounded-lg border border-border bg-card p-6 shadow-sm">
        {children}
      </div>
    </div>
  );
}
