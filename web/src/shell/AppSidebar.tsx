// The desktop's navigation: shadcn's sidebar, which folds to icons. A phone has PhoneNav instead.
import { Search, Settings } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Kbd } from "@/components/ui/kbd";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { StatusDot } from "../components/StatusDot";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import { MOD } from "../keys";
import { THEME_KEY, type Theme } from "../theme";
import { KestrelLogo } from "../ui";
import { HealthButton } from "./HealthButton";
import { SidebarItem } from "./SidebarItem";

export function AppSidebar({
  screens,
  screen,
  onSelect,
  overviewBadge,
  onSearch,
  running,
  theme,
  onTheme,
}: {
  screens: readonly { key: string; label: string; icon: ReactNode }[];
  screen: string;
  onSelect: (key: string) => void;
  /** What needs attention, shown on the Overview. */
  overviewBadge?: { count: number; tone: "error" | "warning"; label: string };
  onSearch: () => void;
  /** What runs, in a few words, while anything does. */
  running?: { label: string; tip: string; onOpen: () => void };
  theme: Theme;
  onTheme: (theme: Theme) => void;
}) {
  const nav = useRef<HTMLElement>(null);
  const { open } = useSidebar();
  const fold = open ? "Collapse sidebar" : "Expand sidebar";
  // Up, Down, Home and End move between the items; anything else in the sidebar is reached by Tab only.
  const onKeyDown = (e: KeyboardEvent) => {
    const items = [
      ...(nav.current?.querySelectorAll<HTMLElement>("[data-nav-item]") ?? []),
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
  const item = (s: { key: string; label: string; icon: ReactNode }) => {
    const badge = s.key === "overview" ? overviewBadge : undefined;
    return (
      <SidebarItem
        key={s.key}
        label={s.label}
        name={badge ? `${s.label}, ${badge.label}` : s.label}
        icon={s.icon}
        current={screen === s.key}
        badge={badge?.count}
        badgeTone={badge?.tone}
        onClick={() => onSelect(s.key)}
      />
    );
  };
  return (
    <TooltipProvider>
      <Sidebar
        variant="inset"
        collapsible="icon"
        className="pl-[calc(0.5rem+env(safe-area-inset-left,0px))]"
      >
        <nav
          ref={nav}
          aria-label="Screens"
          onKeyDown={onKeyDown}
          // A window too short for it all (a phone on its side) scrolls the whole sidebar, so the screens are never
          // squeezed between the header and the footer.
          className="no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          <SidebarHeader>
            <div className="flex items-center justify-between gap-2 group-data-[collapsible=icon]:justify-center">
              {/* The mark leads home, as the Overview item does. */}
              <SidebarMenu className="w-auto group-data-[collapsible=icon]:hidden">
                <SidebarMenuItem>
                  <SidebarMenuButton
                    className="font-semibold"
                    onClick={() => onSelect("overview")}
                  >
                    <KestrelLogo />
                    <span aria-hidden>Kestrel</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
              <SidebarTrigger
                aria-label={fold}
                aria-expanded={open}
                title={fold}
              />
            </div>
            {/* One entry point: the command menu searches the Library and, with "Add Title…", the Movies and Series to add. */}
            <SidebarMenu>
              <SidebarItem
                label="Search or add"
                name={`Search or Add (${MOD} K)`}
                icon={<Search />}
                trailing={
                  <Kbd className="ml-auto group-data-[collapsible=icon]:hidden">
                    {MOD} K
                  </Kbd>
                }
                onClick={onSearch}
              />
            </SidebarMenu>
          </SidebarHeader>
          <SidebarContent className="flex-[1_0_auto] overflow-visible group-data-[collapsible=icon]:overflow-visible">
            <SidebarGroup>
              <SidebarMenu>
                {screens.filter((s) => s.key !== "settings").map(item)}
              </SidebarMenu>
            </SidebarGroup>
          </SidebarContent>
          <SidebarFooter>
            <SidebarMenu>
              {running && (
                <SidebarItem
                  label={running.label}
                  title={running.tip}
                  icon={<StatusDot state="info" label={false} aria-hidden />}
                  onClick={running.onOpen}
                />
              )}
              <HealthButton
                tooltipPosition="right"
                active={screen === "health"}
              />
              <ThemeSwitcher
                variant="cycle"
                storageKey={THEME_KEY}
                value={theme}
                onChange={onTheme}
              />
              {/* Last of the bottom group, below Health and the theme switcher. */}
              {screens
                .filter((s) => s.key === "settings")
                .map((s) => (
                  <SidebarItem
                    key={s.key}
                    label={s.label}
                    icon={<Settings />}
                    current={screen === s.key}
                    onClick={() => onSelect(s.key)}
                  />
                ))}
            </SidebarMenu>
          </SidebarFooter>
        </nav>
      </Sidebar>
    </TooltipProvider>
  );
}
