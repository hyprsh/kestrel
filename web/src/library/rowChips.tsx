// The Version chips of a Library row: one per Version, HD first, each with the dot of its state
// and its label ("HD", "4K 40%"); a Series' chip counts its episodes ("HD 56/62": have of aired). When no
// Title in the Library has more than one Version the chips drop the label and say the state alone ("Have", "40%"). Each chip
// is the button of a popover that says what the Version holds (see RowSlotPopover).
import type { TitleRow } from "../api/queries";
import type { QueueItem } from "../api/queue";
import { percent, plural } from "../format";
import { span } from "../time";
import { dotState, stateName } from "../ui/slotState";
import type { ChipData } from "./SlotPills";
import { RowSlotPopover, type RowSlotInfo } from "./RowSlotPopover";
import { shownSlots } from "./rowState";
import { slotNames } from "./slots";
import { nextSearchText } from "./WantedLine";

type Entry = ReturnType<typeof shownSlots>[number];

/** Whether a chip's HD says nothing: no Title has a 4K Version. */
export const singleSlot = (rows: readonly Pick<TitleRow, "versions">[]) =>
  rows.every((r) => !r.versions.uhd);

/** Whether a Version shown as Not monitored is also not out yet, which its tooltip adds as a second fact. */
const notOut = (r: TitleRow, v: Entry) =>
  v.state === "unmonitored" && r.versions[v.slot]?.state === "unreleased";

/** "12 days", "5 h": how long a Version has been Wanted. */
const wantedFor = (since: string, now: number) => {
  const hours = Math.max(0, Math.floor((now - Date.parse(since)) / 3_600_000));
  return hours < 24 ? `${hours} h` : plural(Math.floor(hours / 24), "day");
};

/** What a Slot's popover says: the state in a line and the quiet lines beneath (the release, the episodes); a Movie's file the popover loads itself. */
function slotInfo(
  v: Entry,
  grab: QueueItem | undefined,
  profileName: string,
  now: number,
): RowSlotInfo {
  const state = dotState(v.state, v.long_missing, v.cutoff);
  const pct =
    state === "downloading" && grab
      ? percent(grab.bytes_total, grab.bytes_left)
      : null;
  const lines: string[] = [];
  let text = state ? stateName[state] : "No Version";
  if (state === "downloading") {
    text = `${pct !== null ? `Downloading ${pct}%` : "Downloading"}${grab?.eta ? ` · ${span(grab.eta * 1000)} left` : ""}`;
    if (grab?.release_name) lines.push(grab.release_name);
  } else if (state === "wanted" || state === "long_missing") {
    text = `${state === "long_missing" ? "Long Missing" : "Wanted"}${v.wanted_since ? ` ${wantedFor(v.wanted_since, now)}` : ""}${v.next_search_at ? ` · ${nextSearchText(v.next_search_at, now)}` : ""}`;
  }
  if (v.episodes_aired != null && v.episodes_have != null) {
    lines.push(
      `${v.episodes_have} of ${plural(v.episodes_aired, "aired episode")}`,
    );
  }
  const label = slotNames.name(v.slot);
  return {
    heading: profileName === label ? label : `${label} · ${profileName}`,
    state,
    text,
    lines,
  };
}

export function rowChips(
  r: TitleRow,
  grabs: readonly QueueItem[],
  opts: {
    single?: boolean;
    profileName?: (key: string) => string;
    now?: number;
    onOpen?: (slot: string) => void;
  } = {},
): ChipData[] {
  const now = opts.now ?? Date.now();
  return shownSlots(r, grabs).map((v) => {
    const state = dotState(v.state, v.long_missing, v.cutoff);
    const label = slotNames.name(v.slot);
    const own = grabs.filter((g) => g.slot === v.slot);
    const grab = own.find((g) => !g.is_upgrade) ?? own[0];
    const info = slotInfo(
      v,
      grab,
      opts.profileName?.(v.profile_key) ?? v.profile_key,
      now,
    );
    const pct =
      v.state === "downloading" && grab
        ? percent(grab.bytes_total, grab.bytes_left)
        : null;
    const counted =
      v.episodes_aired != null &&
      v.episodes_have != null &&
      v.episodes_aired > 0
        ? `${v.episodes_have}/${v.episodes_aired}`
        : null;
    const word =
      state === "downloading"
        ? pct !== null
          ? `${stateName.downloading} ${pct}%`
          : stateName.downloading
        : state
          ? stateName[state]
          : "No Version";
    const detail = counted
      ? `${word} · ${v.episodes_have} of ${v.episodes_aired} aired episodes`
      : word;
    const progress = pct !== null ? `${pct}%` : null;
    const text = opts.single
      ? (counted ??
        progress ??
        (state === "downloading" ? stateName.downloading : word))
      : (counted ?? progress ?? undefined);
    const chip: ChipData = {
      key: v.slot,
      short: opts.single ? "" : slotNames.short(v.slot),
      state,
      text,
      tip: `${label}: ${detail}${notOut(r, v) ? " · not out yet" : ""}`,
      more: {
        name: label,
        profile: opts.profileName?.(v.profile_key),
        text: counted ?? progress ?? word,
      },
      onOpen: opts.onOpen ? () => opts.onOpen!(v.slot) : undefined,
    };
    return opts.onOpen
      ? {
          ...chip,
          wrap: (trigger) => (
            <RowSlotPopover
              info={info}
              trigger={trigger}
              onOpen={() => opts.onOpen!(v.slot)}
              file={
                r.kind === "movie" && v.state === "filled"
                  ? { titleId: r.id, versionId: v.id }
                  : undefined
              }
            />
          ),
        }
      : chip;
  });
}
