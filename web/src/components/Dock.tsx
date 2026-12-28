// The phone's navigation: the Search or Add field and the Menu button, fixed in thumb reach. It takes no layout space:
// theme.css gives its height as --dock-height.
import { Menu, Search } from "lucide-react";
import { Button } from "./Button";
import { NavBadge } from "./NavBadge";

type Props = {
  onSearch: () => void;
  onMenu: () => void;
  badge?: number;
  badgeTone?: "error" | "warning";
  badgeLabel?: string;
};

export function Dock({
  onSearch,
  onMenu,
  badge,
  badgeTone,
  badgeLabel,
}: Props) {
  return (
    <nav
      aria-label="Screens"
      data-dock=""
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[calc(var(--z-drawer)-1)] flex justify-center bg-linear-to-t from-background via-background/90 to-transparent px-4 pt-3 pb-[calc(8px+env(safe-area-inset-bottom,0px))] sm:hidden"
    >
      <div className="flex w-full max-w-105 gap-2">
        <Button
          aria-label="Search or Add"
          onClick={onSearch}
          prefix={<Search aria-hidden />}
          className="pointer-events-auto h-12 touch:h-12 min-w-0 flex-1 justify-start gap-2 bg-background px-4 font-normal text-muted-foreground shadow-lg dark:bg-background"
        >
          Search or Add
        </Button>
        <Button
          svgOnly
          aria-label={badgeLabel ? `Menu, ${badgeLabel}` : "Menu"}
          aria-haspopup="dialog"
          onClick={onMenu}
          className="pointer-events-auto relative size-12 touch:size-12 bg-background shadow-lg dark:bg-background"
        >
          <span aria-hidden className="relative inline-flex">
            <Menu />
            <NavBadge count={badge} tone={badgeTone} />
          </span>
        </Button>
      </div>
    </nav>
  );
}
