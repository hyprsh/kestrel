// The Downloading card on the Overview: one row per live Grab, with its poster, the Title (and episode or Slot), a slim
// Progress bar and "12% · 22 min", then one per YouTube download that waits or runs, with what Activity says of it. The
// release name and byte counts are on Activity; Cancel or Stop is in the row's menu.
// Its rows are part of the Overview's one j/k selection.
import { Progress } from "../components/Progress";
import type { QueueItem } from "../api/queue";
import type { Download } from "../api/youtube";
import { percent } from "../format";
import { phases } from "../grabs/phase";
import {
  NowCard,
  NowEmpty,
  NowList,
  NowRow,
  NowSkeletonRows,
  NowTitle,
} from "../layout/NowCard";
import { SlotTag } from "../library/SlotPills";
import { GrabPoster, useOpenGrab } from "../activity/GrabSubject";
import { DownloadPoster, useOpenDownload } from "../activity/YouTubeRows";
import { cx } from "../ui";
import { useOpenPlace } from "../place";
import { usePhone } from "../responsive";
import { span } from "../time";
import type { OverviewNav } from "./nav";
import { speedText } from "../stats/statsText";
import { DotsMenu, MenuItem } from "../components/Menu";
import {
  downloadName,
  downloadPercent,
  downloadState,
  useStopDownload,
} from "../youtube/downloads";

/** A row of the card: a live Grab, or a YouTube download that waits or runs. */
export type Downloading = { grab: QueueItem } | { youtube: Download };

/** "12% · 22 min" while downloading; the state otherwise ("Queued", "Importing"). An importing Grab is full and warns. */
function progressLine(i: QueueItem): {
  pct: number | null;
  text: string;
  importing: boolean;
} {
  const importing = i.phase === "importing";
  const pct = importing ? 100 : percent(i.bytes_total, i.bytes_left);
  if (i.phase !== "downloading")
    return { pct, text: phases[i.phase].label, importing };
  return {
    pct,
    importing,
    text:
      [pct !== null && `${pct}%`, i.eta != null && span(i.eta * 1000)]
        .filter(Boolean)
        .join(" · ") || phases.downloading.label,
  };
}

/** The client's total speed now: what the live Grabs add up to, null when no Grab reports one. */
function totalSpeed(items: Downloading[]): number | null {
  const speeds = items.flatMap((i) =>
    "grab" in i && i.grab.bytes_per_second ? [i.grab.bytes_per_second] : [],
  );
  return speeds.length > 0 ? speeds.reduce((a, b) => a + b, 0) : null;
}

export function DownloadingCard({
  items,
  all,
  firstIndex,
  nav,
  loaded,
  busy,
  onCancel,
  onOpenTitle,
}: {
  /** The rows shown, and `all` every one for the count and the speed. */
  items: Downloading[];
  all: Downloading[];
  /** The first row's place in the j/k list. */
  firstIndex: number;
  nav: OverviewNav;
  loaded: boolean;
  busy: boolean;
  onCancel: (grabId: number, blocklist: boolean) => void;
  onOpenTitle: (id: number) => void;
}) {
  const openPlace = useOpenPlace();
  const openGrab = useOpenGrab(onOpenTitle);
  const phone = usePhone();
  const speed = totalSpeed(all);
  return (
    <NowCard
      title="Downloading"
      meta={[all.length > 0 && all.length, speed !== null && speedText(speed)]
        .filter(Boolean)
        .join(" · ")}
      link={{ label: "Activity", onOpen: () => openPlace("/activity") }}
    >
      {!loaded ? (
        <NowSkeletonRows />
      ) : items.length === 0 ? (
        <NowEmpty>Nothing downloading</NowEmpty>
      ) : (
        <NowList>
          {items.map((item, n) => {
            const index = firstIndex + n;
            if ("youtube" in item)
              return (
                <YouTubeRow
                  key={`y${item.youtube.id}`}
                  download={item.youtube}
                  index={index}
                  nav={nav}
                />
              );
            const g = item.grab;
            const { pct, text, importing } = progressLine(g);
            const name = g.title || "Deleted Title";
            return (
              <NowRow
                key={g.grab_id}
                navIndex={index}
                current={index === nav.sel}
                onSelect={() => nav.select(index)}
                onOpen={openGrab(g)}
                lead={<GrabPoster grab={g} />}
                right={
                  <span className="flex items-center gap-2">
                    {g.slot && (
                      <SlotTag
                        slot={g.slot}
                        state={g.is_upgrade ? "filled" : "downloading"}
                        // A phone's line says the percent already, and the Title needs the room.
                        text={!phone && pct !== null ? `${pct}%` : undefined}
                      />
                    )}
                    <DotsMenu
                      aria-label={`Actions for ${name}`}
                      disabled={busy}
                    >
                      <MenuItem onClick={() => onCancel(g.grab_id, false)}>
                        Cancel
                      </MenuItem>
                      {!g.from_youtube && (
                        <MenuItem onClick={() => onCancel(g.grab_id, true)}>
                          Cancel and Blocklist
                        </MenuItem>
                      )}
                    </DotsMenu>
                  </span>
                }
              >
                <NowTitle name={name} what={g.episodes.join(", ")} />
                <span className="flex items-center gap-2.5">
                  {pct !== null && (
                    <Progress
                      value={pct}
                      type={importing ? "warning" : "success"}
                      height={4}
                      aria-label={`${name} progress`}
                      className="min-w-0 flex-1"
                    />
                  )}
                  <span
                    className={cx(
                      "text-xs shrink-0 text-right tabular-nums",
                      importing
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-muted-foreground",
                    )}
                  >
                    {text}
                  </span>
                </span>
              </NowRow>
            );
          })}
        </NowList>
      )}
    </NowCard>
  );
}

function YouTubeRow({
  download: d,
  index,
  nav,
}: {
  download: Download;
  index: number;
  nav: OverviewNav;
}) {
  const open = useOpenDownload();
  const stop = useStopDownload();
  const name = downloadName(d);
  const pct = downloadPercent(d);
  return (
    <NowRow
      navIndex={index}
      current={index === nav.sel}
      onSelect={() => nav.select(index)}
      onOpen={d.channel_id === null ? undefined : () => open(d)}
      lead={<DownloadPoster download={d} />}
      right={
        <DotsMenu aria-label={`Actions for ${name}`} disabled={stop.pending}>
          <MenuItem onClick={() => void stop.run(d)}>Stop</MenuItem>
        </DotsMenu>
      }
    >
      <NowTitle name={name} />
      {pct !== null && (
        <Progress
          value={pct}
          type={d.next_try_at ? "warning" : "success"}
          height={4}
          aria-label={`${name} progress`}
        />
      )}
      <span
        className={cx(
          "text-xs tabular-nums",
          d.next_try_at
            ? "text-amber-700 dark:text-amber-400"
            : "text-muted-foreground",
        )}
      >
        {downloadState(d)}
      </span>
    </NowRow>
  );
}
