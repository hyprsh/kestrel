// The bar at the foot of a scrolling area while there is something to act on (ticked rows, unsaved changes). It is
// sticky in the flow of that container, never takes focus, announces its text, and gives focus back when it closes with
// focus inside. In a narrow container Select All and the secondary actions fold into a More menu.
import { X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "./Button";
import { DotsMenu, MenuItem } from "./Menu";

/** The container width below which the bar spans it and folds its quiet buttons into a menu. */
const NARROW = 480;

type Action = { label: string; disabled?: boolean; onSelect: () => void };

type Props = {
  open: boolean;
  /** Ticked rows: the count with its ×, and Select All while some are left. */
  selection?: {
    count: number;
    total: number;
    onSelectAll: () => void;
    onClear: () => void;
  };
  /** What the bar is about, when it is not a selection. */
  label?: string;
  tone?: "warning";
  secondaryActions?: Action[];
  actions?: ReactNode;
};

/** The nearest ancestor that scrolls vertically. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/** Focuses an element Tab may not reach (a scroll container), without scrolling it. */
function focusQuietly(el: HTMLElement) {
  if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) {
    el.setAttribute("tabindex", "-1");
    el.addEventListener("blur", () => el.removeAttribute("tabindex"), {
      once: true,
    });
  }
  el.focus({ preventScroll: true });
}

export function ActionBar({
  open,
  selection,
  label,
  tone,
  secondaryActions = [],
  actions,
}: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [announced, setAnnounced] = useState("");
  const memory = useRef<{
    before: HTMLElement | null;
    scroller: HTMLElement | null;
    wasOpen: boolean;
    restore: boolean;
  }>({ before: null, scroller: null, wasOpen: false, restore: false });
  const text = selection ? `${selection.count} selected` : (label ?? "");

  // Closing with focus inside: read it now, while the bar is still there. A removed node drops focus to the body.
  if (
    !open &&
    memory.current.wasOpen &&
    bar.current?.contains(document.activeElement)
  )
    memory.current.restore = true;

  useLayoutEffect(() => {
    const parent = open ? bar.current?.parentElement : null;
    if (!parent) return;
    const measure = () => setNarrow(parent.clientWidth < NARROW);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [open]);

  // Remember where focus was before it entered the bar, and the scroll container as the fallback.
  useEffect(() => {
    const own = bar.current;
    if (!open || !own) return;
    // The bar's menus are portalled out of it.
    const inside = (t: Element) =>
      own.contains(t) || t.closest('[role="menu"]') !== null;
    const active = document.activeElement;
    memory.current.before =
      active instanceof HTMLElement &&
      active !== document.body &&
      !inside(active)
        ? active
        : null;
    memory.current.scroller = scrollerOf(own);
    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && !inside(e.target))
        memory.current.before = e.target;
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, [open]);

  useEffect(() => {
    const m = memory.current;
    m.wasOpen = open;
    if (open || !m.restore) return;
    m.restore = false;
    const target = m.before?.isConnected ? m.before : m.scroller;
    m.before = null;
    if (target?.isConnected) focusQuietly(target);
  }, [open]);

  // The live region stays mounted, empty, while the bar is closed, so opening only changes its text.
  useEffect(() => setAnnounced(open ? text : ""), [open, text]);

  const live = (
    <div
      key="live"
      className="sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {announced}
    </div>
  );
  if (!open) return <>{live}</>;

  const selectAll: Action[] =
    selection && selection.count < selection.total
      ? [
          {
            label: `Select All ${selection.total}`,
            onSelect: selection.onSelectAll,
          },
        ]
      : [];
  const quiet = (a: Action) => (
    <Button
      key={a.label}
      variant="tertiary"
      size="small"
      className="text-muted-foreground"
      disabled={a.disabled}
      onClick={a.onSelect}
    >
      {a.label}
    </Button>
  );
  const folded = narrow ? [...selectAll, ...secondaryActions] : [];

  return (
    <>
      <div
        ref={bar}
        data-action-bar
        // Sticky above the tab bar, with the same room below it in the flow, so it doesn't ride up over the last row.
        className="pointer-events-none sticky bottom-[calc(max(var(--tab-bar-height,0px),env(safe-area-inset-bottom,0px))+8px)] z-1 m-2 mb-[calc(max(var(--tab-bar-height,0px),env(safe-area-inset-bottom,0px))+8px)] flex justify-center"
      >
        <div
          className={`pointer-events-auto flex max-w-full min-w-0 flex-wrap items-center justify-center gap-1 rounded-3xl bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/10 animate-in fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none ${narrow ? "w-full" : ""}`}
        >
          {selection ? (
            <span className="flex shrink-0 items-center gap-1 pl-3 text-sm font-medium tabular-nums">
              {text}
              <Button
                svgOnly
                variant="tertiary"
                size="tiny"
                aria-label="Clear Selection"
                onClick={selection.onClear}
              >
                <X />
              </Button>
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-2 px-3 text-sm font-medium tabular-nums">
              {tone && (
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-full bg-amber-500"
                />
              )}
              <span data-action-bar-label className="min-w-0 wrap-anywhere">
                {label}
              </span>
            </span>
          )}
          {!narrow && selectAll.map(quiet)}
          {/* Wide, every button wraps in the bar; narrow, the few left stay together at its end. */}
          <div
            className={narrow ? "ml-auto flex items-center gap-1" : "contents"}
          >
            {folded.length > 0 && (
              <DotsMenu aria-label="More Actions" position="top-end">
                {folded.map((a) => (
                  <MenuItem
                    key={a.label}
                    disabled={a.disabled}
                    onSelect={a.onSelect}
                  >
                    {a.label}
                  </MenuItem>
                ))}
              </DotsMenu>
            )}
            {!narrow && secondaryActions.map(quiet)}
            {actions}
          </div>
        </div>
      </div>
      {live}
    </>
  );
}
