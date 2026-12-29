// The desktop's navigation: one slim bar with Home, Library and Activity, what runs, Search or add, and More for every
// other screen, the theme, signing out and the version. A phone has TabBar and the More screen instead.
import { ChevronDown, LogOut, Monitor, Moon, Search, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { Kbd } from "@/components/ui/kbd";
import { Button } from "../components/Button";
import { Menu, MenuItem, MenuSection } from "../components/Menu";
import { NavBadge } from "../components/NavBadge";
import { StatusDot } from "../components/StatusDot";
import { MOD } from "../keys";
import type { Theme } from "../theme";
import { KestrelLogo } from "../ui";
import { useHealthSummary } from "./healthSummary";
import { groups } from "./More";
import { ServerStatus } from "./ServerStatus";

const tabs = [
  { key: "overview", label: "Home" },
  { key: "library", label: "Library" },
  { key: "activity", label: "Activity" },
];

const themes = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
] as const;

export function TopBar({
  screen,
  onSelect,
  onSearch,
  badge,
  badgeTone,
  badgeLabel,
  running,
  theme,
  onTheme,
  onLogout,
}: {
  screen: string;
  onSelect: (key: string) => void;
  onSearch: () => void;
  /** What needs attention, shown on Home. */
  badge?: number;
  badgeTone?: "error" | "warning";
  badgeLabel?: string;
  /** The mark for work in progress, while there is any. */
  running?: ReactNode;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  /** Absent when the request needs no session to end (the proxy owns logging out). */
  onLogout?: () => void;
}) {
  const health = useHealthSummary();
  const troubled = health !== null && health.dot !== "success";
  // Every screen that is not a tab of its own is reached from More.
  const inMore = !tabs.some((t) => t.key === screen);
  return (
    // chrome-ok: the bar's own surface: its edge, and which place is shown
    <header className="shrink-0 border-b pr-[env(safe-area-inset-right,0px)] pl-[env(safe-area-inset-left,0px)]">
      <nav aria-label="Screens" className="flex h-14 items-center gap-1 px-4">
        {/* The mark leads home, as the Home tab does. */}
        <Button
          variant="tertiary"
          className="mr-2 font-semibold"
          // The mark has its own name, which would be said twice.
          aria-label="Kestrel"
          prefix={<KestrelLogo />}
          onClick={() => onSelect("overview")}
        >
          Kestrel
        </Button>
        {tabs.map(({ key, label }) => {
          const home = key === "overview";
          return (
            <Button
              key={key}
              variant="tertiary"
              aria-current={screen === key ? "page" : undefined}
              aria-label={
                home && badgeLabel ? `${label}, ${badgeLabel}` : undefined
              }
              // chrome-ok: the bar's own surface: its edge, and which place is shown
              className="relative text-muted-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
              onClick={() => onSelect(key)}
            >
              {label}
              {home && <NavBadge count={badge} tone={badgeTone} />}
            </Button>
          );
        })}
        <span className="flex-1" />
        {running}
        <Button
          variant="secondary"
          className="text-muted-foreground lg:w-64 lg:justify-start"
          aria-label={`Search or Add (${MOD} K)`}
          aria-haspopup="dialog"
          prefix={<Search aria-hidden />}
          suffix={<Kbd className="ml-auto max-lg:hidden">{MOD} K</Kbd>}
          onClick={onSearch}
        >
          <span className="max-lg:hidden">Search or add</span>
        </Button>
        <Menu.Container position="bottom-end">
          <Menu.Button
            variant="tertiary"
            aria-label={troubled ? `More, ${health.text}` : "More"}
            aria-current={inMore ? "page" : undefined}
            // chrome-ok: the bar's own surface: its edge, and which place is shown
            className="relative aria-[current=page]:bg-muted"
            suffix={<ChevronDown aria-hidden className="size-4" />}
          >
            More
            {troubled && (
              <span className="absolute -top-0.5 -right-0.5 inline-flex">
                <StatusDot state={health.dot} label={false} aria-hidden />
              </span>
            )}
          </Menu.Button>
          <Menu width={240} aria-label="More">
            {groups.map((g, i) => (
              <div key={g.title}>
                {i > 0 && <Menu.Divider />}
                {g.rows.map(({ key, label, Icon }) => (
                  <MenuItem
                    key={key}
                    prefix={<Icon className="size-4" />}
                    description={
                      key === "health" ? (health?.text ?? undefined) : undefined
                    }
                    current={screen === key}
                    onSelect={() => onSelect(key)}
                  >
                    {label}
                  </MenuItem>
                ))}
              </div>
            ))}
            <Menu.Divider />
            <MenuSection title="Theme">
              {themes.map(({ value, label, Icon }) => (
                <MenuItem
                  key={value}
                  role="radio"
                  checked={theme === value}
                  suffix={<Icon className="size-4" />}
                  onSelect={() => onTheme(value)}
                >
                  {label}
                </MenuItem>
              ))}
            </MenuSection>
            <Menu.Divider />
            {onLogout && (
              <MenuItem
                prefix={<LogOut className="size-4" />}
                onSelect={onLogout}
              >
                Log Out
              </MenuItem>
            )}
            <div className="px-3 py-2">
              <ServerStatus />
            </div>
          </Menu>
        </Menu.Container>
      </nav>
    </header>
  );
}
