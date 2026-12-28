// The shell on a phone: the dock in place of the icon rail, and the Menu drawer that holds every screen, the theme,
// signing out and the version with its status dot.
import { LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { ThemeSwitcher } from "../components/ThemeSwitcher";
import { keepKeys } from "../components/Modal";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "../components/ui/drawer";
import { MenuRow as Row } from "../components/MenuRow";
import { Separator } from "../components/ui/separator";
import { THEME_KEY, type Theme } from "../theme";
import { ServerStatus } from "./ServerStatus";

export type Tab = {
  key: string;
  label: string;
  icon: ReactNode;
  badge?: number;
  badgeTone?: "error" | "warning";
  badgeLabel?: string;
};

/** A bottom drawer with every screen, the theme switch, Log Out and the version. */
export function MenuDrawer({
  open,
  items,
  screen,
  onSelect,
  onClose,
  theme,
  onTheme,
  onLogout,
}: {
  open: boolean;
  items: Tab[];
  screen: string;
  onSelect: (key: string) => void;
  onClose: () => void;
  theme: Theme;
  onTheme: (theme: Theme) => void;
  /** Absent when the request needs no session to end (the proxy owns logging out). */
  onLogout?: () => void;
}) {
  return (
    <Drawer
      open={open}
      showSwipeHandle
      onOpenChange={(next) => !next && onClose()}
    >
      <DrawerContent aria-modal="true" onKeyDown={keepKeys}>
        <DrawerHeader>
          <DrawerTitle>Menu</DrawerTitle>
        </DrawerHeader>
        <div className="min-h-0 overflow-y-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex flex-col gap-0.5">
            {items.map((t) => (
              <Row
                key={t.key}
                label={t.label}
                icon={t.icon}
                badge={t.badge}
                badgeTone={t.badgeTone}
                badgeLabel={t.badgeLabel}
                current={screen === t.key}
                onClick={() => {
                  onSelect(t.key);
                  onClose();
                }}
              />
            ))}
            <Separator />
            <div className="flex items-center justify-between gap-3 px-3 py-1">
              <span className="text-sm">Theme</span>
              <ThemeSwitcher
                variant="radios"
                storageKey={THEME_KEY}
                value={theme}
                onChange={onTheme}
              />
            </div>
            {onLogout && (
              <Row label="Log Out" icon={<LogOut />} onClick={onLogout} />
            )}
          </div>
          <div className="flex px-3 pt-3">
            <ServerStatus />
          </div>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
