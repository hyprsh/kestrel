// The phone's navigation: a tab bar fixed at the foot. It takes no layout space: theme.css gives its height as
// --dock-height.
import { Activity, Ellipsis, House, LibraryBig, Search } from "lucide-react";
import { NavBadge } from "./NavBadge";
import { StatusDot } from "./StatusDot";
import { Button } from "./ui/button";

const tabs = [
  { key: "overview", label: "Home", Icon: House },
  { key: "library", label: "Library", Icon: LibraryBig },
  { key: "search", label: "Search", Icon: Search },
  { key: "activity", label: "Activity", Icon: Activity },
  { key: "more", label: "More", Icon: Ellipsis },
] as const;

type Props = {
  screen: string;
  /** The server cannot be reached: shown on More, which says so. */
  offline?: boolean;
  onSelect: (key: string) => void;
  /** Search opens over the screen rather than being one. */
  onSearch: () => void;
  /** What needs attention, shown on Home. */
  badge?: number;
  badgeTone?: "error" | "warning";
  badgeLabel?: string;
};

export function TabBar({
  screen,
  offline,
  onSelect,
  onSearch,
  badge,
  badgeTone,
  badgeLabel,
}: Props) {
  // Every screen that is not a tab of its own is reached from More.
  const current = tabs.some((t) => t.key === screen) ? screen : "more";
  return (
    <nav
      aria-label="Screens"
      data-dock=""
      className="fixed inset-x-0 bottom-0 z-[calc(var(--z-drawer)-1)] flex border-t bg-background px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] sm:hidden"
    >
      {tabs.map(({ key, label, Icon }) => {
        const home = key === "overview";
        const down = offline && key === "more";
        return (
          <Button
            key={key}
            variant="ghost"
            aria-current={current === key ? "page" : undefined}
            aria-haspopup={key === "search" ? "dialog" : undefined}
            aria-label={
              down
                ? `${label}, Offline`
                : home && badgeLabel
                  ? `${label}, ${badgeLabel}`
                  : undefined
            }
            onClick={() => (key === "search" ? onSearch() : onSelect(key))}
            className="h-14 touch:h-14 min-w-0 flex-1 flex-col gap-1 px-0 text-[11px] text-muted-foreground aria-[current=page]:text-foreground"
          >
            <span aria-hidden className="relative inline-flex">
              <Icon className="size-5" />
              {home && <NavBadge count={badge} tone={badgeTone} />}
              {down && (
                <span className="absolute -top-1 -right-1 inline-flex">
                  <StatusDot state="error" label={false} aria-hidden="true" />
                </span>
              )}
            </span>
            {label}
          </Button>
        );
      })}
    </nav>
  );
}
