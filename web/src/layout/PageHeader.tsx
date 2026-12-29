// chrome: layout
// The top of a desktop page: its name and, at the end, what can be done on it.
import type { ReactNode } from "react";

export function PageHeader({
  title,
  actions,
}: {
  title: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 px-4">
      <h1 className="min-w-0 flex-1 truncate text-base font-medium text-foreground">
        {title}
      </h1>
      {actions}
    </header>
  );
}
