// The dot or count on a rail or tab bar icon.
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
