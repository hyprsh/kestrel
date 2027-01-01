// chrome: domain-visual
// Getting an Album: its download while there is one, what a waiting Import needs, and else the Releases to grab.
import { Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useStalledImport, type GrabEntry } from "../api/activity";
import {
  useAlbumReleases,
  useGrabAlbum,
  type AlbumDetail,
  type AlbumRelease,
} from "../api/music";
import type { QueueItem } from "../api/queue";
import { failureText } from "../activity/words";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { DestructiveActionModal } from "../components/DestructiveActionModal";
import { LoadingDots } from "../components/LoadingDots";
import { Note } from "../components/Note";
import { Progress } from "../components/Progress";
import { percent, plural } from "../format";
import { useCancel } from "../grabs/useCancel";
import { size } from "../library/bits";
import { ageShort } from "../library/releaseView";
import { rejectionText } from "../rejection";
import { useReport } from "../toasts";
import { downloadText, useAlbumGrabs, whatToDo } from "./download";

const qualityLabel: Record<AlbumRelease["quality"], string> = {
  flac: "FLAC 16-bit",
  flac24: "FLAC 24-bit",
  mp3: "MP3 320 or V0",
  unknown: "Quality not stated",
  low: "MP3 below 320",
};

export function AlbumDownload({
  id,
  files,
  failed,
  focusPage,
}: {
  id: number;
  focusPage: () => void;
} & Pick<AlbumDetail, "files" | "failed">) {
  const { of, state } = useAlbumGrabs();
  const grab = of.get(id);
  // The button that was pressed is gone with what it stood in.
  const shows = grab?.active ? "active" : grab?.waiting ? "waiting" : "idle";
  useEffect(() => {
    if (document.activeElement === document.body) focusPage();
  }, [shows]);
  if (grab?.active) return <Active item={grab.active} />;
  if (grab?.waiting) return <Waiting grab={grab.waiting} />;
  if (files || state === "loading") return null;
  if (state === "failed")
    return (
      <Note variant="error" size="small" className="mt-4">
        Could not load the downloads.
      </Note>
    );
  return (
    <div className="mt-4 flex min-w-0 flex-col gap-3">
      {failed && (
        <Note variant="error" size="small">
          {`The last download failed: ${failed.message ?? whyFailed(failed.failure)}. No other Release is tried by itself.`}
          <span className="block text-muted-foreground">
            {failed.release_name}
          </span>
        </Note>
      )}
      <Releases id={id} />
    </div>
  );
}

const whyFailed = (failure: string) =>
  failure === "invalid"
    ? "one of its files is broken"
    : (failureText[failure] ?? rejectionText(failure));

function Active({ item }: { item: QueueItem }) {
  const cancel = useCancel();
  return (
    <section
      aria-label="Download"
      className="mt-4 flex min-w-0 flex-col gap-2 rounded-lg p-3.5 ring-1 ring-foreground/10"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-sm">{downloadText(item)}</span>
          <span className="block text-xs wrap-anywhere text-muted-foreground">
            {item.release_name}
          </span>
        </span>
        <Button
          variant="tertiary"
          size="small"
          svgOnly
          aria-label="Cancel Download"
          disabled={cancel.pending}
          onClick={() => void cancel.run(item.grab_id, false)}
        >
          <X />
        </Button>
      </div>
      <Progress
        value={
          item.phase === "importing"
            ? 100
            : (percent(item.bytes_total, item.bytes_left) ?? 0)
        }
        type="success"
        height={4}
        aria-label="Download progress"
      />
    </section>
  );
}

function Waiting({ grab }: { grab: GrabEntry }) {
  const act = useStalledImport();
  const report = useReport();
  const [asking, setAsking] = useState(false);
  const reason = grab.stalled?.reason ?? "";
  return (
    <section
      aria-label="Waiting Import"
      className="mt-4 flex min-w-0 flex-col gap-3"
    >
      <Note variant="warning" size="small">
        <span className="block font-medium">
          The album is downloaded, but it could not be filed
        </span>
        <span className="block">{reason}</span>
        <span className="block text-muted-foreground">{whatToDo(reason)}</span>
      </Note>
      <span className="text-xs wrap-anywhere text-muted-foreground">
        {grab.release_name}
      </span>
      <div className="flex flex-wrap gap-2">
        <Button
          size="small"
          disabled={act.isPending}
          onClick={() =>
            void report(
              act.mutateAsync({ id: grab.grab_id, action: "retry" }),
              { done: "Trying again", failed: "Could not retry the Import" },
            )
          }
        >
          Retry Now
        </Button>
        <Button
          variant="secondary"
          size="small"
          disabled={act.isPending}
          onClick={() => setAsking(true)}
        >
          Discard…
        </Button>
      </div>
      <DestructiveActionModal
        open={asking}
        title="Discard this download?"
        description="Its downloaded files are deleted. Nothing in the music folder changes."
        confirmLabel="Discard"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          void report(
            act.mutateAsync({ id: grab.grab_id, action: "discard" }),
            { done: "Download discarded", failed: "Could not discard it" },
          );
        }}
      />
    </section>
  );
}

function Releases({ id }: { id: number }) {
  const found = useAlbumReleases(id);
  const grab = useGrabAlbum(id);
  const report = useReport();
  const search = () => void found.refetch();
  const { items = [], failures = [], indexers_asked: asked } = found.data ?? {};
  return (
    <section
      aria-label="Releases"
      aria-busy={found.isFetching}
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={found.data ? "secondary" : "primary"}
          size="small"
          prefix={<Search />}
          disabled={found.isFetching}
          onClick={search}
        >
          {found.data ? "Search Again" : "Search Releases"}
        </Button>
        {found.isFetching && <LoadingDots>Asking the indexers</LoadingDots>}
      </div>
      {found.isError && !found.isFetching && (
        <Note variant="error" size="small">
          {found.error.message}
        </Note>
      )}
      {failures.map((f) => (
        <Note key={f.indexer_id} variant="warning" size="small">
          {`${f.indexer}: ${f.message}`}
        </Note>
      ))}
      {found.data && !found.isError && !items.length && (
        <p role="status" className="text-sm text-muted-foreground">
          {asked
            ? `No Release of this album on ${plural(asked, "indexer")}.`
            : "No indexer was asked."}
        </p>
      )}
      {items.length > 0 && (
        <ul
          aria-label="Releases"
          className="divide-y divide-border rounded-lg ring-1 ring-foreground/10"
        >
          {items.map((r, i) => (
            <li key={r.id} className="flex min-w-0 items-center gap-3 p-3.5">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="text-sm wrap-anywhere">{r.name}</span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <Badge
                    size="sm"
                    contrast="low"
                    variant={r.quality === "low" ? "amber" : "gray"}
                  >
                    {qualityLabel[r.quality]}
                  </Badge>
                  {[
                    size(r.size),
                    r.published_at && `${ageShort(r.published_at)} old`,
                    r.indexer,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {(r.blocked || r.extra) && (
                  <span className="text-xs text-amber-700 dark:text-amber-400">
                    {[
                      r.blocked && "On the Blocklist",
                      r.extra && `May be another album: “${r.extra}”`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </div>
              <Button
                variant={i === 0 ? "primary" : "secondary"}
                size="small"
                aria-label={`Grab ${r.name}`}
                disabled={grab.isPending || found.isFetching}
                loading={grab.isPending && grab.variables === r.id}
                onClick={() =>
                  void report(grab.mutateAsync(r.id), {
                    failed: "Could not grab it",
                  })
                }
              >
                Grab
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
