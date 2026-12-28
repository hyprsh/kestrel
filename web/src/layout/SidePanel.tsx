// chrome: layout
import { NavList } from "../components/NavList";
import { Pill } from "../components/Pill";
import { X } from "lucide-react";
import { createContext, useContext, type ReactNode } from "react";
import { usePhone } from "../responsive";
import { PageHeader } from "./PageHeader";

/**
 * What a phone's panel header shows between the screen name and the screen's own actions (what runs, Health). The Shell
 * provides it, so a screen gets them without knowing about either.
 */
export const SidePanelPhoneContext = createContext<ReactNode>(null);

/**
 * A screen's header. The screen renders it first, its content after it. On a desktop it is a PageHeader (`title` as the
 * h1, the `footer`'s status, then `actions`, the icon buttons) over one row holding the `views` (SidePanelViews), the
 * `filter` field and the `controls` (a FilterButton, a SortButton), then `chips` (FilterChips). With `column` it is
 * instead a column beside the content, for Settings and its list of sections. On a phone the same props become
 * the screen's top header (sticky and opaque, clear of the status bar, like the TitleBar): the name with Health and the
 * actions, under them the filter field with the controls as icons. A phone shows no `views` and no footer.
 */
export function SidePanel({
  title,
  actions,
  filter,
  controls,
  chips,
  views,
  footer,
  column = false,
}: {
  /** The screen's name: the h1 and the panel's accessible name. */
  title: string;
  actions?: ReactNode;
  filter?: ReactNode;
  controls?: ReactNode;
  chips?: ReactNode;
  views?: ReactNode;
  footer?: ReactNode;
  column?: boolean;
}) {
  const phone = usePhone();
  const extras = useContext(SidePanelPhoneContext);
  if (phone)
    return (
      <header className="sticky top-0 z-10 flex shrink-0 flex-col gap-2.5 border-b border-border bg-background px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-2.5">
        <div className="flex h-8 items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight min-w-fit flex-1">
            {title}
          </h1>
          {extras}
          {actions}
        </div>
        {(filter || controls) && (
          <div className="flex items-center gap-2">
            {filter && <div className="min-w-0 flex-1">{filter}</div>}
            {controls}
          </div>
        )}
        {chips}
      </header>
    );
  if (!column)
    return (
      <aside aria-label={title} className="flex shrink-0 flex-col">
        <PageHeader
          title={title}
          actions={
            <>
              {footer && (
                <div className="text-xs flex items-center gap-4 text-muted-foreground">
                  {footer}
                </div>
              )}
              {actions}
            </>
          }
        />
        {(views || filter || controls) && (
          <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
            {views}
            {/* Top-aligned, so a warning under the filter field does not move the buttons. */}
            <div className="ml-auto flex min-w-0 items-start gap-2">
              {filter && <div className="w-64 min-w-0 shrink">{filter}</div>}
              {controls}
            </div>
          </div>
        )}
        {chips && <div className="flex px-4 pt-2 empty:hidden">{chips}</div>}
      </aside>
    );
  return (
    <aside
      aria-label={title}
      className="flex min-h-0 w-[280px] shrink-0 flex-col border-r border-border bg-background"
    >
      <div className="flex shrink-0 flex-col gap-2.5 pt-3.5 pr-3 pb-2.5 pl-4">
        <div className="flex h-8 items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight min-w-0 flex-1 truncate">
            {title}
          </h1>
          {actions}
        </div>
        {filter}
        {controls && <div className="flex items-center gap-2">{controls}</div>}
        {chips}
      </div>
      {views && (
        <div className="min-h-0 shrink overflow-y-auto px-2 pb-3">{views}</div>
      )}
      <div className="flex-1" />
      {footer && (
        <footer className="text-xs flex shrink-0 items-center justify-between gap-3 border-t border-border px-4 py-2 text-muted-foreground">
          {footer}
        </footer>
      )}
    </aside>
  );
}

/**
 * The main content beside a panel: it scrolls itself and pads its content 24px above and below and 32px at the sides (16 all
 * round on a phone). `reading` keeps the column to 880px, left aligned, for text and cards (Settings, Health); a
 * screen of a wide list or grid (Upcoming, Activity's History table) leaves it off. The Log's table runs edge to edge and has no PanelContent. It is
 * `relative` so a screen reader's hidden table (`sr-only`, absolutely placed) stays inside it rather than lengthening the page.
 */
export function PanelContent({
  reading = false,
  children,
}: {
  reading?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="relative min-h-0 min-w-0 flex-1 overflow-auto dock-clear">
      <div className={`p-4 sm:px-8 sm:py-6 ${reading ? "max-w-[880px]" : ""}`}>
        {children}
      </div>
    </div>
  );
}

/** One removable chip of the active filter, for FilterChips: `label` ("Wanted") and what removing it does. */
export type FilterChip = { key: string; label: string; onRemove: () => void };

/**
 * The active filter terms as removable chips under the Filter and Sort row. Each is a button named "Remove Wanted";
 * nothing renders while there are none. `filterChips` (src/filter/chips.ts) builds them from a query.
 */
export function FilterChips({ chips }: { chips: readonly FilterChip[] }) {
  if (chips.length === 0) return null;
  return (
    <ul aria-label="Active filters" className="flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <li key={c.key}>
          <Pill size="sm" onClick={c.onRemove} aria-label={`Remove ${c.label}`}>
            <span className="inline-flex items-center gap-1">
              {c.label}
              <X className="size-3" aria-hidden />
            </span>
          </Pill>
        </li>
      ))}
    </ul>
  );
}

/**
 * The "Views" section of a panel: a short list of named pages or presets of the screen (Log's Errors, Upcoming's This week). Its
 * rows are `NavItem`s with an `icon`, `current`, an `onClick` and a `trailing` count (a number joins the row's name).
 */
export function SidePanelViews({ children }: { children: ReactNode }) {
  return (
    // In a row over the content: the group's title is for screen readers there.
    <div className="min-w-0 [&_ul_ul]:flex-row [&_ul_ul]:flex-wrap [&_ul_ul]:gap-1 [&_li>div]:sr-only [&_button]:h-8 [&_button]:w-auto pointer-coarse:[&_button]:h-11">
      <NavList aria-label="Views">
        <NavList.Group title="Views">{children}</NavList.Group>
      </NavList>
    </div>
  );
}
