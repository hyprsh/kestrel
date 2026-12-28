// What a view with nothing in it says, in the look of shadcn's Empty.
import type { ReactNode } from "react";

export function EmptyState({
  title,
  description,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-4 rounded-2xl border border-dashed p-12 text-center text-balance max-sm:p-6">
      <div className="flex max-w-sm flex-col items-center gap-2">
        {title && (
          <h3 className="m-0 text-lg font-medium tracking-tight">{title}</h3>
        )}
        {description && (
          <p className="m-0 text-sm/relaxed text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {children && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {children}
        </div>
      )}
    </div>
  );
}
