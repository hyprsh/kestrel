// How far a search pass has got, drawn like a download row: a poster, what is searched now, a Progress bar with the
// count and the time left, and the Releases checked and Grabs so far. Between passes, what waits and how the last one went.
// Activity's Searching stage, the Search job on Health and the "Search all Wanted" Toast all read it.
import { slotNames } from "../library/slots";
import { Link } from "../components/Link";
import { Progress } from "../components/Progress";
import type { SearchStatus } from "../api/search";
import { plural } from "../format";
import { TitlePoster } from "../poster";
import { clockTime, span, until, useNow } from "../time";

type Pass = NonNullable<SearchStatus["pass"]>;
type Last = NonNullable<SearchStatus["last_pass"]>;

/** What a pass is working through: the Wanted Versions first, then the Upgrade searches. */
export function phaseOf(p: Pass) {
  const upgrades = p.done >= p.total && p.upgrades_total > 0;
  return upgrades
    ? {
        name: "Upgrades",
        done: p.upgrades_done,
        total: p.upgrades_total,
        ofLabel: "Upgrades",
      }
    : { name: "Wanted", done: p.done, total: p.total, ofLabel: "Wanted" };
}

/** "Waiting for NZBgeek, 4 s": the indexer a search request is queued on, whose gap since the last one has not run out. Null when none waits. */
export function gapWaitLine(
  indexers: SearchStatus["indexers"],
  now: number,
): string | null {
  const waits = indexers.flatMap((i) =>
    i.waiting_until && Date.parse(i.waiting_until) > now
      ? [{ name: i.name, ms: Date.parse(i.waiting_until) - now }]
      : [],
  );
  const w = waits.sort((a, b) => b.ms - a.ms)[0];
  return w ? `Waiting for ${w.name}, ${span(w.ms)}` : null;
}

/** "418 releases checked · 1 Grab so far". */
export const releasesLine = (releases: number, grabs: number, tail = "") =>
  `${plural(releases, "release")} checked · ${plural(grabs, "Grab")}${tail}`;

/** "about 4 min left" from the rate since the pass began, or null until two items are done. */
function timeLeft(p: Pass, now: number): string | null {
  const phase = phaseOf(p);
  const done = p.done + p.upgrades_done;
  if (done < 2 || phase.total <= phase.done) return null;
  const per = (now - Date.parse(p.started_at)) / done;
  return per > 0
    ? `about ${span(per * (phase.total - phase.done))} left`
    : null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "Breaking Bad · S05E11 · HD · 14 releases so far": what is searched now, or null between Titles. */
export function nowLine(p: Pass): string | null {
  const c = p.current;
  if (!c) return null;
  // An Upgrade search looks for better files of episodes that are not Wanted.
  const episode = phaseOf(p).name === "Upgrades" ? "episode" : "Wanted episode";
  const what = [
    c.season != null &&
      `S${pad(c.season)}${c.episode != null ? `E${pad(c.episode)}` : ""}`,
    c.episodes > 1 && plural(c.episodes, episode),
    c.resolution && slotNames.name(c.resolution),
    `${plural(c.releases, "release")} so far`,
  ].filter((x) => typeof x === "string");
  // A narrow line breaks between the parts, not within one.
  return [c.title, ...what.map((x) => x.replaceAll(" ", "\u00a0"))].join(" · ");
}

/** The words of a running pass, shared by its rows: the phase, the Now line, the count with the time left and the Releases checked. */
export function passLines(p: Pass, now: number) {
  const phase = phaseOf(p);
  const line = nowLine(p);
  return {
    phase,
    name: `Searching ${phase.name}`,
    nowText: line && `Now: ${line}`,
    count: [
      `${phase.done} of ${phase.total} ${phase.ofLabel}`,
      timeLeft(p, now),
    ]
      .filter(Boolean)
      .join(" · "),
    releases: releasesLine(p.releases_seen, p.grabbed, " so far"),
  };
}

/** The running pass as one row: the progress of the Wanted Versions, then of the Upgrade searches. */
function SearchPassRow({
  pass: p,
  indexers,
  onOpenTitle,
}: {
  pass: Pass;
  indexers: SearchStatus["indexers"];
  onOpenTitle?: (id: number) => void;
}) {
  const now = useNow(1_000);
  const { phase, name, nowText, count, releases } = passLines(p, now);
  const waiting = gapWaitLine(indexers, now);
  const c = p.current;
  return (
    <div
      className="flex items-start gap-3 whitespace-normal"
      aria-label="Search pass"
    >
      {c && <TitlePoster id={c.title_id} hasPoster={c.has_poster} size="sm" />}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="font-medium">{name}</span>
        {nowText && (
          <span className="truncate text-muted-foreground">
            {c && onOpenTitle ? (
              <Link as="button" onClick={() => onOpenTitle(c.title_id)}>
                {nowText}
              </Link>
            ) : (
              nowText
            )}
          </span>
        )}
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Progress
            value={phase.done}
            max={Math.max(phase.total, 1)}
            type="success"
            height={6}
            aria-label="Search progress"
            className="min-w-24 flex-1"
          />
          <span className="shrink-0 tabular-nums">{count}</span>
        </span>
        <span className="text-muted-foreground">{releases}</span>
        {waiting && (
          <span className="text-amber-700 dark:text-amber-400">{waiting}</span>
        )}
      </div>
    </div>
  );
}

/** What waits and when the next pass starts: "12 Wanted waiting · next pass in 5 min". */
function waitingLine(s: SearchStatus, now: number): string {
  return [
    s.due.versions > 0 ? `${s.due.versions} Wanted waiting` : "Nothing waiting",
    s.next_pass_at ? `next pass ${until(s.next_pass_at, now)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "12 searched · 418 releases checked · 2 Grabs", the result of a pass without the time. */
export function passResult(l: Last): string {
  return [
    `${l.searched} searched`,
    l.upgrades > 0
      ? plural(l.upgrades, "Upgrade search", "Upgrade searches")
      : null,
    `${plural(l.releases_seen, "release")} checked`,
    plural(l.grabbed, "Grab"),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** "Last pass 11:33 PM: 12 searched · 418 releases checked · 2 Grabs · took 3 min", or null before the first pass. */
function lastPassLine(s: SearchStatus): string | null {
  const l = s.last_pass;
  return l
    ? `Last pass ${clockTime(l.finished_at)}: ${passResult(l)} · took ${span(l.duration_ms)}`
    : null;
}

/** The search pipeline as the Search job shows it: the running row, or between passes the waiting and last-pass lines. */
export function SearchProgress({
  status: s,
  onOpenTitle,
}: {
  status: SearchStatus;
  onOpenTitle?: (id: number) => void;
}) {
  const now = useNow();
  const last = lastPassLine(s);
  return (
    <div className="flex flex-col gap-1 whitespace-normal">
      {s.pass && (
        <SearchPassRow
          pass={s.pass}
          indexers={s.indexers}
          onOpenTitle={onOpenTitle}
        />
      )}
      <div>{waitingLine(s, now)}</div>
      {!s.pass && last && <div>{last}</div>}
    </div>
  );
}
