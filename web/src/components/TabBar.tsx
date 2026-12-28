// The floating tab bar of a phone, with one accessory beside it. It takes no layout space: theme.css gives its height as
// --tab-bar-height. It shrinks to the selected tab while the content scrolls down.
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { NavBadge } from "./NavBadge";

const Ctx = createContext<{
  value?: string;
  small: boolean;
  select: (value: string) => void;
  expand: () => void;
}>({ small: false, select: () => {}, expand: () => {} });

type ItemProps = {
  value?: string;
  current?: boolean;
  label: string;
  icon: ReactNode;
  badge?: number;
  badgeTone?: "error" | "warning";
  badgeLabel?: string;
  haspopup?: boolean;
  onClick?: () => void;
};

function Item({
  value,
  current,
  label,
  icon,
  badge,
  badgeTone,
  badgeLabel,
  haspopup,
  onClick,
}: ItemProps) {
  const bar = useContext(Ctx);
  const selected = current ?? (value !== undefined && value === bar.value);
  return (
    <button
      type="button"
      data-nav-item=""
      aria-current={selected ? "page" : undefined}
      aria-haspopup={haspopup ? "dialog" : undefined}
      aria-label={badgeLabel ? `${label}, ${badgeLabel}` : undefined}
      onClick={() => {
        // A tap on the shrunk bar only brings it back.
        if (bar.small) return bar.expand();
        if (value !== undefined) bar.select(value);
        onClick?.();
      }}
      className={cn(
        "relative m-0 flex h-12 min-w-11 flex-1 basis-0 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full border-0 bg-transparent p-0 text-muted-foreground outline-ring focus-visible:outline-2 aria-[current=page]:bg-muted aria-[current=page]:text-foreground",
        bar.small && (selected ? "w-12 flex-none" : "hidden"),
      )}
    >
      <span aria-hidden className="relative inline-flex size-5 *:size-5">
        {icon}
        <NavBadge count={badge} tone={badgeTone} />
      </span>
      <span
        className={cn(
          "text-[11px]/4 font-medium whitespace-nowrap",
          bar.small && "hidden",
        )}
      >
        {label}
      </span>
    </button>
  );
}

/** Scrolling down past this many px shrinks the bar. */
const SHRINK_AT = 24;

function useShrunk(nav: React.RefObject<HTMLElement | null>) {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const last = new WeakMap<Element, number>();
    const onScroll = (e: Event) => {
      const t = e.target;
      const el = t === document ? document.documentElement : (t as Element);
      if (
        nav.current?.contains(el) ||
        el.closest?.('[role="dialog"], [aria-modal="true"]')
      )
        return;
      const top = el.scrollTop;
      const before = last.get(el);
      last.set(el, top);
      // The first event from an element only records where it is: it may have been scrolled before.
      if (before === undefined || top === before) return;
      if (top <= 0) setSmall(false);
      else if (top > before) {
        if (top >= SHRINK_AT) setSmall(true);
      } else if (top <= el.scrollHeight - el.clientHeight) setSmall(false);
    };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, [nav]);
  return [small, () => setSmall(false)] as const;
}

const surface =
  "pointer-events-auto border bg-popover/85 shadow-lg backdrop-blur-xl backdrop-saturate-150";

type Props = {
  label: string;
  value?: string;
  onChange: (value: string) => void;
  accessory: { label: string; icon: ReactNode; onClick: () => void };
  children: ReactNode;
};

function Bar({ label, value, onChange, accessory, children }: Props) {
  const nav = useRef<HTMLElement>(null);
  const capsule = useRef<HTMLDivElement>(null);
  const [small, expand] = useShrunk(nav);
  const onKeyDown = (e: KeyboardEvent) => {
    const items = [
      ...(capsule.current?.querySelectorAll<HTMLElement>("[data-nav-item]") ??
        []),
    ];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      Home: 0,
      End: items.length - 1,
    }[e.key];
    if (at < 0 || to === undefined) return;
    e.preventDefault();
    items[(to + items.length) % items.length].focus();
  };
  return (
    <nav
      ref={nav}
      aria-label={label}
      data-tab-bar=""
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[calc(var(--z-drawer)-1)] flex justify-center px-4 pb-[calc(8px+env(safe-area-inset-bottom,0px))] sm:hidden"
    >
      <div className="flex w-full max-w-105 items-center justify-between gap-2">
        <div
          ref={capsule}
          className={cn(
            "box-border flex h-14 min-w-0 rounded-full p-1",
            small ? "flex-none" : "flex-1",
            surface,
          )}
          onKeyDown={onKeyDown}
        >
          <Ctx.Provider value={{ value, small, select: onChange, expand }}>
            {children}
          </Ctx.Provider>
        </div>
        <button
          type="button"
          aria-label={accessory.label}
          onClick={accessory.onClick}
          className={cn(
            "inline-flex size-14 shrink-0 cursor-pointer items-center justify-center rounded-full p-0 outline-ring focus-visible:outline-2",
            surface,
          )}
        >
          <span aria-hidden className="inline-flex *:size-5">
            {accessory.icon}
          </span>
        </button>
      </div>
    </nav>
  );
}

export const TabBar = Object.assign(Bar, { Item });
