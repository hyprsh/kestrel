// chrome: domain-visual
// Getting an Album: its download while there is one, what a waiting Import needs, and else the Releases to grab.
import { Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useStalledImport, type GrabEntry } from "../api/activity";
import {
  useAlbumReleases,
  useGrabAlbum,
  useKeepSearching,
  type AlbumDetail,
  type AlbumRelease,
} from "../api/music";
import type { QueueItem } from "../api/queue";
import { failureWords } from "../activity/words";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { DestructiveActionModal } from "../components/DestructiveActionModal";
import { LoadingDots } from "../components/LoadingDots";
import { Note } from "../components/Note";
import { Progress } from "../components/Progress";
import { percent, plural } from "../format";
import { useCancel } from "../grabs/useCancel";
import { size } from "../library/bits";
import { nextSearchText } from "../library/WantedLine";
import { ageShort } from "../library/releaseView";
import { ago, useNow } from "../time";
import { useReport } from "../toasts";
import { FromYoutube } from "./FromYoutube";
import { downloadText, folderThere, useAlbumGrabs, whatToDo } from "./download";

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
  search,
  focusPage,
}: {
  id: number;
  /** The search Kestrel makes by itself; null when it makes none. */
  search: AlbumDetail["search"];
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
  if (grab?.waiting) return <Waiting id={id} grab={grab.waiting} />;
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
          {`The last download failed: ${failed.message ?? failureWords(failed.failure)}.`}
          <span className="block text-muted-foreground">
            {failed.release_name}
          </span>
        </Note>
      )}
      {search && <ByItself id={id} search={search} />}
      <Releases id={id} secondary={search?.stopped} />
      <FromYoutube id={id} />
    </div>
  );
}

/** What Kestrel does by itself to get the Album, and when. */
function ByItself({
  id,
  search,
}: {
  id: number;
  search: NonNullable<AlbumDetail["search"]>;
}) {
  const now = useNow();
  const keep = useKeepSearching(id);
  const report = useReport();
  const { last_at: last, next_at: next } = search;
  if (!search.stopped)
    return (
      <p className="text-sm text-muted-foreground">
        {last
          ? `Kestrel searches for it by itself. Last searched ${ago(last, now)} · ${next ? nextSearchText(next, now) : "search due now"}`
          : next && Date.parse(next) > now
            ? `Kestrel searches for it by itself · ${nextSearchText(next, now)}`
            : "Kestrel searches for it by itself. The first search starts soon."}
      </p>
    );
  return (
    <>
      <Note variant="warning" size="small">
        <span className="block font-medium">
          Kestrel tried 3 Releases and none fit
        </span>
        <span className="block text-muted-foreground">
          It stopped searching. Let it go on, or pick a Release yourself.
        </span>
      </Note>
      <span>
        <Button
          size="small"
          disabled={keep.isPending}
          onClick={() =>
            void report(keep.mutateAsync(undefined), {
              done: "Searching again",
              failed: "Could not start the search",
            })
          }
        >
          Keep Searching
        </Button>
      </span>
    </>
  );
}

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

function Waiting({ id, grab }: { id: number; grab: GrabEntry }) {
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
      {!folderThere(reason) && <Releases id={id} waiting={grab} />}
    </section>
  );
}

/** With a download that waits, grabbing a Release discards that one. */
function Releases({
  id,
  waiting,
  secondary = !!waiting,
}: {
  id: number;
  waiting?: GrabEntry;
  /** Another button leads. */
  secondary?: boolean;
}) {
  const found = useAlbumReleases(id);
  const grab = useGrabAlbum(id, waiting?.grab_id);
  const report = useReport();
  const search = () => void found.refetch();
  const { items = [], failures = [], indexers_asked: asked } = found.data ?? {};
  const isWaiting = (r: AlbumRelease) => r.name === waiting?.release_name;
  const action = waiting ? "Grab Instead" : "Grab";
  const best = items.find((r) => !isWaiting(r));
  return (
    <section
      aria-label="Releases"
      aria-busy={found.isFetching}
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={found.data || secondary ? "secondary" : "primary"}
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
      {waiting && items.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Grabbing one of these discards the download that waits and deletes its
          files.
        </p>
      )}
      {items.length > 0 && (
        <ul
          aria-label="Releases"
          className="divide-y divide-border rounded-lg ring-1 ring-foreground/10"
        >
          {items.map((r) => (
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
                {(r.blocked || r.extra || isWaiting(r)) && (
                  <span className="text-xs text-amber-700 dark:text-amber-400">
                    {[
                      isWaiting(r) && "This is the download that waits",
                      r.blocked && "On the Blocklist",
                      r.extra && `May be another album: “${r.extra}”`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </div>
              <Button
                variant={r === best ? "primary" : "secondary"}
                size="small"
                aria-label={`${action} ${r.name}`}
                disabled={grab.isPending || found.isFetching}
                loading={grab.isPending && grab.variables === r.id}
                onClick={() =>
                  void report(grab.mutateAsync(r.id), {
                    failed: "Could not grab it",
                  })
                }
              >
                {action}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
