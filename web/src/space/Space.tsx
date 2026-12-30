// The Free up space screen: what watch history says can go, ticked by hand, confirmed, then deleted permanently.
import { useState } from "react";
import {
  useFreeSpace,
  useSetKeep,
  useSpace,
  type Freed,
  type Proposal,
  type Space as Overview,
} from "../api/space";
import { ApiError } from "../api/queries";
import { Button } from "../components/Button";
import { Checkbox } from "../components/Checkbox";
import { DestructiveActionModal } from "../components/DestructiveActionModal";
import { EmptyState } from "../components/EmptyState";
import { Entity } from "../components/Entity";
import { Note } from "../components/Note";
import { ShowMore } from "../components/ShowMore";
import { Tabs } from "../components/Tabs";
import { bytesText } from "../format";
import { PanelContent, SidePanel } from "../layout/SidePanel";
import { PageSkeleton } from "../loading";

const keyOf = (p: Proposal) => `${p.title_id}:${p.season ?? ""}`;

const nameOf = (p: Proposal) =>
  `${p.title}${p.year ? ` (${p.year})` : ""}${p.season ? `, season ${p.season}` : ""}`;

const day = (instant: string) =>
  new Date(instant).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

const month = (instant: string) =>
  new Date(instant).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
  });

const why = (p: Proposal) => {
  if (p.watched === "never")
    return `no play found, since ${month(p.arrived_at)}`;
  const last = day(p.last_played_at!);
  return p.watched === "partly"
    ? `partly watched, ${last}`
    : `last watched ${last}`;
};

const kinds = [
  { value: "all", title: "All" },
  { value: "movies", title: "Movies" },
  { value: "series", title: "Series" },
];

/** How many rows are shown at first, and how many more each time. */
const page = 50;

export function Space() {
  const { data, error } = useSpace();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SidePanel title="Free up space" />
      <PanelContent reading>
        {data ? (
          <Loaded data={data} />
        ) : error ? (
          <Note variant="error" size="small">
            {error.message}
          </Note>
        ) : (
          <PageSkeleton />
        )}
      </PanelContent>
    </div>
  );
}

function Loaded({ data }: { data: Overview }) {
  const keep = useSetKeep();
  const free = useFreeSpace();
  const [ticked, setTicked] = useState(() => new Set<string>());
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<Freed | null>(null);
  const [kind, setKind] = useState("all");
  const [limit, setLimit] = useState(page);
  const listed = data.proposals.filter(
    (p) => kind === "all" || (kind === "movies") === (p.season === null),
  );
  const shown = listed.slice(0, limit);
  // Only what is on screen: a row can drop out, or be filtered away, while it is ticked.
  const chosen = shown.filter((p) => ticked.has(keyOf(p)));
  const bytes = chosen.reduce((n, p) => n + p.size, 0);
  const total = listed.reduce((n, p) => n + p.size, 0);
  const failed = keep.error;
  const count = `${chosen.length} ${chosen.length === 1 ? "item" : "items"}`;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        What takes the most room and has gone unwatched the longest comes first.
        Deleting is permanent: the files go and Kestrel stops monitoring them.
        Nothing is deleted until you confirm. Titles requested in the last year,
        anything watched or downloaded in the last 30 days, and every season of
        a series being watched are left out, and so are YouTube channels. Silo
        keeps what other accounts marked or imported to itself, so check before
        you delete.
      </p>
      {failed instanceof ApiError && (
        <Note variant="error" size="small">
          {failed.message}
        </Note>
      )}
      {done && (
        <Note
          role="status"
          variant={done.failed.length ? "warning" : "success"}
        >
          Deleted {done.deleted} {done.deleted === 1 ? "item" : "items"} (
          {bytesText(done.bytes)}).
          {done.failed.map((f) => ` ${f.title}: ${f.reason}.`)}
        </Note>
      )}
      {data.unread_servers.length > 0 && (
        <Note variant="warning" size="small">
          What is watched on {data.unread_servers.join(" and ")} does not count:
          Kestrel reads Silo's history only. Check before you delete.
        </Note>
      )}
      {data.unidentified_plays > 0 && data.state === "ready" && (
        <Note variant="warning" size="small">
          Silo could not identify {data.unidentified_plays}{" "}
          {data.unidentified_plays === 1 ? "play" : "plays"}, so something may
          look unwatched, or watched longer ago than it was. Check before you
          delete.
        </Note>
      )}
      {data.state === "no_server" ? (
        <EmptyState
          title="No Watch History"
          description="Add your Silo server in Settings > Media servers. Kestrel reads what was watched from it."
        />
      ) : data.state === "reading" ? (
        <EmptyState
          title="Reading the Watch History"
          description="Nothing is suggested until Silo's history has been read in the last day. Health shows the Play history job."
        />
      ) : data.proposals.length === 0 ? (
        <EmptyState
          title="Nothing to Suggest"
          description={
            data.history_since
              ? "Everything here is kept, requested, still airing, or was watched or downloaded lately."
              : "Silo has no plays yet."
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          <Tabs
            aria-label="Show"
            tabs={kinds}
            selected={kind}
            onChange={(value) => {
              setKind(value);
              setLimit(page);
            }}
          />
          <div className="flex items-center justify-between gap-2 text-sm">
            <div className="px-3">
              <Checkbox
                disabled={shown.length === 0}
                checked={shown.length > 0 && chosen.length === shown.length}
                onChange={() =>
                  setTicked(
                    chosen.length === shown.length
                      ? new Set()
                      : new Set(shown.map(keyOf)),
                  )
                }
              >
                Tick all shown
              </Checkbox>
            </div>
            <span className="text-muted-foreground">
              {listed.length} listed, {bytesText(total)}
            </span>
          </div>
          {data.history_since && (
            <p className="px-3 text-sm text-muted-foreground">
              The watch history goes back to {day(data.history_since)}.
            </p>
          )}
          {listed.length === 0 && (
            <p className="px-3 text-sm text-muted-foreground">
              Nothing to suggest here.
            </p>
          )}
          <Entity.List aria-label="Suggested to delete">
            {shown.map((p) => (
              <Entity
                key={keyOf(p)}
                left={
                  <Checkbox
                    checked={ticked.has(keyOf(p))}
                    onChange={() => {
                      const next = new Set(ticked);
                      if (!next.delete(keyOf(p))) next.add(keyOf(p));
                      setTicked(next);
                    }}
                    aria-label={`Delete ${nameOf(p)}`}
                  />
                }
                right={
                  <Button
                    variant="tertiary"
                    size="small"
                    aria-label={`Keep ${p.title}`}
                    onClick={() => keep.mutate({ id: p.title_id, keep: true })}
                  >
                    Keep
                  </Button>
                }
              >
                <Entity.Content
                  fill
                  title={nameOf(p)}
                  description={
                    <>
                      {bytesText(p.size)}
                      <br />
                      {why(p)}
                    </>
                  }
                />
              </Entity>
            ))}
          </Entity.List>
          {listed.length > shown.length && (
            <ShowMore
              expanded={false}
              moreLabel="Show More"
              lessLabel="Show Less"
              onClick={() => setLimit(limit + page)}
            />
          )}
          <div className="flex justify-end max-sm:flex-col">
            <Button
              variant="error"
              size="small"
              disabled={chosen.length === 0}
              onClick={() => {
                setDone(null);
                free.reset();
                setConfirming(true);
              }}
            >
              Delete {count} ({bytesText(bytes)})
            </Button>
          </div>
        </div>
      )}
      {data.kept.length > 0 && (
        <section aria-label="Kept" className="flex flex-col gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">
            Kept, never suggested
          </h2>
          <Entity.List aria-label="Kept Titles">
            {data.kept.map((t) => (
              <Entity
                key={t.title_id}
                right={
                  <Button
                    variant="tertiary"
                    size="small"
                    aria-label={`Stop keeping ${t.title}`}
                    onClick={() => keep.mutate({ id: t.title_id, keep: false })}
                  >
                    Stop Keeping
                  </Button>
                }
              >
                <Entity.Content
                  fill
                  title={t.year ? `${t.title} (${t.year})` : t.title}
                />
              </Entity>
            ))}
          </Entity.List>
        </section>
      )}
      <DestructiveActionModal
        open={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          free.mutate(
            chosen.map((p) => ({ title_id: p.title_id, season: p.season })),
            {
              onSuccess: (result) => {
                setDone(result);
                setTicked(new Set());
                setConfirming(false);
              },
            },
          )
        }
        title="Delete Files"
        description={`Delete ${count} (${bytesText(bytes)}) and stop monitoring them.`}
        irreversibleDescription="Deleting these files is permanent and cannot be undone."
        confirmLabel="Delete Files"
        loading={free.isPending}
        error={free.error?.message ?? null}
      />
    </div>
  );
}
