// chrome: domain-visual
import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Episode } from "../api/queries";
import type { QueueItem } from "../api/queue";
import type { EpisodeActions } from "./EpisodeActions";
import { EpisodeRow } from "./EpisodeRow";
import { weekdayDay } from "./cellDetail";
import { episodeCode } from "./episodes";
import type { SlotInfo } from "./slots";
import { Button } from "../components/Button";

/** The episodes not aired yet, folded into one row of the list under `episodes`: `expanded` has them among the rows, with this row to fold them again. */
export type UnairedFold = {
  episodes: Episode[];
  expanded: boolean;
  onToggle: () => void;
  atStart: boolean;
};

/** "6 more, not aired yet (S05E11 – S05E16, from Mon, Nov 2)": what the fold row says. */
function foldText(eps: Episode[]): string {
  const numbers = eps.map((e) => e.number);
  const first = eps.find((e) => e.number === Math.min(...numbers))!;
  const last = eps.find((e) => e.number === Math.max(...numbers))!;
  const dates = eps.flatMap((e) => (e.air_date ? [e.air_date] : [])).sort();
  const codes =
    first === last
      ? episodeCode(first)
      : `${episodeCode(first)} – ${episodeCode(last)}`;
  return `${eps.length} more, not aired yet (${codes}${dates.length > 0 ? `, from ${weekdayDay(dates[0])}` : ""})`;
}

/**
 * The shown season's episodes (EpisodeRow.tsx). The Versions come from `slots`, any number of them (at most four).
 *
 * The rows have a roving cursor: j/k or the arrows up and down move between rows, Enter or Space opens a row's sheet, x ticks (X a range),
 * s searches, m opens Manual search, Home and End jump to the first and last row.
 * `found` is the episode a search named: its row is highlighted and scrolled into view.
 */
export function EpisodeRows({
  season,
  episodes,
  slots,
  actions,
  found,
  grabs,
  fold,
}: {
  season: number;
  episodes: Episode[];
  slots: SlotInfo[];
  actions: EpisodeActions;
  found: number | null;
  /** The queue's Grabs of this Series by Slot and episode (cellDetail.ts), for the progress a downloading Version shows. */
  grabs: Map<string, QueueItem>;
  fold?: UnairedFold;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [row, setRow] = useState(0);

  // Another season: the cursor starts at its top again.
  const [shownSeason, setShownSeason] = useState(season);
  if (shownSeason !== season) {
    setShownSeason(season);
    setRow(0);
  }
  const [focusNext, setFocusNext] = useState(false);
  useEffect(() => {
    if (!focusNext) return;
    // A row is focused through its button.
    grid.current
      ?.querySelector<HTMLElement>(`[data-row="${row}"] button[data-cell]`)
      ?.focus();
    setFocusNext(false);
  }, [focusNext, row]);

  // The found episode scrolls into view (a Title page scrolls as a whole), and the cursor goes to it.
  const foundAt =
    found === null ? -1 : episodes.findIndex((e) => e.id === found);
  useEffect(() => {
    if (foundAt < 0) return;
    setRow((p) => (p === foundAt ? p : foundAt));
    grid.current
      ?.querySelector<HTMLElement>(`[data-episode="${found}"]`)
      ?.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [found, foundAt]);

  const move = (r: number) => {
    setRow(Math.min(Math.max(r, 0), episodes.length - 1));
    setFocusNext(true);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target instanceof Element ? e.target : null;
    const rowEl = target?.closest<HTMLElement>("[data-row]") ?? null;
    const idx = rowEl ? Number(rowEl.dataset.row) : row;
    const current = episodes[idx];
    if (actions.onKey(e, current ?? null)) return;
    const go = (r: number) => {
      e.preventDefault();
      e.stopPropagation(); // the Library's own j/k/Enter must not also fire
      move(r);
    };
    switch (e.key) {
      case "ArrowDown":
      case "j":
        return go(idx + 1);
      case "ArrowUp":
      case "k":
        return go(idx - 1);
      case "Home":
        return go(0);
      case "End":
        return go(episodes.length - 1);
    }
  };

  return (
    <div
      ref={grid}
      role="rowgroup"
      aria-label={`${season === 0 ? "Specials" : `Season ${season}`} episodes`}
      onKeyDown={onKeyDown}
    >
      {fold?.atStart && <FoldRow fold={fold} />}
      {episodes.map((ep, i) => (
        <EpisodeRow
          key={ep.id}
          episode={ep}
          slots={slots}
          index={i}
          tabbable={i === Math.min(row, episodes.length - 1)}
          found={ep.id === found}
          grabs={grabs}
          actions={actions}
          onFocus={() => setRow(i)}
        />
      ))}
      {fold && !fold.atStart && <FoldRow fold={fold} />}
    </div>
  );
}

/** The row that folds the episodes not aired yet away, and brings them back. */
function FoldRow({ fold }: { fold: UnairedFold }) {
  const Icon = fold.expanded ? ChevronUp : ChevronDown;
  return (
    <div
      role="row"
      className="flex border-t border-border bg-foreground/5 px-3 py-1"
    >
      <span role="cell" className="flex min-w-0 max-w-full">
        <Button
          variant="tertiary"
          size="small"
          className="max-w-full"
          aria-expanded={fold.expanded}
          title={foldText(fold.episodes)}
          prefix={<Icon aria-hidden className="size-3.5" />}
          onClick={fold.onToggle}
        >
          <span className="min-w-0 truncate">
            {fold.expanded
              ? "Hide the Episodes Not Aired Yet"
              : foldText(fold.episodes)}
          </span>
        </Button>
      </span>
    </div>
  );
}
