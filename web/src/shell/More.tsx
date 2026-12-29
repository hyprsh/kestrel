// The phone's More tab: the screens with no tab of their own, the theme, signing out and the version.
import {
  CalendarClock,
  ChartColumn,
  Eraser,
  FolderInput,
  HardDrive,
  HeartPulse,
  ListPlus,
  LogOut,
  ScrollText,
  Settings,
} from "lucide-react";
import { MenuRow } from "../components/MenuRow";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import { PanelContent, SidePanel } from "../layout/SidePanel";
import type { Theme } from "../theme";
import { useHealthSummary } from "./healthSummary";
import { ServerStatus } from "./ServerStatus";

/** The screens without a tab of their own, for this screen and the desktop's More menu. */
export const groups = [
  {
    title: "Library",
    rows: [
      { key: "upcoming", label: "Upcoming", Icon: CalendarClock },
      { key: "requests", label: "Requests", Icon: ListPlus },
      { key: "adoption", label: "Adopt files", Icon: FolderInput },
      { key: "cleanup", label: "Clean up", Icon: Eraser },
      { key: "space", label: "Free up space", Icon: HardDrive },
      { key: "stats", label: "Stats", Icon: ChartColumn },
    ],
  },
  {
    title: "System",
    rows: [
      { key: "health", label: "Health", Icon: HeartPulse },
      { key: "log", label: "Log", Icon: ScrollText },
      { key: "settings", label: "Settings", Icon: Settings },
    ],
  },
];

export function More({
  onSelect,
  theme,
  onTheme,
  onLogout,
}: {
  onSelect: (key: string) => void;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  /** Absent when the request needs no session to end (the proxy owns logging out). */
  onLogout?: () => void;
}) {
  const health = useHealthSummary();
  return (
    <>
      <SidePanel title="More" />
      <PanelContent>
        <div className="flex flex-col gap-6">
          {groups.map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h2 className="mb-1 text-sm font-medium text-muted-foreground">
                {g.title}
              </h2>
              <div className="flex flex-col gap-1">
                {g.rows.map(({ key, label, Icon }) => (
                  <MenuRow
                    key={key}
                    label={label}
                    icon={<Icon />}
                    status={
                      key === "health" ? (health ?? undefined) : undefined
                    }
                    onClick={() => onSelect(key)}
                  />
                ))}
              </div>
            </section>
          ))}
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-3 px-3">
              <span className="text-sm">Theme</span>
              <ThemeSwitcher value={theme} onChange={onTheme} />
            </div>
            {onLogout && (
              <MenuRow
                label="Log Out"
                icon={<LogOut />}
                action
                onClick={onLogout}
              />
            )}
            <div className="flex px-3 pt-3">
              <ServerStatus />
            </div>
          </div>
        </div>
      </PanelContent>
    </>
  );
}
