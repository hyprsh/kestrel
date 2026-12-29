// chrome: domain-visual
import type { ReactNode } from "react";
import type { Episode } from "../api/queries";
import { plural } from "../format";
import { EpisodeDeleteConfirm } from "./DeleteFiles";
import { SeasonMenu, type EpisodeActions } from "./EpisodeActions";
import { monthDay } from "./cellDetail";
import {
  seasonName,
  seasonRow,
  slotTally,
  tallyCount,
  type SlotTally,
} from "./episodes";
import { combinedState, type Combined, type SlotInfo } from "./slots";
import { seasonAir } from "./seasonAir";
import { Badge } from "../components/Badge";

/** A Version's row of a season in words, for the row's name: "Standard 8 of 10, 2 downloading, 6 not aired". */
function say(t: SlotTally, name: string, leftOut: boolean): string {
  if (t.counted === 0 && t.filled === 0)
    return `${name} ${leftOut ? "not wanted" : tallyCount(t)}`;
  const parts = [`${name} ${t.filled} of ${t.counted}`];
  if (t.wanted > 0) parts.push(`${t.wanted} Wanted`);
  if (t.downloading > 0) parts.push(`${t.downloading} downloading`);
  if (t.unaired > 0) parts.push(`${t.unaired} not aired`);
  return parts.join(", ");
}

/**
 * What a season says about itself in one line, for the name of its row: "Complete" (only when nothing in it is unmonitored),
 * "6 Wanted · 6 downloading", "5 not monitored", "Not aired", "Not monitored" (nothing in it is monitored).
 */
function standing(states: Combined[], monitored: boolean): string {
  if (!monitored) return "Not monitored";
  const n = (...ks: Combined[]) => states.filter((s) => ks.includes(s)).length;
  const wanted = n("wanted", "partial");
  const long = n("long_missing");
  const downloading = n("downloading");
  const unaired = n("unreleased");
  const off = n("unmonitored");
  const off_ = off > 0 ? `${off} not monitored` : null;
  if (wanted > 0 || long > 0 || downloading > 0) {
    return [
      wanted > 0 ? `${wanted} Wanted` : null,
      long > 0 ? `${long} Long Missing` : null,
      downloading > 0 ? `${downloading} downloading` : null,
      off_,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (off > 0) return off_!;
  if (unaired === states.length) return "Not aired";
  return unaired > 0 ? `Complete · ${unaired} not aired` : "Complete";
}

/** A season's air years as its row says them: "2008", "2012–2013", or "from Sep 29" while nothing in it has aired. */
function years(eps: Episode[], now: number): string | null {
  const dates = eps
    .map((e) => e.air_date)
    .filter((d): d is string => !!d)
    .sort();
  if (dates.length === 0) return null;
  const first = dates[0];
  if (new Date(`${first}T00:00:00Z`).getTime() > now)
    return `from ${monthDay(first)}`;
  const [a, b] = [first.slice(0, 4), dates[dates.length - 1].slice(0, 4)];
  return a === b ? a : `${a}–${b}`;
}

/**
 * The season shown (SeasonPicker.tsx picks it): its name with "19 episodes · 2024", what each Version has of it and the season's ⋯
 * menu, over its episodes (`children`, EpisodeRows.tsx). A season that is not monitored has its name dimmed, never its ⋯.
 */
export function SeasonHead({
  season: n,
  episodes: eps,
  latest,
  slots,
  actions,
  onSelectAll,
  now,
  menuExtra,
  children,
}: {
  season: number;
  episodes: Episode[];
  /** Whether this is the Series' last season, which says when it airs. */
  latest: boolean;
  slots: SlotInfo[];
  actions: EpisodeActions;
  /** Ticks every episode of the season. */
  onSelectAll: () => void;
  now: number;
  /** More items of the season's ⋯ menu. */
  menuExtra?: ReactNode;
  children: ReactNode;
}) {
  const keys = slots.map((s) => s.key);
  const name = seasonName(n);
  const monitored = eps.some((e) => e.monitored);
  const states = eps.map((e) =>
    e.monitored ? combinedState(e, keys) : "unmonitored",
  );
  const tallies = slots.map((s) => slotTally(eps, s.key));
  // Monitored, with every episode left out of 4K.
  const leftOut = slots.map(
    (s) => s.key === "uhd" && monitored && eps.every((e) => !e.uhd),
  );
  const air = n > 0 ? seasonAir(eps, now, latest) : null;
  const meta = [
    eps.length > 0 ? plural(eps.length, "episode") : null,
    years(eps, now),
  ]
    .filter(Boolean)
    .join(" · ");
  const label = `${name}: ${standing(states, monitored)}${monitored ? `, ${tallies.map((t, i) => say(t, slots[i].name, leftOut[i])).join("; ")}` : ""}`;
  const full = air ? `${label} · ${air.text}` : label;
  return (
    <div
      role="presentation"
      data-monitored={monitored ? "on" : "off"}
      data-season={n}
    >
      <div
        role="row"
        className="flex min-h-14 items-center justify-between gap-2 rounded-t-lg bg-foreground/5 px-1.5 py-2"
      >
        <span role="rowheader" className="flex min-w-0 items-center p-1">
          <span className="sr-only">{full}</span>
          <span aria-hidden className="flex min-w-0 flex-col gap-0.5">
            <span className="flex min-w-0 items-center gap-2">
              <span
                className={`text-sm font-medium ${monitored ? "" : "text-muted-foreground opacity-75"}`}
              >
                {name}
              </span>
              {air && (
                <Badge variant={air.tone} contrast="low" size="sm">
                  {air.text}
                </Badge>
              )}
            </span>
            <span
              className={`text-xs truncate text-muted-foreground ${monitored ? "" : "opacity-75"}`}
            >
              {meta}
            </span>
            {monitored && (
              <span className="text-xs text-muted-foreground">
                {tallies
                  .flatMap((t, i) =>
                    t.counted > 0
                      ? [`${slots[i].name} ${t.filled} of ${t.counted}`]
                      : [],
                  )
                  .join(" · ")}
              </span>
            )}
          </span>
        </span>
        <span role="cell" className="flex items-center justify-center">
          <SeasonMenu
            actions={actions}
            season={n}
            episodes={eps}
            monitored={monitored}
            onSelectAll={onSelectAll}
            extra={menuExtra}
          />
        </span>
      </div>
      <EpisodeDeleteConfirm deletes={actions.deletes} at={seasonRow(n)} />
      {children}
    </div>
  );
}
