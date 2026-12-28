// chrome: domain-visual
// A Series' Version cards, above the season table (VersionTable.tsx). A card says the Version with its Profile, one line of state
// ("Downloading S05E09–E10 · 40% · 13 min left", "6 Wanted"), a bar of the Version's episodes with their count,
// and its actions (VersionActions.tsx). An Original Offer is a tag, and so are the Version's open Reports.
import { Pill } from "../components/Pill";
import { Flag, Languages } from "lucide-react";
import { plural } from "../format";
import { usePhone } from "../responsive";
import { span } from "../time";
import { barColor, StateBar } from "./StateBar";
import { codeRuns, expandCodes } from "./cellDetail";
import { episodeCode, seasonName } from "./episodes";
import { OriginalOfferNote } from "./OriginalOfferNote";
import { useTitleOffers } from "../api/offers";
import { useSlotNames } from "./slots";
import type { SlotDownloads } from "./TitleDownloads";
import {
  VersionActions,
  type Version,
  type VersionProps,
} from "./VersionActions";
import { lastSearchText } from "./WantedLine";
import { Popover } from "../components/Popover";

/** A Series Version's episodes in words: what it is downloading, or "6 Wanted". Empty for a Version that has everything. */
function seriesState(
  v: Version,
  dl: SlotDownloads | null,
): { text: string; tone: string } {
  const c = v.coverage;
  if (dl) {
    const eps = dl.items.flatMap((i) => expandCodes(i.episodes));
    const parts = [
      `Downloading${eps.length > 0 ? ` ${codeRuns(eps)}` : ""}`,
      dl.pct !== null ? `${dl.pct}%` : null,
      dl.eta !== null ? `${span(dl.eta * 1000)} left` : null,
    ];
    return {
      text: parts.filter(Boolean).join(" · "),
      tone: "text-blue-700 dark:text-blue-400",
    };
  }
  if (!c)
    return {
      text: v.state === "unmonitored" ? "Not monitored" : "",
      tone: "text-muted-foreground",
    };
  const parts = [
    c.wanted > 0 ? `${c.wanted} Wanted` : null,
    c.long_missing > 0 ? `${c.long_missing} Long Missing` : null,
    c.unmonitored > 0
      ? `${c.unmonitored} ${v.slot === "uhd" ? "not wanted in 4K" : "not monitored"}`
      : null,
  ].filter(Boolean);
  return {
    text: parts.join(" · "),
    tone:
      c.long_missing > 0
        ? "text-destructive"
        : c.wanted > 0
          ? "text-amber-700 dark:text-amber-400"
          : "text-muted-foreground",
  };
}

/** A bar of a Version's episodes: Have gray, downloading blue, Wanted amber, Long Missing red, not monitored light gray; thin when it is complete. */
function CoverageBar({ v }: { v: Version }) {
  const c = v.coverage;
  if (!c) return <span className="flex-1" />;
  // The segments are disjoint: Long Missing counts once, here, not again as Wanted (a Grab in flight makes it downloading).
  const long = Math.max(0, c.long_missing - c.downloading_long_missing);
  const wanted = Math.max(0, c.wanted - c.downloading - long);
  const parts = [
    { key: "filled", n: c.filled, color: barColor.filled },
    { key: "downloading", n: c.downloading, color: barColor.downloading },
    { key: "wanted", n: wanted, color: barColor.wanted },
    { key: "long_missing", n: long, color: barColor.longMissing },
    { key: "unmonitored", n: c.unmonitored, color: barColor.quiet },
  ];
  return (
    <span className="min-w-0 flex-1">
      <StateBar
        parts={parts}
        complete={
          c.filled > 0 &&
          c.wanted === 0 &&
          c.downloading === 0 &&
          c.unmonitored === 0
        }
      />
    </span>
  );
}

/** The count beside a Version's bar, "54/56": the episodes it has of those out. */
function coverageCount(v: Version): string {
  const c = v.coverage;
  const released = c ? c.episodes + c.unmonitored : 0;
  return c && released > 0 ? `${c.filled}/${released}` : "";
}

/** What the card says of its Version in one sentence, for its name and the count's tooltip: "Standard: 54 of 56 episodes · 2 Wanted". */
function said(name: string, v: Version, state: string): string {
  const c = v.coverage;
  const released = c ? c.episodes + c.unmonitored : 0;
  return `${name}: ${c ? `${c.filled} of ${plural(released, "episode")}${state ? ` · ${state}` : ""}` : state}`;
}

/** The tag of an Original Offer on its Version's card: it opens the offer with Accept and Dismiss. */
export function OriginalOfferTag({
  titleId,
  version: v,
}: {
  titleId: number;
  version: Version;
}) {
  const offer = useTitleOffers(titleId).data?.find(
    (o) => o.resolution === v.slot,
  );
  const slots = useSlotNames();
  if (!offer) return null;
  return (
    <Popover
      trigger={
        <Pill
          size="sm"
          icon={<Languages aria-hidden className="size-3" />}
          onClick={() => {}}
          className="shrink-0 whitespace-nowrap"
        >
          Original Offer
        </Pill>
      }
      label={`${slots.name(v.slot)} Original Offer`}
      position="bottom-start"
      width={380}
    >
      <OriginalOfferNote offer={offer} />
    </Popover>
  );
}

type Report = NonNullable<Version["reports"]>[number];

/** What a Report is about, in words: "S02E05", "Season 2", or "" for a Movie. */
function reportScope(r: Report): string {
  if (r.season === null) return "";
  return r.episode !== null
    ? episodeCode({ season: r.season, number: r.episode })
    : seasonName(r.season);
}

/** The tag of a Version's open Reports on its card: it opens what was reported and what Kestrel did about it. */
export function ReportTag({ version: v }: { version: Version }) {
  const slots = useSlotNames();
  const reports = v.reports ?? [];
  if (reports.length === 0) return null;
  return (
    <Popover
      trigger={
        <Pill
          size="sm"
          icon={<Flag aria-hidden className="size-3" />}
          onClick={() => {}}
          className="shrink-0 whitespace-nowrap"
        >
          {reports.length === 1 ? "Reported" : `${reports.length} Reports`}
        </Pill>
      }
      label={`${slots.name(v.slot)} Reports`}
      position="bottom-start"
      width={380}
    >
      <ul className="flex flex-col gap-3">
        {reports.map((r) => {
          const scope = reportScope(r);
          return (
            <li
              key={r.id}
              className="flex flex-col gap-1"
              title={r.message || undefined}
            >
              <span className="text-[13px]/4">{`${r.category.charAt(0).toUpperCase()}${r.category.slice(1)} problem${scope ? ` with ${scope}` : ""}, reported by ${r.reporter}`}</span>
              {r.note && (
                <span className="text-xs text-muted-foreground">{r.note}</span>
              )}
            </li>
          );
        })}
      </ul>
    </Popover>
  );
}

/**
 * A Version's card, in a grid of two per row on a wide screen and one per row on a phone (the Movie page's layout): its Slot (with the
 * short label its column carries in the table below, on a phone only) and Profile, its state line, the reason for the last search, the bar
 * with the count and the actions.
 */
export function VersionCard({
  version: v,
  downloads,
  now,
  marked,
  ...rest
}: VersionProps & {
  version: Version;
  downloads: SlotDownloads | null;
  now: number;
  marked: boolean;
}) {
  const slots = useSlotNames();
  const phone = usePhone();
  const name = slots.name(v.slot);
  const line = seriesState(v, downloads);
  const count = coverageCount(v);
  const why = downloads ? null : lastSearchText(v, now);
  return (
    <article
      role="listitem"
      aria-label={name}
      id={`version-${v.slot}`}
      data-current={marked ? "" : undefined}
      className={`flex min-w-0 flex-col gap-2.5 rounded-lg p-3.5 ring-1 ring-foreground/10 ${marked ? "ring-2 ring-blue-600" : ""}`}
    >
      <span className="flex min-w-0 items-baseline gap-1.5">
        {phone && (
          <span className="font-mono text-xs w-9 shrink-0 text-muted-foreground">
            {slots.short(v.slot)}
          </span>
        )}
        <span className="text-sm font-semibold truncate">{name}</span>
        <span className="text-xs min-w-0 flex-1 truncate text-muted-foreground">
          {rest.profileName(v.profile_key)}
        </span>
        <OriginalOfferTag titleId={rest.title.id} version={v} />
        <ReportTag version={v} />
      </span>
      {(line.text || why) && (
        <span className="flex flex-col gap-0.5">
          {line.text && (
            <span className={`text-[13px]/4 ${line.tone}`}>{line.text}</span>
          )}
          {why && (
            <span title={why} className="text-xs text-muted-foreground">
              {why}
            </span>
          )}
        </span>
      )}
      <span className="flex items-center gap-2">
        <CoverageBar v={v} />
        {count && (
          <span
            role="img"
            aria-label={said(name, v, line.text)}
            title={said(name, v, line.text)}
            className="text-xs text-muted-foreground tabular-nums"
          >
            {count}
          </span>
        )}
      </span>
      <VersionActions
        {...rest}
        version={v}
        downloads={downloads}
        phone={phone}
      />
    </article>
  );
}
