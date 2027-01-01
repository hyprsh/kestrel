// Happening now: the Needs attention card when anything does (the rows the server raised, with the actions it built, then
// the groups: an Adoption plan, Originals available, one slim line each), above the Downloading card and the card the
// Overview puts beside it. Nothing here knows a kind of row; it draws message, severity and buttons.
import { Note } from "../components/Note";
import {
  ClipboardList,
  Languages,
  OctagonAlert,
  TriangleAlert,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  useAttention,
  type ActionResult,
  type AttentionRow,
} from "../api/attention";
import type { OriginalsAvailable } from "../api/offers";
import { useQueue } from "../api/queue";
import { useDownloads } from "../api/youtube";
import { useOpenGrab } from "../activity/GrabSubject";
import { useOpenDownload } from "../activity/YouTubeRows";
import { isActive } from "../youtube/downloads";
import { useCancel } from "../grabs/useCancel";
import { planWaiting, useAdoption, type Adoption } from "../api/adoption";
import { NowCard, NowList, NowRow } from "../layout/NowCard";
import { useAttentionAction } from "./useAttentionAction";
import { Offers } from "./OriginalsRow";
import { DownloadingCard, type Downloading } from "./Downloads";
import type { OverviewNav } from "./nav";
import { firstFive, ViewAllHere } from "./Section";
import { Button } from "../components/Button";
import { DotsMenu, MenuItem } from "../components/Menu";

/**
 * The rows on show: five, or all of them once expanded. Blocking rows always show, so a
 * Blocking row past the fifth is never hidden behind "View all".
 */
const shownRows = (rows: AttentionRow[], all: boolean) =>
  all ? rows : firstFive(rows, (r) => r.severity === "blocking");

type Group = "adoption" | "originals";

/**
 * What the section shows and the Overview's j/k list needs to know: the Overview calls this and hands the result
 * to `HappeningNow`, so the selection runs through exactly the rows on screen (attention rows, groups, downloads).
 */
export function useHappeningNow(
  onOpen: (path: string) => void,
  onOpenTitle: (id: number) => void,
  onOpenAdoption: () => void,
) {
  const openGrab = useOpenGrab(onOpenTitle);
  const openDownload = useOpenDownload();
  const attention = useAttention();
  const queue = useQueue();
  const youtube = useDownloads();
  const adoption = useAdoption().data;
  const [all, setAll] = useState(false);
  const [originalsOpen, setOriginalsOpen] = useState(false);
  const rows = attention.data?.rows ?? [];
  const shown = shownRows(rows, all);
  const downloads: Downloading[] = [
    ...(queue.data ?? []).map((grab) => ({ grab })),
    // The list is newest first; what was asked for first runs first.
    ...(youtube.data ?? [])
      .filter(isActive)
      .reverse()
      .map((d) => ({ youtube: d })),
  ];
  const items = firstFive(downloads);
  const groups: Group[] = [];
  if (adoption && planWaiting(adoption.state)) groups.push("adoption");
  if (attention.data?.originals && attention.data.originals.count > 0)
    groups.push("originals");
  const toggleOriginals = () => setOriginalsOpen((o) => !o);
  const enter: (() => void)[] = [
    ...shown.map((r) => () => {
      const open = r.actions.find((a) => a.method === "GET");
      if (open) onOpen(open.path);
    }),
    ...groups.map(
      (g) => () => (g === "adoption" ? onOpenAdoption() : toggleOriginals()),
    ),
    ...items.map(
      (i) => () =>
        "grab" in i ? openGrab(i.grab)?.() : openDownload(i.youtube),
    ),
  ];
  return {
    attention,
    queue,
    adoption,
    all,
    setAll,
    originalsOpen,
    toggleOriginals,
    rows,
    shown,
    downloads,
    items,
    groups,
    enter,
    loaded: !attention.isPending && !queue.isPending && !youtube.isPending,
  };
}

export type HappeningNowModel = ReturnType<typeof useHappeningNow>;

export function HappeningNow({
  model,
  onOpen,
  onOpenTitle,
  onOpenAdoption,
  nav,
  beside,
}: {
  model: HappeningNowModel;
  onOpen: (path: string) => void;
  onOpenTitle: (id: number) => void;
  onOpenAdoption: () => void;
  nav: OverviewNav;
  /** The card beside Downloading; below it where the column is narrow. */
  beside: ReactNode;
}) {
  const cancel = useCancel();
  const {
    attention,
    adoption,
    all,
    setAll,
    originalsOpen,
    toggleOriginals,
    rows,
    shown,
    downloads,
    items,
    groups,
    loaded,
  } = model;
  const groupBase = nav.base + shown.length;
  const downloadBase = groupBase + groups.length;
  return (
    <div className="flex flex-col gap-4">
      {loaded && (shown.length > 0 || groups.length > 0) && (
        <NowCard
          title="Needs attention"
          label={
            rows.length ? `Needs attention · ${rows.length}` : "Needs attention"
          }
          meta={rows.length || undefined}
        >
          <NowList>
            {shown.map((r, i) => (
              <Row
                key={r.id}
                row={r}
                onOpen={onOpen}
                nav={nav}
                index={nav.base + i}
              />
            ))}
            {groups.map((g, i) => {
              const index = groupBase + i;
              if (g === "adoption" && adoption)
                return (
                  <AdoptionPlanRow
                    key={g}
                    adoption={adoption}
                    onOpen={onOpenAdoption}
                    nav={nav}
                    index={index}
                  />
                );
              if (g === "originals" && attention.data?.originals)
                return (
                  <OriginalsGroupRow
                    key={g}
                    group={attention.data.originals}
                    open={originalsOpen}
                    onToggle={toggleOriginals}
                    onOpenTitle={onOpenTitle}
                    nav={nav}
                    index={index}
                  />
                );
              return null;
            })}
          </NowList>
          {(all || shown.length < rows.length) && (
            <div className="px-4 pb-2">
              <ViewAllHere
                count={rows.length}
                open={all}
                onToggle={() => setAll(!all)}
              />
            </div>
          )}
        </NowCard>
      )}
      {/* Two equal cards side by side; below 720px of width they stack. */}
      <div className="grid grid-cols-1 items-stretch gap-4 @[720px]:grid-cols-2">
        <DownloadingCard
          items={items}
          all={downloads}
          firstIndex={downloadBase}
          nav={nav}
          loaded={loaded}
          busy={cancel.pending}
          onCancel={(id, blocklist) => void cancel.run(id, blocklist)}
          onOpenTitle={onOpenTitle}
        />
        {beside}
      </div>
    </div>
  );
}

/** One slim line of the card: an icon, the message (and what an action said) and the line's action at the far end. */
function Line({
  index,
  nav,
  icon,
  children,
  actions,
  ...data
}: {
  index: number;
  nav: OverviewNav;
  icon: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  [k: `data-${string}`]: boolean;
}) {
  return (
    <NowRow
      navIndex={index}
      current={index === nav.sel}
      onSelect={() => nav.select(index)}
      lead={icon}
      right={
        actions && (
          <span className="flex shrink-0 items-center gap-1">{actions}</span>
        )
      }
      {...data}
    >
      {children}
    </NowRow>
  );
}

const message = (text: string) => (
  <span className="text-sm min-w-0 whitespace-normal">{text}</span>
);

const adoptionMessage = (a: Adoption) =>
  a.state === "scanning"
    ? "An Adoption scan is running"
    : a.state === "committing"
      ? "An Adoption plan is being committed"
      : `An Adoption plan is waiting for review${a.summary.needs_choice > 0 ? ` (${a.summary.needs_choice} need a choice)` : ""}`;

/** A stored Adoption plan, as one line outside the Home badge: a new scan replaces it, so this points back to it. */
function AdoptionPlanRow({
  adoption,
  onOpen,
  nav,
  index,
}: {
  adoption: Adoption;
  onOpen: () => void;
  nav: OverviewNav;
  index: number;
}) {
  return (
    <Line
      data-adoption-plan
      index={index}
      nav={nav}
      icon={
        <ClipboardList
          aria-hidden
          className="size-4 text-amber-600 dark:text-amber-400"
        />
      }
      actions={
        <Button variant="tertiary" size="small" onClick={onOpen}>
          Review the Adoption Plan
        </Button>
      }
    >
      {message(adoptionMessage(adoption))}
    </Line>
  );
}

/** One line outside the Home badge; it expands to one row per Version, best Release first. */
function OriginalsGroupRow({
  group,
  open,
  onToggle,
  onOpenTitle,
  nav,
  index,
}: {
  group: OriginalsAvailable;
  open: boolean;
  onToggle: () => void;
  onOpenTitle: (id: number) => void;
  nav: OverviewNav;
  index: number;
}) {
  const title = `Originals available · ${group.count}`;
  return (
    <>
      <Line
        data-originals
        index={index}
        nav={nav}
        icon={
          <Languages aria-hidden className="size-4 text-muted-foreground" />
        }
        actions={
          <Button
            variant="tertiary"
            size="small"
            aria-label={title}
            aria-expanded={open}
            onClick={onToggle}
          >
            {open ? "Hide" : "Show"}
          </Button>
        }
      >
        {message(title)}
      </Line>
      {open && <Offers group={group} onOpenTitle={onOpenTitle} />}
    </>
  );
}

function Row({
  row,
  onOpen,
  nav,
  index,
}: {
  row: AttentionRow;
  onOpen: (path: string) => void;
  nav: OverviewNav;
  index: number;
}) {
  const { act, pending, error, result, dialog } = useAttentionAction(onOpen);
  const blocking = row.severity === "blocking";
  const [first, ...rest] = row.actions;
  const actions = first && (
    <>
      <Button
        variant="tertiary"
        size="small"
        disabled={pending}
        onClick={() => act(first)}
      >
        {first.label}
      </Button>
      {rest.length > 0 && (
        <DotsMenu aria-label="More Actions" disabled={pending}>
          {rest.map((a) => (
            <MenuItem key={a.key} onClick={() => act(a)}>
              {a.label}
            </MenuItem>
          ))}
        </DotsMenu>
      )}
    </>
  );

  return (
    <>
      <Line
        index={index}
        nav={nav}
        icon={
          blocking ? (
            <OctagonAlert
              role="img"
              aria-label="Blocking"
              className="size-4 text-destructive"
            />
          ) : (
            <TriangleAlert
              role="img"
              aria-label="Warning"
              className="size-4 text-amber-600 dark:text-amber-400"
            />
          )
        }
        actions={actions}
      >
        {message(row.message)}
        {error && <Note variant="error">{error.message}</Note>}
        {result && <Result {...result} />}
      </Line>
      {dialog}
    </>
  );
}

/** A failure is an error Note; an answer without a verdict (`ok` null) is just its message. A pass is a toast, so it never gets here. */
function Result({ label, ok, message }: ActionResult & { label: string }) {
  if (ok === null)
    return message ? (
      <p className="text-xs m-0 text-muted-foreground">{message}</p>
    ) : null;
  return (
    <Note variant="error" size="small">
      {label} failed{message ? `: ${message}` : ""}
    </Note>
  );
}
