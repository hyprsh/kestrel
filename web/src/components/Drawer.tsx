// A sheet on Base UI's Drawer, at the bottom of a phone and centred on a wider screen: a tap outside, Escape or a swipe down dismisses it.
import { Drawer as Base } from "@base-ui/react/drawer";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { backdrop, keepKeys } from "./Modal";

type Props = {
  show: boolean;
  onDismiss: () => void;
  className?: string;
  "aria-label"?: string;
  /** False when what closes it moves the focus itself. */
  returnFocus?: boolean;
  children: ReactNode;
};

export function Drawer({
  show,
  onDismiss,
  className,
  returnFocus = true,
  children,
  ...rest
}: Props) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Base.Root open={show} onOpenChange={(next) => !next && onDismiss()}>
      <Base.Portal>
        <Base.Backdrop className={backdrop} />
        <Base.Viewport className="fixed inset-0 z-(--z-modal) flex items-end sm:items-center sm:justify-center">
          <Base.Popup
            ref={popup}
            initialFocus={popup}
            finalFocus={returnFocus}
            aria-modal="true"
            onKeyDown={keepKeys}
            className={cn(
              "max-h-[90dvh] w-full overflow-y-auto rounded-t-4xl border-t bg-popover pb-[env(safe-area-inset-bottom)] text-popover-foreground shadow-xl outline-none [transform:translateY(var(--drawer-swipe-movement-y,0))] data-open:animate-in data-open:slide-in-from-bottom-10 sm:max-w-md sm:rounded-4xl sm:border",
              className,
            )}
            {...rest}
          >
            <Base.Content>{children}</Base.Content>
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
}

export function DrawerTitle({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <Base.Title className={cn("text-base font-medium", className)}>
      {children}
    </Base.Title>
  );
}
