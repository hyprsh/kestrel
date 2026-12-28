// A panel opened from a trigger, with its own controls, on Base UI's Popover with shadcn's surface.
import { Popover as Base } from "@base-ui/react/popover";
import {
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";

type Props = {
  /** The element that opens it: a button, or a component that forwards its ref and props to one. */
  trigger: ReactElement;
  label: string;
  position?:
    | "bottom-start"
    | "bottom-end"
    | "bottom-center"
    | "top-start"
    | "top-end"
    | "top-center";
  width?: number;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The element that keeps focus when the popover opens and closes, when it must not move. */
  keepFocus?: RefObject<HTMLElement | null>;
  children: ReactNode | ((api: { close: () => void }) => ReactNode);
};

export function Popover({
  trigger,
  label,
  position = "bottom-start",
  width,
  open,
  onOpenChange,
  keepFocus,
  children,
}: Props) {
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  const set = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const [side, align] = position.split("-") as [
    "bottom" | "top",
    "start" | "end" | "center",
  ];
  return (
    <Base.Root open={shown} onOpenChange={set}>
      <Base.Trigger render={trigger} />
      <Base.Portal>
        <Base.Positioner
          side={side}
          align={align}
          sideOffset={8}
          className="isolate z-(--z-menu)"
        >
          <Base.Popup
            initialFocus={() => keepFocus?.current ?? true}
            finalFocus={() => !keepFocus?.current}
            aria-label={label}
            style={{ width }}
            onKeyDown={(e) => {
              if (e.key === "Escape" || e.key === "Tab") e.stopPropagation();
            }}
            className="max-h-(--available-height) max-w-[min(360px,calc(100vw-16px))] min-w-50 overflow-y-auto rounded-3xl bg-popover p-4 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95"
          >
            {typeof children === "function"
              ? children({ close: () => set(false) })
              : children}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
