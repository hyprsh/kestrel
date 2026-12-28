// A key to press, in the look of shadcn's Kbd. Touch screens have no keys, so it hides there.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const mac =
  typeof navigator === "undefined" ||
  /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);

export function KeyboardInput({
  meta,
  small,
  children,
}: {
  meta?: boolean;
  small?: boolean;
  children?: ReactNode;
}) {
  const mod = meta ? (mac ? ["⌘", "Command"] : ["Ctrl", "Control"]) : null;
  const spoken =
    mod &&
    (typeof children === "string" || typeof children === "number" || !children);
  return (
    <kbd
      aria-label={
        spoken ? [mod![1], children].filter(Boolean).join(" ") : undefined
      }
      className={cn(
        "ml-1 inline-flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-lg border bg-muted px-1.5 align-middle font-sans text-xs font-medium whitespace-nowrap text-muted-foreground first:ml-0 [@media(hover:none)_and_(pointer:coarse)]:hidden",
        small && "ml-0.5 h-5 min-w-5 px-1",
      )}
    >
      {mod && <span aria-hidden={spoken ? true : undefined}>{mod[0]}</span>}
      {children && (
        <span aria-hidden={spoken ? true : undefined}>{children}</span>
      )}
    </kbd>
  );
}
