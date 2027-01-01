// Activity's History section: Imported and Failed Grabs and YouTube downloads newest first, a card of Entity rows under each day header.
// A row is the Entity's disclosure row: it opens in place (click or ↵) onto its steps, files and next actions, one at a time.
// On a phone a row is two lines.
// chrome: domain-visual
import { Entity, EntityContent } from "../components/Entity";
import { StatusDot } from "../components/StatusDot";
import type { GrabEntry } from "../api/activity";
import { useMusicOn } from "../api/music";
import type { TitleRow } from "../api/queries";
import { albumName } from "../api/queue";
import { plural } from "../format";
import { size } from "../library/bits";
import type { RowNav } from "../keys";
import { reasonWords } from "../rejection";
import { usePhone } from "../responsive";
import { cx } from "../ui";
import { downloadLink, downloadName } from "../youtube/downloads";
import { GrabDetail } from "./GrabDetail";
import { GrabPoster } from "./GrabSubject";
import { DownloadPoster, YouTubeDetail } from "./YouTubeRows";
import { downloadEnd, type Entry } from "./stages";
import { SlotTag } from "../library/SlotPills";
import { dayName, hhmm, shortWhy, whatOf, whyFailed } from "./words";
import type { BlocklistEntry } from "./stages";

export type Ended = Extract<Entry, { type: "grab" | "blocked" | "youtube" }>;

/** When the row ended: an imported or failed Grab, a YouTube download, or the Release blocklisted without a Grab. */
export const endedAt = (e: Ended): string =>
  e.type === "grab"
    ? e.grab.updated_at
    : e.type === "youtube"
      ? downloadEnd(e.download)
      : e.entry.created_at;

/** Day by day, newest first: the rows of each day under its name. */
export function byDay<T extends Ended>(
  rows: readonly T[],
  now: number,
): { day: string; rows: T[] }[] {
  const days: { day: string; rows: T[] }[] = [];
  for (const r of rows) {
    const day = dayName(Date.parse(endedAt(r)), now);
    const last = days.at(-1);
    if (last?.day === day) last.rows.push(r);
    else days.push({ day, rows: [r] });
  }
  return days;
}

/** The columns of a History row after its time and poster, and of the head: the Entity's own gap is 12px, and a trailing 20px holds its chevron. */
const columns =
  "grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_190px_64px_56px] items-center gap-x-3";
const headColumns =
  "grid grid-cols-[52px_28px_minmax(0,1fr)_minmax(0,1.6fr)_190px_64px_56px_20px] items-center gap-x-3";

/** The Result cell and its tooltip: a green dot and "Imported", or a red one and "Failed · why". */
function result(e: Ended): { failed: boolean; text: string; why: string } {
  if (e.type === "blocked")
    return {
      failed: true,
      text: `Failed · ${reasonWords(e.entry.reason)}`,
      why: `Blocklisted: ${reasonWords(e.entry.reason)}`,
    };
  if (e.type === "youtube") {
    const failed = e.download.status === "failed";
    return {
      failed,
      text: failed ? `Failed · ${e.download.error}` : "Imported",
      why: failed ? e.download.error : "Imported",
    };
  }
  const g = e.grab;
  if (g.state === "imported")
    return {
      failed: false,
      text: "Imported",
      why: g.blocklist_reason
        ? `Imported; since blocklisted: ${reasonWords(g.blocklist_reason)}`
        : "Imported",
    };
  return { failed: true, text: `Failed · ${shortWhy(g)}`, why: whyFailed(g) };
}

function subjectOf(e: Ended, titles: readonly TitleRow[], music: boolean) {
  if (e.type === "grab") {
    const g = e.grab;
    return {
      title: g.title || (g.kind === "music" ? g.release_name : "Deleted Title"),
      what: whatOf(g),
      slot: g.slot,
      release: g.release_name,
      size: size(g.size),
      score: g.kind === "music" ? null : g.score,
    };
  }
  if (e.type === "youtube") {
    const d = e.download;
    return {
      title: downloadName(d),
      what: d.total > 0 ? plural(d.total, "video") : "",
      slot: null as string | null,
      release: downloadLink(d),
      size: "",
      score: null,
    };
  }
  const b: BlocklistEntry = e.entry;
  const t = titles.find((x) => x.id === b.title_id);
  return {
    title: b.album
      ? albumName(b.album) // With Music on, what is gone may have been an Album.
      : t?.title || (music ? b.release_name : "Deleted Title"),
    what: "",
    slot: null as string | null,
    release: b.release_name,
    size: size(b.size),
    score: null,
  };
}

export function HistoryRow({
  entry: e,
  titles,
  nav,
  open,
  onToggle,
  onOpenTitle,
  onManualSearch,
}: {
  entry: Ended;
  titles: readonly TitleRow[];
  nav: RowNav;
  open: boolean;
  onToggle: () => void;
  onOpenTitle: (id: number) => void;
  onManualSearch: (g: GrabEntry) => void;
}) {
  const phone = usePhone();
  const s = subjectOf(e, titles, useMusicOn());
  const r = result(e);
  const time = hhmm(endedAt(e));
  const dot = (
    <StatusDot
      state={r.failed ? "error" : "success"}
      label={false}
      aria-hidden
      className="shrink-0"
    />
  );
  const poster =
    e.type === "youtube" ? (
      <DownloadPoster download={e.download} />
    ) : e.type === "grab" ? (
      <GrabPoster grab={e.grab} />
    ) : (
      <GrabPoster
        grab={{
          title_id: e.entry.title_id,
          album: e.entry.album,
          has_poster:
            titles.find((t) => t.id === e.entry.title_id)?.has_poster ?? false,
        }}
      />
    );
  const slot = s.slot && (
    <>
      {" "}
      <SlotTag slot={s.slot} state={r.failed ? "wanted" : "filled"} />
    </>
  );
  const what = (
    <>
      <b>{s.title}</b>{" "}
      <span className="font-normal text-muted-foreground">{s.what}</span>
      {slot}
    </>
  );
  // The row is the disclosure button of a Grab or a YouTube download; a blocklisted Release has nothing to open, so it is a plain row.
  // Its right side holds the chevron's width, so the columns line up under the head.
  const shared = {
    "data-nav": `${nav.scope}-${nav.index}`,
    current: nav.index === nav.sel,
  };
  const row = phone ? (
    <EntityContent
      fill
      title={what}
      description={
        <span
          className={cx(
            "text-xs inline-flex max-w-full items-center gap-1.5",
            r.failed && "text-destructive",
          )}
          title={r.why}
        >
          {dot}
          <span className="truncate">
            {e.type === "grab" && !r.failed ? `Imported · ${s.size}` : r.text}
          </span>
        </span>
      }
    />
  ) : (
    <EntityContent fill>
      <span className={cx(columns, "text-[13px]")}>
        <span className="truncate">{what}</span>
        <span
          className="font-mono text-xs truncate text-muted-foreground"
          title={s.release}
        >
          {s.release}
        </span>
        <span
          className={cx(
            "flex min-w-0 items-center gap-1.5",
            r.failed && "text-destructive",
          )}
          title={r.why}
        >
          {dot}
          <span className="truncate">{r.text}</span>
        </span>
        <span className="text-right tabular-nums">{s.size}</span>
        <span className="text-right tabular-nums text-muted-foreground">
          {s.score === null ? "" : s.score.toLocaleString()}
        </span>
      </span>
    </EntityContent>
  );
  const left = phone ? (
    poster
  ) : (
    <>
      <span className="font-mono text-xs w-[52px] text-muted-foreground">
        {time}
      </span>
      {poster}
    </>
  );
  const right = phone ? (
    <span className="font-mono text-xs text-muted-foreground">{time}</span>
  ) : undefined;
  if (e.type === "blocked") {
    return (
      <Entity
        {...shared}
        left={left}
        right={right ?? <span aria-hidden className="w-4" />}
        onClickCapture={nav.onSelect}
      >
        {row}
      </Entity>
    );
  }
  return (
    <Entity
      {...shared}
      left={left}
      right={right}
      expanded={open}
      onExpandedChange={onToggle}
      onClick={nav.onSelect}
      detail={
        !open ? (
          ""
        ) : e.type === "youtube" ? (
          <YouTubeDetail download={e.download} />
        ) : (
          <GrabDetail
            grab={e.grab}
            onOpenTitle={onOpenTitle}
            onManualSearch={onManualSearch}
          />
        )
      }
    >
      {row}
    </Entity>
  );
}

/** The table header row, wide screens only. */
export function HistoryHead() {
  return (
    <div
      aria-hidden
      className={cx(
        headColumns,
        "text-xs px-4 text-muted-foreground max-sm:hidden",
      )}
    >
      <span>Time</span>
      <span />
      <span>Title</span>
      <span>Release</span>
      <span>Result</span>
      <span className="text-right">Size</span>
      <span className="text-right">Score</span>
      <span />
    </div>
  );
}

export function DayHeader({ day }: { day: string }) {
  return (
    <h3 className="text-xs m-0 px-4 font-semibold text-muted-foreground">
      {day}
    </h3>
  );
}
