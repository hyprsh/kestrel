// chrome: domain-visual
// A Slot's state as a Pill: the Slot's short label (STD, 4K, DE) with a status dot for its state, and the full state in
// its tooltip. The Series' episode rows, the Movie header and the phone's rows share it; a list longer than `max` ends in a
// "+N" chip that lists the rest in its tooltip. It takes any number of Slots. A chip with a `wrap` is a button: the wrap
// puts a popover on it with just that Slot (its file, its search, its download or its monitoring).
import { Pill } from "../components/Pill";
import type { DotState, DotVariant } from "../components/StatusDot";
import type { ReactElement } from "react";
import {
  StateDot,
  stateName,
  dotState,
  type SlotDotState,
} from "../ui/slotState";
import { useSlotNames } from "./slots";
import { Popover } from "../components/Popover";

export { StateDot };

export type ChipData = {
  key: string;
  short: string;
  state: string | null;
  tip: string;
  text?: string;
  /** What the "+N" popover says of this Slot when it is folded in: its name, its Profile and its count or state. */
  more?: { name: string; profile?: string; text: string };
  /** Opens the Title at this Slot; the "+N" popover's row for the Slot is a button that calls it. */
  onOpen?: () => void;
  /** Puts the Slot's popover on the chip's button; without it the chip is plain text. */
  wrap?: (trigger: ReactElement) => ReactElement;
};

/** The dot's state for each of the Slot's states but Upgrade wanted, which draws its own; Not out yet and Not monitored are both gray, told apart by `pillVariant`. */
const pillStatus: Record<Exclude<SlotDotState, "upgrade">, DotState> = {
  filled: "success",
  downloading: "info",
  wanted: "warning",
  long_missing: "error",
  unreleased: "neutral",
  unmonitored: "neutral",
};

/** Not out yet is a gray ring and Not monitored a solid gray dot; the tooltip and accessible name say which. */
const pillVariant: Partial<Record<SlotDotState, DotVariant>> = {
  unreleased: "outline",
};

/** One chip: a Pill with the state's dot, the Slot's label and `text` after it ("40%", "Wanted"). */
function SlotPill({ chip, tabIndex }: { chip: ChipData; tabIndex?: number }) {
  const state =
    chip.state && chip.state in stateName ? (chip.state as SlotDotState) : null;
  const pill = (
    <Pill
      size="sm"
      // Upgrade wanted has its own dot, a Have one with a ring, where the others are the Pill's.
      status={
        state === "upgrade" ? undefined : state ? pillStatus[state] : "neutral"
      }
      icon={
        state === "upgrade" && (
          <StateDot state={state} className="mx-[3px] size-1.5" />
        )
      }
      statusVariant={state ? pillVariant[state] : undefined}
      trailing={chip.text}
      title={chip.tip}
      aria-label={chip.tip}
      // A chip without a popover is plain text, and the Pill draws it as a span: it needs its role for the name.
      role={chip.wrap ? undefined : "img"}
      tabIndex={chip.wrap ? tabIndex : undefined}
      data-slot={chip.key}
      data-state={chip.state ?? "none"}
      className="shrink-0 whitespace-nowrap"
    >
      {chip.short}
    </Pill>
  );
  return chip.wrap ? chip.wrap(pill) : pill;
}

/** "+N": a button whose popover lists the folded Slots, a line each (dot, name, Profile, count or state). */
function More({ rest }: { rest: ChipData[] }) {
  const trigger = (
    <Pill
      size="sm"
      onClick={() => {}}
      title={rest.map((c) => c.tip).join("\n")}
      aria-label={`${rest.length} more Versions`}
      data-more=""
      className="shrink-0 whitespace-nowrap"
    >
      +{rest.length}
    </Pill>
  );
  return (
    // Not the row's: a click here opens the list, not the Title.
    <span
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) =>
        e.key !== "Escape" && e.key !== "Tab" && e.stopPropagation()
      }
      className="inline-flex"
    >
      <Popover
        trigger={trigger}
        label={`${rest.length} more Versions`}
        position="bottom-end"
        width={280}
      >
        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold text-muted-foreground">
            {rest.length === 1
              ? "1 more Version"
              : `${rest.length} more Versions`}
          </p>
          {rest.map((c) => {
            const row = (
              <>
                <StateDot state={c.state} />
                <span className="truncate text-left">
                  <b className="font-medium">{c.more?.name ?? c.short}</b>{" "}
                  {c.more?.profile && (
                    <span className="text-muted-foreground">
                      {c.more.profile}
                    </span>
                  )}
                </span>
                <span className="tabular-nums">{c.more?.text ?? c.tip}</span>
              </>
            );
            const cls =
              "text-[13px]/4 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2";
            return c.onOpen ? (
              <button
                key={c.key}
                type="button"
                onClick={c.onOpen}
                className={`${cls} -mx-1.5 rounded-sm px-1.5 py-1 hover:bg-foreground/5`}
              >
                {row}
              </button>
            ) : (
              <div key={c.key} className={cls}>
                {row}
              </div>
            );
          })}
        </div>
      </Popover>
    </span>
  );
}

/** The chips, with the ones past `max` folded into "+N" (its tooltip and popover list them). `tabIndex` -1 leaves the buttons to a grid's arrow keys. */
export function SlotPills({
  chips,
  max = 4,
  label,
  align = "end",
  wrap = false,
  tabIndex,
}: {
  chips: ChipData[];
  max?: number;
  label?: string;
  align?: "start" | "end";
  wrap?: boolean;
  tabIndex?: number;
}) {
  const shown = chips.length > max ? chips.slice(0, max) : chips;
  const rest = chips.length > max ? chips.slice(max) : [];
  return (
    <span
      role={label ? "group" : undefined}
      aria-label={label}
      className={`flex ${wrap ? "flex-wrap" : ""} items-center gap-[5px] ${align === "end" ? "justify-end" : ""}`}
    >
      {shown.map((c) => (
        <SlotPill key={c.key} chip={c} tabIndex={tabIndex} />
      ))}
      {rest.length > 0 && <More rest={rest} />}
    </span>
  );
}

/** "Wanted 7 d" and so on: what a state is called in a tooltip. */
export const stateWord: Record<string, string> = {
  filled: "Have",
  wanted: "Wanted",
  downloading: "Downloading",
  unreleased: "Not out yet",
  unmonitored: "Not monitored",
};

/**
 * One Slot's chip outside a list of them (a Grab, a Request, an entry of the Overview): the Slot's short label, `text` after it
 * ("40%"), and a dot in `state`. Its tooltip reads "Standard: Have", or `tip`.
 * A library with one Slot leaves the label out: the dot and `text` say it all.
 */
export function SlotTag({
  slot,
  state,
  text,
  tip,
}: {
  slot: string;
  state: string | null;
  text?: string;
  tip?: string;
}) {
  const dot = dotState(state);
  const names = useSlotNames();
  const name = names.name(slot);
  return (
    <SlotPill
      chip={{
        key: slot,
        short: names.short(slot),
        state: dot,
        text,
        tip:
          tip ??
          `${name}: ${dot ? stateName[dot] : "no Version"}${text ? ` ${text}` : ""}`,
      }}
    />
  );
}
