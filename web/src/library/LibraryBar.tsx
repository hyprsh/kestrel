// The Library's Status section of the Filter menu (All, Wanted, Long Missing, Downloading, Not out yet, Not monitored,
// each with its count) and the panel's actions: the "…" menu with the Library-wide maintenance (Adopt, Clean Up) and
// Add Title.
import { Bookmark, Plus } from "lucide-react";
import { usePhone } from "../responsive";
import { stateTabs, type StateTab } from "./filter";
import { Button } from "../components/Button";
import { DotsMenu, MenuItem, MenuSection } from "../components/Menu";

/**
 * The Status section of the Filter menu: All, Wanted, Long Missing, Downloading, Not out yet and Not monitored, each with
 * its count. A status is the filter's `is:` term (see ./filter.ts), so it is kept in the address bar like the rest; All
 * takes the term out. `selected` is '' when the filter's `is:` is no status of this list.
 */
export function StatusSection({
  selected,
  counts,
  onSelect,
}: {
  selected: StateTab | "";
  counts: Record<StateTab, number> | null;
  onSelect: (tab: StateTab) => void;
}) {
  return (
    <MenuSection title="Status">
      {stateTabs.map((t) => {
        const n = counts?.[t.value];
        return (
          <MenuItem
            key={t.value}
            role="radio"
            checked={selected === t.value}
            prefix={
              t.value === "unmonitored" ? (
                <Bookmark aria-hidden className="size-4" />
              ) : undefined
            }
            onSelect={() => onSelect(t.value)}
            suffix={
              n === undefined ? undefined : (
                <span
                  className={`tabular-nums ${t.value === "long_missing" && n > 0 ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {n}
                </span>
              )
            }
          >
            {t.label}
          </MenuItem>
        );
      })}
    </MenuSection>
  );
}

/** The Library-wide actions that are not about the Titles shown: Adopt and Clean Up, and on a phone Select Titles, since its rows show no tick boxes until then. */
export function LibraryMenu({
  onAdopt,
  onCleanup,
  onTick,
}: {
  onAdopt: () => void;
  onCleanup: () => void;
  onTick?: () => void;
}) {
  return (
    <DotsMenu aria-label="Library actions" width={240}>
      {onTick && <MenuItem onSelect={onTick}>Select Titles</MenuItem>}
      <MenuItem onSelect={onAdopt} description="Take in files already on disk">
        Adopt Existing Library
      </MenuItem>
      <MenuItem
        onSelect={onCleanup}
        description="Delete files no Version holds"
      >
        Clean Up Unmanaged Files
      </MenuItem>
    </DotsMenu>
  );
}

/** The panel's primary action: a "+" icon button named Add Title (a phone's is a touch size larger). */
export function AddTitle({ onAdd }: { onAdd: () => void }) {
  const phone = usePhone();
  return (
    <Button
      variant="primary"
      size={phone ? "medium" : "small"}
      svgOnly={phone}
      aria-label="Add Title"
      onClick={onAdd}
    >
      <Plus />
      {!phone && "Add Title"}
    </Button>
  );
}
