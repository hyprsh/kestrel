// A Title's Versions as the screens see them: one in HD and one in 4K at most, shown in that order. The code calls the
// place a Version takes its "slot"; its key is the resolution.
import type { Episode, Profile, TitleDetail } from "../api/queries";

export type Resolution = keyof TitleDetail["versions"];
/** One of a Title's Versions, with the slot it takes. */
export type TitleVersion = NonNullable<TitleDetail["versions"]["hd"]> & {
  slot: Resolution;
};
export type SlotInfo = { key: string; name: string; short: string };

export const resolutionKeys: readonly Resolution[] = ["hd", "uhd"];
const labels: Record<string, string> = { hd: "HD", uhd: "4K" };

export type SlotNames = {
  name: (key: string) => string;
  /** The label as a chip shows it. */
  short: (key: string) => string;
  /** `keys` in HD, 4K order; a key that is neither goes last. */
  order: <T extends string>(keys: readonly T[]) => T[];
};

const rank = (key: string) => {
  const i = resolutionKeys.indexOf(key as Resolution);
  return i < 0 ? resolutionKeys.length : i;
};

export const slotNames: SlotNames = {
  name: (key) => labels[key] ?? key,
  short: (key) => labels[key] ?? key,
  order: (keys) => [...keys].sort((a, b) => rank(a) - rank(b)),
};

export const useSlotNames = () => slotNames;

/** The Profiles a Version of `resolution` can use: enabled, of that resolution and backing the kind. */
export const profilesFor = (
  profiles: readonly Profile[],
  kind: TitleDetail["kind"],
  resolution: string,
): Profile[] =>
  profiles.filter(
    (p) => p.enabled && p.resolution === resolution && p.kinds.includes(kind),
  );

/** The Versions something has, HD first, each with its slot. */
export function slotVersions<V>(of: {
  versions: { hd: V | null; uhd: V | null };
}): (V & { slot: Resolution })[] {
  return resolutionKeys.flatMap((slot) => {
    const v = of.versions[slot];
    return v ? [{ ...v, slot }] : [];
  });
}

/** The Versions of a Title as columns. */
export const slotsOf = (title: Pick<TitleDetail, "versions">): SlotInfo[] =>
  slotVersions(title).map((v) => ({
    key: v.slot,
    name: slotNames.name(v.slot),
    short: slotNames.short(v.slot),
  }));

type Cell = NonNullable<Episode["versions"]["hd"]>;

/** An episode's cell in a slot (null: the Title has no Version there). */
export const cellOf = (
  e: Pick<Episode, "versions">,
  key: string,
): Cell | null => e.versions[key as Resolution] ?? null;

/**
 * The state of an episode across all its Slots as one square: `filled` (every Slot has it), `partial` (some Slots have
 * it, some Wanted), `wanted` (all Wanted), `long_missing` (Long Missing in any Slot and not downloading: it counts
 * here once, not also as Wanted), `downloading` (any Slot is downloading), `unreleased` (not aired) or `unmonitored`.
 */
export type Combined =
  | "filled"
  | "partial"
  | "wanted"
  | "long_missing"
  | "downloading"
  | "unreleased"
  | "unmonitored";

export function combinedState(
  e: Pick<Episode, "versions" | "monitored">,
  keys: readonly string[],
): Combined {
  const cells = keys.flatMap((k) => cellOf(e, k) ?? []);
  const states = cells.map((c) => c.state as string);
  const live = states.filter((s) => s !== "unmonitored");
  if (live.length === 0) return "unmonitored";
  if (live.includes("downloading")) return "downloading";
  if (cells.some((c) => c.state === "wanted" && c.long_missing))
    return "long_missing";
  const have = live.filter((s) => s === "filled").length;
  const wanted = live.filter((s) => s === "wanted").length;
  if (wanted > 0) return have > 0 ? "partial" : "wanted";
  if (live.every((s) => s === "unreleased")) return "unreleased";
  return "filled";
}
