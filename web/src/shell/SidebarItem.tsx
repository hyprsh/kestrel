// One destination or action of the desktop sidebar. Folded to icons, its label shows as a tooltip.
import type { ReactNode } from "react";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { NavCount, NavDot } from "../components/NavBadge";

export function SidebarItem({
  label,
  name = label,
  icon,
  current,
  badge,
  badgeTone,
  trailing,
  title,
  onClick,
}: {
  label: string;
  /** The accessible name, when it says more than the label (a badge's words, a shortcut). */
  name?: string;
  icon: ReactNode;
  current?: boolean;
  badge?: number;
  badgeTone?: "error" | "warning";
  trailing?: ReactNode;
  /** A description to show on hover in place of the folded label's tooltip. */
  title?: string;
  onClick: () => void;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        data-nav-item=""
        isActive={current}
        aria-current={current ? "page" : undefined}
        aria-label={name}
        tooltip={title ? undefined : label}
        title={title}
        onClick={onClick}
      >
        <span
          aria-hidden
          className="relative inline-flex size-4 shrink-0 *:size-4 [&_[role=img]_svg]:size-full"
        >
          {icon}
          {!!badge && (
            <NavDot
              tone={badgeTone}
              className="hidden group-data-[collapsible=icon]:block"
            />
          )}
        </span>
        <span className="truncate group-data-[collapsible=icon]:sr-only">
          {label}
        </span>
        {!!badge && (
          <NavCount
            count={badge}
            tone={badgeTone}
            className="group-data-[collapsible=icon]:hidden"
          />
        )}
        {trailing}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}
