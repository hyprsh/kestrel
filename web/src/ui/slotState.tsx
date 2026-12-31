// chrome: domain-visual
// One state language for a Slot, the same on every screen: seven states, each a dot, and the legend that names them. The
// Slot chip, the Upcoming agenda and Month grid, and the popovers all draw their dots here.

/** The seven states: Have, Downloading, Wanted, Long Missing, Not out yet, Upgrade wanted, Not monitored. */
export type SlotDotState =
  | "filled"
  | "downloading"
  | "wanted"
  | "long_missing"
  | "unreleased"
  | "upgrade"
  | "unmonitored";

const dots: Record<SlotDotState | "none", string> = {
  filled: "bg-green-600",
  downloading: "bg-blue-600",
  wanted: "shadow-[inset_0_0_0_2px_var(--color-amber-500)]",
  long_missing: "shadow-[inset_0_0_0_2px_var(--destructive)]",
  unreleased: "shadow-[inset_0_0_0_2px_var(--muted-foreground)]", // a neutral ring
  upgrade:
    "bg-green-600 shadow-[0_0_0_2px_var(--muted),0_0_0_3px_var(--color-amber-500)]",
  unmonitored: "bg-muted-foreground", // a neutral filled dot
  none: "opacity-40 shadow-[inset_0_0_0_1px_var(--border)]",
};

/**
 * The state a Version is drawn in: Long Missing is a Wanted one that has been so for long, Upgrade wanted a Have one below its
 * Cutoff.
 */
export const dotState = (
  state: string | null,
  longMissing = false,
  cutoff: "below" | "at" | null = null,
): SlotDotState | null =>
  state === null
    ? null
    : state === "wanted" && longMissing
      ? "long_missing"
      : state === "filled" && cutoff === "below"
        ? "upgrade"
        : state in dots
          ? (state as SlotDotState)
          : "unmonitored";

/**
 * The state a Version is shown in once the Title's monitoring is counted: a Title that is not monitored reads Not monitored
 * even when its Version is also not out yet, because nothing will happen once it is out. Every screen that draws one state for
 * a Version (the Library row, its Slot chips and filter) ranks the two this way, from here.
 */
export const shownState = <S extends string | null>(
  state: S,
  monitored: boolean,
): S | "unmonitored" =>
  state === "unreleased" && !monitored ? "unmonitored" : state;

/** The words of each state, as the legend and a tooltip say them. */
export const stateName: Record<SlotDotState, string> = {
  filled: "Have",
  downloading: "Downloading",
  wanted: "Wanted",
  long_missing: "Long Missing",
  unreleased: "Not out yet",
  upgrade: "Upgrade wanted",
  unmonitored: "Not monitored",
};

/** The dot of a state (null: no Version). `className` replaces the size, `size-2`. */
export function StateDot({
  state,
  className = "size-2",
}: {
  state: string | null;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      data-state={state ?? "none"}
      className={`inline-block shrink-0 rounded-full ${dots[state && state in dots ? (state as SlotDotState) : state ? "unmonitored" : "none"]} ${className}`}
    />
  );
}

const legendOrder: SlotDotState[] = [
  "filled",
  "downloading",
  "wanted",
  "long_missing",
  "unreleased",
  "upgrade",
  "unmonitored",
];

/** The legend: the seven states with their dots. */
export function SlotLegend({
  states = legendOrder,
  className = "",
}: {
  states?: SlotDotState[];
  className?: string;
}) {
  return (
    <ul
      aria-label="Legend"
      className={`text-xs flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground ${className}`}
    >
      {states.map((s) => (
        <li key={s} className="inline-flex items-center gap-1.5">
          <StateDot state={s} />
          {stateName[s]}
        </li>
      ))}
    </ul>
  );
}
