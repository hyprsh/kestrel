// The count on a Dock button or sidebar item.
import { cn } from "@/lib/utils";

export function NavBadge({
  count,
  tone,
}: {
  count?: number;
  tone?: "error" | "warning";
}) {
  if (!count || count < 0) return null;
  const shade =
    tone === "error"
      ? "bg-destructive text-white"
      : tone === "warning"
        ? "bg-amber-500 text-black"
        : "bg-primary text-primary-foreground";
  return (
    <span
      className={cn(
        "absolute -top-1.5 left-3 box-border h-4 min-w-4 rounded-full px-1 text-center text-[11px]/4 font-medium tabular-nums ring-2 ring-background",
        shade,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** Only that there is something, for an item with no room for its count: the folded sidebar. */
export function NavDot({
  tone,
  className,
}: {
  tone?: "error" | "warning";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "absolute -top-0.5 -right-0.5 size-2 rounded-full",
        tone === "error" ? "bg-destructive" : "bg-amber-500",
        className,
      )}
    />
  );
}

/** The count at the end of an unfolded sidebar item. */
export function NavCount({
  count,
  tone,
  className,
}: {
  count: number;
  tone?: "error" | "warning";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "ml-auto h-5 min-w-5 shrink-0 rounded-full px-1.5 text-center text-xs/5 font-medium tabular-nums",
        tone === "error"
          ? "bg-destructive text-white"
          : "bg-amber-500 text-black",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
