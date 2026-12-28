import type { displayPatch } from "../api/contract/settings.ts";
import type { Infer } from "../api/contract/schema.ts";
import type { Documents } from "./documents.ts";

export const displayKey = "display";

export type DisplayPatch = Infer<typeof displayPatch>;

/** The household-wide view defaults: where a browser or session starts. */
export type Display = Required<Omit<DisplayPatch, "upcoming_filters">> & {
  upcoming_filters: Required<NonNullable<DisplayPatch["upcoming_filters"]>>;
};

const defaults: Display = {
  season_order: "oldest_first",
  seasons_open: "none",
  manual_search_sort: "best_first",
  upcoming_display: "agenda",
  upcoming_filters: { kind: "all", wanted_only: false, hide_imported: false },
};

export function display(documents: Documents): Display {
  const stored = documents.get<Display>(displayKey);
  return {
    ...defaults,
    ...stored,
    upcoming_filters: {
      ...defaults.upcoming_filters,
      ...stored?.upcoming_filters,
    },
  };
}

export function patchDisplay(
  current: Display,
  { upcoming_filters, ...patch }: DisplayPatch,
): Display {
  return {
    ...current,
    ...patch,
    upcoming_filters: { ...current.upcoming_filters, ...upcoming_filters },
  };
}
