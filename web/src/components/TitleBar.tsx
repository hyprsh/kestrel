// The header of a phone's screen: a centred title, which is the screen's heading, a back button and actions.
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./Button";

type Props = {
  title: ReactNode;
  back?: { label?: string; onClick: () => void };
  actions?: ReactNode;
  /** Also off a phone, where it is otherwise hidden. */
  always?: boolean;
  opaque?: boolean;
};

export function TitleBar({ title, back, actions, always, opaque }: Props) {
  const lead = back && (
    <Button
      variant="tertiary"
      svgOnly
      aria-label={back.label ?? "Back"}
      onClick={back.onClick}
      className="size-11"
    >
      <ChevronLeft aria-hidden className="size-5" />
    </Button>
  );
  const slot = "col-start-1 row-start-1 flex items-center gap-1";
  // Both side columns hold a hidden copy of the other side, so they are equally wide and the title stays in the middle.
  const mirror = (node: ReactNode) =>
    node ? (
      <span aria-hidden className={cn(slot, "pointer-events-none invisible")}>
        {node}
      </span>
    ) : null;
  return (
    <header
      className={cn(
        "sticky top-0 z-[calc(var(--z-drawer)-1)] box-border border-b px-2 pt-[env(safe-area-inset-top,0px)]",
        opaque
          ? "bg-card"
          : "bg-card/85 backdrop-blur-xl backdrop-saturate-150",
        !always && "sm:hidden",
      )}
    >
      <div className="grid min-h-13 grid-cols-[max-content_minmax(0,1fr)_max-content] items-center gap-2">
        <div className="grid items-center justify-self-start">
          {lead && <div className={slot}>{lead}</div>}
          {mirror(actions)}
        </div>
        <h1 className="m-0 min-w-0 truncate text-center text-base font-medium outline-none">
          {title}
        </h1>
        <div className="grid items-center justify-items-end justify-self-end">
          <div className={cn(slot, "[&_button]:min-h-11 [&_button]:min-w-11")}>
            {actions}
          </div>
          {mirror(lead)}
        </div>
      </div>
    </header>
  );
}
