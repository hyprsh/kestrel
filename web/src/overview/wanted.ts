// The Wanted Versions the Overview's Searching card lists: one per Wanted Slot of a Title, Long Missing first, then the
// ones Wanted longest. Read from the Library rows (`GET /titles`), which the live stream keeps current.
import type { TitleRow } from "../api/queries";
import { plural } from "../format";
import { slotVersions, type Resolution } from "../library/slots";

export type WantedItem = {
  versionId: number;
  titleId: number;
  title: string;
  hasPoster: boolean;
  slot: Resolution;
  /** A Series' Wanted episodes, null for a Movie. */
  episodes: number | null;
  longMissing: boolean;
  /** When the Title first became Wanted (ISO), null when the row does not say. */
  since: string | null;
};

/** Every Wanted Version of the rows, Long Missing first, then the longest Wanted; the same Title's Slots keep their order. */
export function wantedVersions(rows: TitleRow[]): WantedItem[] {
  const items = rows.flatMap((r) =>
    slotVersions(r).flatMap((s) =>
      s.state !== "wanted"
        ? []
        : [
            {
              versionId: s.id,
              titleId: r.id,
              title: r.title,
              hasPoster: r.has_poster,
              slot: s.slot,
              episodes:
                r.kind === "series"
                  ? (r.wanted_episodes?.wanted ?? null)
                  : null,
              longMissing: s.long_missing,
              since: r.wanted_since,
            },
          ],
    ),
  );
  const t = (i: WantedItem) => (i.since ? Date.parse(i.since) : Infinity);
  return items.sort(
    (a, b) => Number(b.longMissing) - Number(a.longMissing) || t(a) - t(b),
  );
}

/** "3 episodes" for a Series, nothing for a Movie: the Slot is the row's chip. */
export const wantedWhat = (i: WantedItem) =>
  i.episodes ? plural(i.episodes, "episode") : "";

/** "Wanted 100 days", "Wanted today": how long it has been. A Long Missing one reads the same: the card's Wanted line counts them. */
export function wantedWhy(i: WantedItem, now: number): string {
  const days = i.since
    ? Math.max(0, Math.floor((now - Date.parse(i.since)) / 86_400_000))
    : null;
  const age = days === null ? null : days === 0 ? "today" : plural(days, "day");
  return age ? `Wanted ${age}` : "Wanted";
}
