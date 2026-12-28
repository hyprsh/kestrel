// A short label shown on hover or focus, on Base UI's Tooltip with shadcn's surface.
import { Tooltip as Base } from "@base-ui/react/tooltip";
import {
  useId,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

type Props = {
  text: ReactNode;
  position?: "top" | "bottom" | "left" | "right";
  /** False where the text only repeats the control's name, which would be read twice. */
  describe?: boolean;
  children: ReactElement<{ disabled?: boolean }>;
};

export function Tooltip({
  text,
  position = "top",
  describe = true,
  children,
}: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const touched = useRef(false);
  // A disabled control gets no events of its own, and its tooltip is often why it is disabled.
  const trigger = children.props.disabled ? (
    <span className="inline-flex">{children}</span>
  ) : (
    children
  );
  return (
    <Base.Root open={open} onOpenChange={setOpen}>
      <Base.Trigger
        delay={150}
        closeOnClick={false}
        render={trigger}
        aria-describedby={open && describe ? id : undefined}
        // Touch has no hover: a tap opens and closes it. Not where it only repeats the name: there the tap acts, and the
        // label would linger over what it opened.
        onPointerDown={(e) => (touched.current = e.pointerType === "touch")}
        onClick={() =>
          setOpen((was) => (touched.current && describe ? !was : false))
        }
      />
      <Base.Portal>
        <Base.Positioner
          side={position}
          sideOffset={6}
          className="isolate z-(--z-tooltip)"
        >
          <Base.Popup
            id={id}
            role="tooltip"
            className="w-fit max-w-xs rounded-xl bg-foreground px-3 py-1.5 text-xs text-background data-open:animate-in data-open:fade-in-0"
          >
            {text}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
