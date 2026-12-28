// A panel from the side, on Base UI's Dialog, with shadcn's Sheet surface.
import { Dialog } from "@base-ui/react/dialog";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { backdrop, keepKeys } from "./Modal";

export function Sheet({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  // A stray click on the page must not throw away what was typed: it closes by its buttons or Escape.
  return (
    <Dialog.Root
      open={open}
      onOpenChange={onOpenChange}
      disablePointerDismissal
    >
      {children}
    </Dialog.Root>
  );
}

function Content({
  className,
  children,
  ...rest
}: {
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
}) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Portal>
      <Dialog.Backdrop className={backdrop} />
      <Dialog.Popup
        ref={popup}
        initialFocus={popup}
        aria-modal="true"
        onKeyDown={keepKeys}
        className={cn(
          "fixed inset-y-0 right-0 z-(--z-modal) flex w-[92%] max-w-[440px] flex-col overflow-y-auto border-l bg-popover text-sm text-popover-foreground shadow-xl outline-none data-open:animate-in data-open:slide-in-from-right-10 data-open:fade-in-0",
          className,
        )}
        {...rest}
      >
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  );
}

Sheet.Content = Content;
Sheet.Header = function Header({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-1.5 p-6 pb-4">{children}</div>;
};
Sheet.Title = function Title({ children }: { children: ReactNode }) {
  return (
    <Dialog.Title className="text-base font-medium">{children}</Dialog.Title>
  );
};
Sheet.Description = function Description({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <Dialog.Description className="text-muted-foreground">
      {children}
    </Dialog.Description>
  );
};
Sheet.Footer = function Footer({ children }: { children: ReactNode }) {
  return (
    <div className="mt-auto flex flex-wrap justify-end gap-2 p-6 pt-4">
      {children}
    </div>
  );
};
