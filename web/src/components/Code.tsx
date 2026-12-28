// Code in a line of text, or with `block` as a box of its own.
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Code({
  block,
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLElement> & { block?: boolean }) {
  if (block) {
    return (
      <pre
        tabIndex={0}
        translate="no"
        className={cn(
          "m-0 min-w-0 overflow-x-auto rounded-2xl border bg-card p-5 font-mono text-[13px]/5 outline-ring focus-visible:outline-2",
          className,
        )}
        {...rest}
      >
        <code>{children}</code>
      </pre>
    );
  }
  return (
    <code
      translate="no"
      className={cn(
        "rounded-md border bg-muted px-1 py-px font-mono text-[0.875em] wrap-anywhere box-decoration-clone",
        className,
      )}
      {...rest}
    >
      {children}
    </code>
  );
}
