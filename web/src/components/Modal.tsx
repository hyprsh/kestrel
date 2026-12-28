// A centred dialog and its parts, on Base UI's Dialog with shadcn's surface.
import { Dialog } from "@base-ui/react/dialog";
import {
  forwardRef,
  useEffect,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import { cn } from "@/lib/utils";
import { Button, type ButtonProps } from "./Button";

/** Keys the dialog and its content use never reach the page's own handlers. */
const KEYS = [
  "ArrowDown",
  "ArrowUp",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "Enter",
  " ",
  "Escape",
  "Tab",
];
export const keepKeys = (e: KeyboardEvent) => {
  if (KEYS.includes(e.key)) e.stopPropagation();
};

export const backdrop =
  "fixed inset-0 z-(--z-modal) bg-black/30 supports-backdrop-filter:backdrop-blur-sm data-open:animate-in data-open:fade-in-0";

type Props = {
  open: boolean;
  onClose: () => void;
  /** Render where it stands instead of on the body, for a dialog opened from inside another overlay. */
  inline?: boolean;
  alert?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  "aria-label"?: string;
  /** A plain dialog: these are the header and the footer around `children`. */
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  size?: "small";
  children?: ReactNode;
};

export function Modal({
  open,
  onClose,
  inline,
  alert,
  initialFocus,
  className,
  title,
  description,
  actions,
  size,
  children,
  ...rest
}: Props) {
  // Focus goes to the dialog itself, so Enter cannot confirm anything by accident.
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  const [here, setHere] = useState<HTMLSpanElement | null>(null);
  useEffect(
    () => (initialFocus?.current ?? popup)?.focus({ preventScroll: true }),
    [popup, initialFocus],
  );
  return (
    <>
      {inline && <span ref={setHere} className="contents" />}
      <Dialog.Root
        open={open && (!inline || here !== null)}
        onOpenChange={(next) => !next && onClose()}
      >
        <Dialog.Portal container={inline ? here : undefined}>
          <Dialog.Backdrop className={backdrop} />
          <Dialog.Popup
            role={alert ? "alertdialog" : "dialog"}
            aria-modal="true"
            ref={setPopup}
            initialFocus={false}
            onKeyDown={keepKeys}
            className={cn(
              "fixed top-1/2 left-1/2 z-(--z-modal) flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-6 overflow-y-auto rounded-4xl bg-popover p-6 text-sm text-popover-foreground shadow-xl ring-1 ring-foreground/10 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95",
              size === "small" && "max-w-sm",
              className,
            )}
            {...rest}
          >
            {title || actions ? (
              <>
                <ModalBody>
                  <ModalHeader>
                    {title && <ModalTitle>{title}</ModalTitle>}
                    {description && (
                      <ModalSubtitle>{description}</ModalSubtitle>
                    )}
                  </ModalHeader>
                  {children}
                </ModalBody>
                {actions && <ModalActions>{actions}</ModalActions>}
              </>
            ) : (
              children
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

export function ModalBody({ className, ...rest }: ComponentProps<"div">) {
  return <div className={cn("flex flex-col gap-4", className)} {...rest} />;
}

export function ModalHeader({ className, ...rest }: ComponentProps<"header">) {
  return (
    <header className={cn("flex flex-col gap-1.5", className)} {...rest} />
  );
}

export function ModalTitle({ children }: { children: ReactNode }) {
  return (
    <Dialog.Title className="text-base font-medium">{children}</Dialog.Title>
  );
}

export function ModalSubtitle({ children }: { children: ReactNode }) {
  return (
    <Dialog.Description render={<div />} className="text-muted-foreground">
      {children}
    </Dialog.Description>
  );
}

export function ModalActions({ children }: { children: ReactNode }) {
  return (
    <footer className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      {children}
    </footer>
  );
}

export const ModalAction = forwardRef(function ModalAction(
  { variant = "primary", ...rest }: ButtonProps,
  ref: Ref<HTMLButtonElement>,
) {
  return <Button ref={ref} variant={variant} size="small" {...rest} />;
});
