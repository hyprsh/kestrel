// Messages about what an action did, on Base UI's Toast with shadcn's surface. `<Toast />` is mounted once, at the root.
import { Toast as Base } from "@base-ui/react/toast";
import { CircleAlert, CircleCheck, TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./Button";

type Type = "success" | "error" | "warning";

type Options = {
  text: ReactNode;
  /** Shows again in place when a Toast with this id is up. */
  id?: string;
  /** Stays until dismissed. */
  preserve?: boolean;
  action?: { label: string; onClick: () => void };
  /** Adds Undo, and stays longer. */
  onUndoAction?: () => void;
};

type Input = string | Options;

const manager = Base.createToastManager<Options>();
/** The Toasts that are up, so that one of them can be dismissed or all of them cleared. */
const up = new Set<string>();

function add(input: Input, type?: Type) {
  const o = typeof input === "string" ? { text: input } : input;
  const id = manager.add({
    id: o.id,
    type,
    title: o.text,
    timeout: o.preserve ? 0 : o.onUndoAction ? 8000 : 6000,
    data: o,
    onRemove: () => void up.delete(id),
  });
  up.add(id);
  return id;
}

const api = {
  message: (input: Input) => add(input),
  success: (input: Input) => add(input, "success"),
  error: (input: Input) => add(input, "error"),
  warning: (input: Input) => add(input, "warning"),
  dismiss: (id: string) => manager.close(id),
  clear: () => {
    for (const id of up) manager.close(id);
    up.clear();
  },
};

export const useToasts = () => api;

const kinds = {
  success: {
    word: "Success",
    icon: CircleCheck,
    shade: "text-green-600 dark:text-green-400",
  },
  error: { word: "Error", icon: CircleAlert, shade: "text-destructive" },
  warning: {
    word: "Warning",
    icon: TriangleAlert,
    shade: "text-amber-600 dark:text-amber-400",
  },
};

function Items() {
  const { toasts, close } = Base.useToastManager<Options>();
  return toasts.map((t) => {
    const o = t.data!;
    const kind = t.type ? kinds[t.type as Type] : undefined;
    const dismiss = () => close(t.id);
    return (
      <Base.Root
        key={t.id}
        toast={t}
        render={<li />}
        // Base UI calls each one a dialog; these are items of the Notifications list.
        role="listitem"
        aria-modal={undefined}
        swipeDirection={["down", "right"]}
        className="pointer-events-auto flex list-none flex-col gap-3 rounded-2xl bg-popover p-4 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 transition-[opacity,translate] data-ending-style:translate-y-2 data-ending-style:opacity-0 data-limited:hidden data-starting-style:translate-y-2 data-starting-style:opacity-0"
      >
        <div className="flex flex-wrap items-center gap-3">
          {kind && (
            <>
              <kind.icon
                aria-hidden
                className={cn("size-4 shrink-0", kind.shade)}
              />
              <span className="sr-only">{`${kind.word}: `}</span>
            </>
          )}
          <Base.Title
            render={<div />}
            className="m-0 min-w-0 flex-1 basis-40 text-sm font-normal wrap-anywhere"
          />
          {o.action && !o.onUndoAction && (
            <Button
              size="small"
              onClick={() => {
                o.action?.onClick();
                dismiss();
              }}
            >
              {o.action.label}
            </Button>
          )}
          {o.preserve && (
            <Button
              variant="tertiary"
              size="tiny"
              svgOnly
              aria-label="Dismiss"
              onClick={dismiss}
              children={<X />}
            />
          )}
        </div>
        {o.onUndoAction && (
          <div className="flex justify-end gap-1">
            <Button variant="tertiary" size="small" onClick={dismiss}>
              Dismiss
            </Button>
            <Button
              variant="primary"
              size="small"
              onClick={() => {
                o.onUndoAction?.();
                dismiss();
              }}
            >
              Undo
            </Button>
          </div>
        )}
      </Base.Root>
    );
  });
}

export function Toast() {
  return (
    <Base.Provider toastManager={manager}>
      <Base.Portal>
        <Base.Viewport
          aria-label="Notifications"
          className="pointer-events-none fixed right-6 bottom-[max(calc(1.5rem+var(--tab-bar-height,0px)),env(safe-area-inset-bottom))] z-(--z-toast) m-0 flex w-105 max-w-[calc(100vw-2rem)] flex-col gap-2 p-0 max-sm:right-4 max-sm:left-4 max-sm:w-auto"
        >
          <ol className="contents">
            <Items />
          </ol>
        </Base.Viewport>
      </Base.Portal>
    </Base.Provider>
  );
}

Toast.clear = api.clear;
