// chrome: layout
import type { ReactNode } from "react";

/**
 * A phone screen's main action, held at the foot above the tab bar. It goes last in the screen's content, which it keeps
 * room for: a spacer of its own height stands where it would have been.
 */
export function FootBar({ children }: { children: ReactNode }) {
  return (
    <>
      <div aria-hidden className="h-18" />
      <div className="fixed inset-x-0 bottom-(--dock-height) z-10 flex border-t border-border bg-background px-4 py-3 [&>*]:h-12 [&>*]:flex-1">
        {children}
      </div>
    </>
  );
}
