// The strip of icon-only destinations at the side of the app, from `sm` up. The Dock is its counterpart on a phone. A phone
// on its side is wide enough for it, so it keeps clear of the camera cutout.
import {
  createContext,
  useContext,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { NavBadge } from "./NavBadge";
import { Tooltip } from "./Tooltip";

const Ctx = createContext<{ value?: string; select?: (value: string) => void }>(
  {},
);

type ItemProps = {
  value?: string;
  /** Takes the selection in place of a match on `value`. */
  current?: boolean;
  label: string;
  icon: ReactNode;
  badge?: number;
  badgeTone?: "error" | "warning";
  badgeLabel?: string;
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
  onClick,
}: ItemProps) {
  const nav = useContext(Ctx);
  const selected = current ?? (value !== undefined && value === nav.value);
  return (
    <Tooltip text={label} position="right" describe={false}>
      <button
        type="button"
        data-nav-item=""
        aria-current={selected ? "page" : undefined}
        aria-label={badgeLabel ? `${label}, ${badgeLabel}` : label}
        onClick={() => {
          if (value !== undefined) nav.select?.(value);
          onClick?.();
        }}
        className="relative m-0 inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-2xl border-0 bg-transparent p-0 text-muted-foreground outline-ring transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 aria-[current=page]:bg-muted aria-[current=page]:text-foreground pointer-coarse:size-11"
      >
        <span aria-hidden className="relative inline-flex size-5 *:size-5">
          {icon}
          <NavBadge count={badge} tone={badgeTone} />
        </span>
      </button>
    </Tooltip>
  );
}

function Spacer() {
  return <div aria-hidden className="min-h-2 flex-auto" />;
}

function Nav({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value?: string;
  onChange?: (value: string) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  // Up, Down, Home and End move between the items; anything else in the rail is reached by Tab only.
  const onKeyDown = (e: KeyboardEvent) => {
    const items = [
      ...(ref.current?.querySelectorAll<HTMLElement>("[data-nav-item]") ?? []),
    ];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowUp: at - 1,
      ArrowDown: at + 1,
      Home: 0,
      End: items.length - 1,
    }[e.key];
    if (at < 0 || to === undefined) return;
    e.preventDefault();
    items[(to + items.length) % items.length].focus();
  };
  return (
    <nav
      ref={ref}
      aria-label={label}
      onKeyDown={onKeyDown}
      className="sticky top-0 box-border hidden h-dvh w-[calc(4rem+env(safe-area-inset-left,0px))] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r bg-sidebar py-3 pl-[env(safe-area-inset-left,0px)] sm:flex"
    >
      <Ctx.Provider value={{ value, select: onChange }}>
        {children}
      </Ctx.Provider>
    </nav>
  );
}

export const Rail = Object.assign(Nav, { Item, Spacer });
