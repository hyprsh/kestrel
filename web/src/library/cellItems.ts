// What an episode's sheet offers for one Version, built from the episodes' actions (EpisodeActions.tsx), and how that Version's state
// reads (its kind and its words).
import {
  Activity,
  BookmarkCheck,
  ListFilter,
  MonitorUp,
  Search,
  type LucideIcon,
} from "lucide-react";
import type { Episode } from "../api/queries";
import type { QueueItem } from "../api/queue";
import { percent } from "../format";
import { placePath, useOpenPlace } from "../place";
import type { EpisodeActions } from "./EpisodeActions";
import { episodeCode, type EpisodeVersion } from "./episodes";
import { cellOf } from "./slots";

type CellKind = "done" | "wanted" | "downloading" | "out" | "off";

export type CellItem = {
  label: string;
  /** A line under the label. */
  sub?: string;
  icon: LucideIcon;
  disabled?: boolean;
  /** Why it is disabled. */
  reason?: string;
  onSelect: () => void;
};

/** How a Version's state of an episode reads: its kind, and in words. */
export type CellView = { kind: CellKind; say: string };

/** One Version's cell of an episode: null for a Slot the Title has no Version in. */
export function episodeCellView(
  e: Episode,
  slot: string,
  grab: QueueItem | undefined,
): CellView | null {
  const cell = cellOf(e, slot);
  if (!cell) return null;
  switch (cell.state as string) {
    case "filled":
      return { kind: "done", say: "Have" };
    case "wanted": {
      const text = cell.long_missing ? "Long Missing" : "Wanted";
      return { kind: "wanted", say: text };
    }
    case "downloading": {
      const pct =
        grab && grab.bytes_total > 0
          ? percent(
              grab.bytes_total,
              grab.phase === "importing" ? 0 : grab.bytes_left,
            )
          : null;
      return {
        kind: "downloading",
        say: pct === null ? "Downloading" : `Downloading ${pct}%`,
      };
    }
    case "unreleased":
      return { kind: "out", say: "Not out yet" };
    default:
      return {
        kind: "off",
        say:
          slot === "uhd" && e.monitored && !e.uhd
            ? "Not wanted in 4K"
            : "Not monitored",
      };
  }
}

/** The builder of the items of an episode's sheet. */
export function useCellItems(actions: EpisodeActions) {
  const openPlace = useOpenPlace();
  const activity: CellItem = {
    label: "Open in Activity",
    sub: "See the download",
    icon: Activity,
    onSelect: () => openPlace(placePath("activity")),
  };
  return {
    episode(v: EpisodeVersion, e: Episode, view: CellView): CellItem[] {
      const code = episodeCode(e);
      const scope = { season: e.season, episode_ids: [e.id] };
      const manual: CellItem = {
        label: `Manual Search ${code} (${v.slotName})…`,
        sub: "Pick a Release yourself",
        icon: ListFilter,
        onSelect: () => actions.manual(v, scope, code),
      };
      switch (view.kind) {
        case "wanted":
          return [
            {
              label: `Search ${code} for ${v.slotName}`,
              sub: "Asks the indexers for it",
              icon: Search,
              onSelect: () =>
                actions.search(
                  [e],
                  code,
                  (ids) => ({ season: e.season, episode_ids: ids }),
                  v.slot,
                ),
            },
            manual,
          ];
        case "downloading":
          return [manual, activity];
        case "off":
          if (v.slot === "uhd" && !e.uhd && actions.fourK)
            return [
              manual,
              {
                label: `Get ${code} in 4K`,
                sub: "Search for it in 4K too",
                icon: MonitorUp,
                onSelect: () => actions.fourK!.episodes([e], true),
              },
            ];
          return [
            manual,
            {
              label: `Monitor ${code}`,
              sub: "Search for it again",
              icon: BookmarkCheck,
              onSelect: () => actions.monitor([e], true),
            },
          ];
        default:
          return [manual];
      }
    },
  };
}
