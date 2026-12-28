// The parts of Manual search that show one Release: the Best fit card, a row's opened detail, what a grab turns a row into
// (a download, or a failure), and the confirm for a grab that overrides a rejection or replaces files.
import { Entity } from "../components/Entity";
import { Link } from "../components/Link";
import { Progress } from "../components/Progress";
import { CircleX, Download, TriangleAlert } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { useGrabStatus, type Release } from "../api/grabs";
import { useQueue } from "../api/queue";
import { percent } from "../format";
import { span } from "../time";
import { size } from "./bits";
import { audioFormat, qualityName } from "./media";
import { ReleaseFacts, type Facts, type Row } from "./ReleaseFacts";
import {
  ageLong,
  coverLines,
  coverRange,
  deltaText,
  fillsReplaces,
  fitsProfile,
  grabState,
  heldScores,
  rejectionAdvice,
  rejectionBlocked,
  score,
  signed,
  sizeLine,
  whyLine,
} from "./releaseView";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Skeleton } from "../components/Skeleton";
import {
  Modal,
  ModalAction,
  ModalActions,
  ModalBody,
  ModalHeader,
  ModalSubtitle,
  ModalTitle,
} from "../components/Modal";

/** What became of a Release grabbed in this search. */
export type GrabEntry =
  | { status: "pending" }
  | { status: "sent"; grabId: number; fills: string[] }
  | { status: "failed"; message: string };

/** The actions a Release's parts offer; the search screen owns what they do. */
export type ReleaseActions = {
  /** Grab the Release; the screen asks first when it overrides a rejection or replaces files. */
  grab: (x: Release) => void;
  blocklist: (x: Release) => void;
  copyLink: (x: Release) => void;
  openActivity: (grabId: number) => void;
  /** A grab that was sent has since failed in the download client. */
  failed: (x: Release, message: string) => void;
  /** The next best Release that fits and has not been tried, with its Score. */
  nextBest: Release | undefined;
};

const tint = {
  sent: {
    background: "color-mix(in oklch, var(--color-blue-500) 10%, transparent)",
  },
  failed: {
    background: "color-mix(in oklch, var(--destructive) 10%, transparent)",
  },
} as const;
export const rowTint = (entry: GrabEntry | undefined) =>
  entry?.status === "sent"
    ? tint.sent
    : entry?.status === "failed"
      ? tint.failed
      : undefined;

/** The fact chips of the Best fit card. */
function Fact({ children }: { children: ReactNode }) {
  return (
    <Badge variant="gray" contrast="low" size="sm">
      {children}
    </Badge>
  );
}

/** How a sent grab is doing: the live queue while the client has it, else where Kestrel recorded it. */
function useDownload(
  entry: Extract<GrabEntry, { status: "sent" }>,
  x: Release,
  actions: ReleaseActions,
) {
  const queue = useQueue();
  const item = queue.data?.find((i) => i.grab_id === entry.grabId);
  const status = useGrabStatus(
    queue.isSuccess && !item ? entry.grabId : undefined,
  );
  const state = status.data?.state;
  const { failed } = actions;
  useEffect(() => {
    if (state === "failed")
      failed(x, "The download client reported that the download failed.");
  }, [state, failed, x]);
  if (item) {
    const pct = percent(
      item.bytes_total,
      item.phase === "importing" ? 0 : item.bytes_left,
    );
    const eta =
      item.eta != null && item.eta > 0 ? ` · ${span(item.eta * 1000)}` : "";
    const text =
      item.phase === "queued"
        ? "Queued"
        : item.phase === "paused"
          ? "Paused"
          : item.phase === "importing"
            ? "Importing"
            : item.phase === "post_processing"
              ? "Processing"
              : `Downloading${pct != null ? ` · ${pct}%` : ""}${eta}`;
    return { pct: pct ?? 0, text };
  }
  if (state === "imported") return { pct: 100, text: "Imported" };
  if (state === "completed" || state === "importing")
    return { pct: 100, text: "Importing" };
  return { pct: 0, text: "Sent to the download client" };
}

/** A row's name with its download bar under it, and the words beside it. Two parts, so a row can place them in cells. */
export function Downloading({
  entry,
  x,
  actions,
  part,
}: {
  entry: Extract<GrabEntry, { status: "sent" }>;
  x: Release;
  actions: ReleaseActions;
  part: "bar" | "text";
}) {
  const d = useDownload(entry, x, actions);
  if (part === "bar")
    return (
      <Progress
        value={d.pct}
        type="success"
        height={4}
        aria-label={`Download progress of ${x.name}`}
      />
    );
  return (
    <div className="text-[13px]/4 flex flex-col items-end gap-0.5 text-blue-700 dark:text-blue-400">
      <span>{d.text}</span>
      <Link as="button" onClick={() => actions.openActivity(entry.grabId)}>
        View in Activity
      </Link>
    </div>
  );
}

/** What a failed grab says and offers: the reason, Retry, and the next best Release. */
export function FailedText({ message }: { message: string }) {
  return (
    <span className="text-[13px]/4 flex items-center gap-1.5 text-destructive">
      <CircleX size={14} aria-hidden />
      {message}
    </span>
  );
}

export function FailedActions({
  x,
  actions,
}: {
  x: Release;
  actions: ReleaseActions;
}) {
  const next = actions.nextBest;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="secondary" size="small" onClick={() => actions.grab(x)}>
        Retry
      </Button>
      {next && (
        <Button
          variant="primary"
          size="small"
          onClick={() => actions.grab(next)}
        >
          {`Grab Next Best (${score(next.score)})`}
        </Button>
      )}
    </div>
  );
}

/** The Best fit: the top Release that fits, with the one action. */
export function BestFit({
  x,
  wanted,
  entry,
  actions,
  phone,
  busy,
}: {
  x: Release;
  wanted: number;
  entry: GrabEntry | undefined;
  actions: ReleaseActions;
  phone: boolean;
  busy?: boolean;
}) {
  const pending = entry?.status === "pending";
  const grab = (
    <Button
      variant="primary"
      size={phone ? "large" : "medium"}
      width={phone ? "100%" : undefined}
      prefix={<Download />}
      loading={pending}
      disabled={pending || busy}
      onClick={() => actions.grab(x)}
    >
      {pending ? "Grabbing…" : "Grab"}
    </Button>
  );
  const sent = entry?.status === "sent" ? entry : undefined;
  return (
    <section aria-label="Best fit">
      <Entity.List>
        <Entity style={rowTint(entry)}>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex items-center gap-2">
              <Badge variant="green" contrast="low" size="sm">
                Best fit
              </Badge>
              {!phone && (
                <span className="text-[13px]/4 text-muted-foreground">
                  {whyLine(x, wanted)}
                </span>
              )}
              {phone && (
                <span className="tabular-nums text-right text-xl font-semibold tracking-tight ml-auto">
                  {score(x.score)}
                </span>
              )}
            </div>
            <span className="font-mono text-sm break-all">{x.name}</span>
            {sent ? (
              <Downloading entry={sent} x={x} actions={actions} part="bar" />
            ) : (
              <div className="flex flex-wrap gap-1.5">
                <Fact>{qualityName(x.quality)}</Fact>
                {x.hdr && <Fact>{x.hdr}</Fact>}
                {audioFormat(x) && <Fact>{audioFormat(x)}</Fact>}
                {x.languages.map((l) => (
                  <Fact key={l}>{l}</Fact>
                ))}
                <Fact>{size(x.size)}</Fact>
                <Fact>{ageLong(x.published_at)}</Fact>
                <Fact>{x.indexer}</Fact>
              </div>
            )}
            {!sent && x.custom_formats.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {x.custom_formats.map((f) => (
                  <Badge key={f.name} variant="blue" contrast="low" size="sm">
                    {`${f.name} ${signed(f.points)}`}
                  </Badge>
                ))}
              </div>
            )}
            {entry?.status === "failed" && (
              <FailedText message={entry.message} />
            )}
            {phone && !sent && entry?.status !== "failed" && grab}
            {phone && entry?.status === "failed" && (
              <FailedActions x={x} actions={actions} />
            )}
          </div>
          {!phone && (
            <div className="flex shrink-0 flex-col items-end gap-3">
              <div className="text-right">
                <div className="tabular-nums text-right text-2xl font-semibold tracking-tight">
                  {score(x.score)}
                </div>
                <div className="text-xs text-muted-foreground">Score</div>
              </div>
              {sent ? (
                <Downloading entry={sent} x={x} actions={actions} part="text" />
              ) : entry?.status === "failed" ? (
                <FailedActions x={x} actions={actions} />
              ) : (
                grab
              )}
            </div>
          )}
          {phone && sent && (
            <Downloading entry={sent} x={x} actions={actions} part="text" />
          )}
        </Entity>
      </Entity.List>
    </section>
  );
}

/** The Best fit's card while the first search runs, in the shape of the real one so nothing moves when it arrives. */
export function BestFitSkeleton({ phone }: { phone: boolean }) {
  return (
    <section aria-label="Best fit loading" aria-busy="true">
      <Entity.List>
        <Entity aria-hidden>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex items-center gap-2">
              <Skeleton width={64} height={20} />
              {!phone && <Skeleton width="40%" height={16} />}
              {phone && <Skeleton className="ml-auto" width={56} height={28} />}
            </div>
            <Skeleton width="85%" height={20} />
            <div className="flex flex-wrap gap-1.5">
              {[56, 40, 48, 64, 52].map((w, i) => (
                <Skeleton key={i} width={w} height={24} />
              ))}
            </div>
            {phone && <Skeleton height={40} />}
          </div>
          {!phone && (
            <div className="flex shrink-0 flex-col items-end gap-3">
              <Skeleton width={64} height={44} />
              <Skeleton width={72} height={36} />
            </div>
          )}
        </Entity>
      </Entity.List>
    </section>
  );
}

/** The opened row: what it covers, where it comes from, why it scores what it does, and what can be done with it. */
export function ReleaseDetail({
  x,
  profileName,
  bestScore,
  isBest,
  actions,
  blocklisted,
}: {
  x: Release;
  profileName: string;
  bestScore: number | undefined;
  isBest: boolean;
  actions: ReleaseActions;
  blocklisted: boolean;
}) {
  const g = grabState(x);
  const actionRow = (
    <div className="flex flex-wrap gap-2">
      {g.disabled ? null : (
        <Button
          variant={g.override ? "secondary" : "primary"}
          size="small"
          onClick={() => actions.grab(x)}
        >
          {g.override ? "Grab Anyway…" : "Grab"}
        </Button>
      )}
      {!blocklisted && (
        <Button
          variant="secondary"
          size="small"
          onClick={() => actions.blocklist(x)}
        >
          Blocklist
        </Button>
      )}
      <Button
        variant="tertiary"
        size="small"
        disabled={!x.info_url}
        title={
          x.info_url ? undefined : "The indexer gives no link for this Release"
        }
        onClick={() => actions.copyLink(x)}
      >
        Copy Link
      </Button>
    </div>
  );
  const fits = fitsProfile(x);
  const blocked = rejectionBlocked(x);
  const lines = coverLines(x);
  const lead: Row[] =
    lines.length > 0
      ? [["Covers", lines.map((l) => <div key={l}>{l}</div>)]]
      : [];
  const facts: Facts = { ...x, size: sizeLine(x), formats: x.custom_formats };
  const note = fits
    ? isBest || bestScore === undefined
      ? `Fits ${profileName}. This is the best fit.`
      : `Fits ${profileName}. The best fit scores ${score(bestScore)}.`
    : undefined;
  return (
    <div className="flex flex-col gap-4">
      {!fits && (
        <div
          className={`text-[13px]/4 flex items-start gap-2 ${blocked ? "text-destructive" : "text-amber-700 dark:text-amber-400"}`}
        >
          <TriangleAlert size={16} className="shrink-0" aria-hidden />
          <span>{`Rejected: ${x.rejections.map((r) => r.message).join("; ")}. ${rejectionAdvice(x)}`}</span>
        </div>
      )}
      <ReleaseFacts
        facts={facts}
        lead={lead}
        replaces={fillsReplaces(x).replaces}
        note={note}
      />
      {actionRow}
    </div>
  );
}

/** The confirm for a grab that overrides a rejection or replaces files you have. */
export function ConfirmGrab({
  x,
  slotLabel,
  onCancel,
  onConfirm,
}: {
  x: Release;
  slotLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { fills, replaces } = fillsReplaces(x);
  const override = !fitsProfile(x);
  const n = replaces.length;
  const what = x.pack ? "season pack" : "Release";
  const title =
    n > 0 ? `Replace ${n} ${n === 1 ? "file" : "files"}?` : "Grab anyway?";
  const held = heldScores(replaces);
  const movie = replaces.length === 1 && replaces[0].season == null;
  const delta = deltaText(x, replaces);
  return (
    <Modal open onClose={onCancel}>
      <ModalBody>
        <ModalHeader>
          <ModalTitle>{title}</ModalTitle>
          <ModalSubtitle>
            {override && (
              <span className="block">{`Rejected: ${x.rejections.map((r) => r.message).join("; ")}. ${rejectionAdvice(x)}`}</span>
            )}
            {n > 0 && (
              <span className="block">
                {movie
                  ? `This ${what} replaces the file you have in ${slotLabel}${held ? ` at Score ${held}` : ""}. After the import Kestrel swaps it for the ${what}'s (Score ${score(x.score)}).`
                  : `This ${what} also covers ${coverRange(replaces)}, which you have in ${slotLabel}${held ? ` at Score ${held}` : ""}. After the import Kestrel swaps ${n === 1 ? "it" : "them"} for the ${what}'s (Score ${score(x.score)}).`}
              </span>
            )}
          </ModalSubtitle>
        </ModalHeader>
        <dl className="text-[13px]/4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1">
          {fills.length > 0 && (
            <div className="contents">
              <dt>Fills</dt>
              <dd className="text-right">{`${coverRange(fills) || "The Movie"} · ${fills.length} Wanted`}</dd>
            </div>
          )}
          {n > 0 && (
            <div className="contents">
              <dt>Replaces</dt>
              <dd className="text-right">{`${movie ? "The file" : coverRange(replaces)}${delta ? ` · ${delta}` : ""}`}</dd>
            </div>
          )}
          <dt>Download</dt>
          <dd className="text-right">{size(x.size)}</dd>
        </dl>
      </ModalBody>
      <ModalActions>
        <ModalAction variant="secondary" onClick={onCancel}>
          Cancel
        </ModalAction>
        <ModalAction variant="primary" onClick={onConfirm}>
          {n > 0 ? "Grab and Replace" : "Grab Anyway"}
        </ModalAction>
      </ModalActions>
    </Modal>
  );
}
