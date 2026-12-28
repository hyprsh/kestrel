// A strip under the header about the whole install, with one action.
import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "./Button";

export function ProjectBanner({
  label,
  callToAction,
}: {
  variant: "error";
  label: ReactNode;
  callToAction?: { label: string; loading?: boolean; onClick: () => void };
}) {
  return (
    <aside
      aria-label="Error"
      className="flex min-w-0 flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-destructive/20 bg-destructive/10 px-4 py-2 text-sm text-destructive"
    >
      <span className="flex min-w-0 items-center gap-2">
        <CircleAlert aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0">{label}</span>
      </span>
      {callToAction && (
        <Button
          size="small"
          loading={callToAction.loading}
          onClick={callToAction.onClick}
          className="text-foreground"
        >
          {callToAction.label}
        </Button>
      )}
    </aside>
  );
}
