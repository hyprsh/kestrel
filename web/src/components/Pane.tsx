// One region of a screen: a header that stays and a body that scrolls, named by `label`.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Pane({
  label,
  header,
  className,
  children,
}: {
  label: string;
  header?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "box-border flex h-full min-h-0 min-w-0 flex-col bg-card",
        className,
      )}
    >
      {header && (
        <div className="box-border flex min-h-12 min-w-0 shrink-0 items-center gap-2 border-b px-4 py-2">
          {header}
        </div>
      )}
      <div
        role="region"
        aria-label={label}
        tabIndex={0}
        className="min-h-0 min-w-0 flex-1 basis-0 overflow-y-auto overscroll-contain outline-ring focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        {children}
      </div>
    </div>
  );
}
