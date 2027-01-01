// The Free up space screen: what watch history says can go, ticked by hand, confirmed, then moved to the trash.
import { useDeferredValue, useMemo, useState } from "react";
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
import { filterChips } from "../filter/chips";
import { FilterBar } from "../filter/FilterBar";
import { parseQuery, valuesOf, withValue } from "../filter/query";
import { bytesText } from "../format";
import { FacetFilterButton, SortButton, without } from "../layout/FilterButton";
import { FilterChips, PanelContent, SidePanel } from "../layout/SidePanel";
import { slotNames } from "../library/slots";
import { PageSkeleton } from "../loading";
import { filterSpace, sortOf, spaceQualifiers } from "./filter";
import { day, items, nameOf, Trash } from "./Trash";
import { CheckUsenet } from "./Usenet";

const keyOf = (p: Proposal) =>
  `${p.title_id}:${p.season ?? ""}:${p.copy ?? ""}`;

const month = (instant: string) =>
  new Date(instant).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
  });

const why = (p: Proposal) => {
  if (p.watched === "never")
    return `no play found, since ${month(p.arrived_at)}`;
  const last = day(p.last_played_at!);
  if (p.copy) return `last played ${last}`;
  return p.watched === "partly"
    ? `partly watched, ${last}`
    : `last watched ${last}`;
};

/** A release date is a day, not an instant: read in UTC so that no time zone moves it. */
const releaseDay = (date: string) =>
  new Date(date).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

const kinds = [
  { value: "all", title: "All" },
  { value: "movie", title: "Movies" },
  { value: "series", title: "Series" },
];

/** How many rows are shown at first, and how many more each time. */
const page = 50;

/** `query` is the filter field's text, kept by the Shell so it can live in the address bar. */
type Filter = { query: string; onQuery: (query: string) => void };

export function Space({ query, onQuery }: Filter) {
  const { data, error } = useSpace();
  const filter = { query, onQuery, qualifiers: spaceQualifiers };
  const suggests = !!data && data.proposals.length > 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SidePanel
        title="Free up space"
        filter={
          suggests && (
            <FilterBar
              id="space-filter"
              shortcut="/"
              label="Filter the suggestions"
              placeholder="Filter by name"
              value={query}
              onChange={onQuery}
              qualifiers={spaceQualifiers}
            />
          )
        }
        controls={
          suggests && (
            <>
              <FacetFilterButton {...filter} />
              <SortButton {...filter} />
            </>
          )
        }
        chips={
          suggests && (
            <FilterChips
              // The tabs show the kind.
              chips={filterChips(query, onQuery, spaceQualifiers, [
                "sort",
                "kind",
              ])}
            />
          )
        }
      />
      <PanelContent reading>
        {data ? (
          <Loaded data={data} query={query} onQuery={onQuery} />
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

function Loaded({ data, query, onQuery }: { data: Overview } & Filter) {
  const keep = useSetKeep();
  const free = useFreeSpace();
  const [ticked, setTicked] = useState(() => new Set<string>());
  /** What was ticked and shown when Delete was pressed: nothing can join it while the question is open. */
  const [confirming, setConfirming] = useState<Set<string> | null>(null);
  const [done, setDone] = useState<(Freed & { forGood: boolean }) | null>(null);
  // The list follows the field from a deferred copy, so that typing is not held up by thousands of suggestions.
  const applied = useDeferredValue(query);
  /** The list is still the last filter's: nothing is ticked or deleted from it all at once. */
  const stale = applied !== query;
  const parsed = useMemo(() => parseQuery(applied, spaceQualifiers), [applied]);
  const listed = useMemo(
    () => filterSpace(data.proposals, parsed, Date.now()),
    [data.proposals, parsed],
  );
  const sort = sortOf(parsed);
  // Another filter starts from the top again.
  const [more, setMore] = useState({ query: applied, limit: page });
  const limit = more.query === applied ? more.limit : page;
  const picked = valuesOf(parseQuery(query, spaceQualifiers), "kind");
  const kind = picked?.length === 1 ? picked[0]! : "all";
  const shown = listed.slice(0, limit);
  // Only what is on screen: a row can drop out, or be filtered away, while it is ticked.
  const chosen = shown.filter((p) => (confirming ?? ticked).has(keyOf(p)));
  const bytes = chosen.reduce((n, p) => n + p.size, 0);
  const total = listed.reduce((n, p) => n + p.size, 0);
  const failed = keep.error;
  const count = items(chosen.length);

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        What takes the most room and has gone unwatched the longest comes first.
        Where only the HD or only the 4K Version was played in the last year,
        the other one is listed by itself, even if the first was watched today.
        What you delete waits 7 days in the trash, where you can undo it, and
        Kestrel stops monitoring it. Nothing is deleted until you confirm.
        Titles requested in the last year or on a Silo watchlist, anything
        watched or downloaded in the last 30 days, and every season of a series
        being watched are left out, and so are YouTube channels. Silo keeps what
        other accounts marked or imported to itself, so check before you delete.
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
          {done.forGood
            ? `Deleted ${items(done.deleted)} for good and freed ${bytesText(done.bytes)}.`
            : `Moved ${items(done.deleted)} to the trash.${done.bytes ? ` ${bytesText(done.bytes)} will be free once deleted for good.` : ""}`}
          {done.failed.map((f) => ` ${f.title}: ${f.reason}.`)}
        </Note>
      )}
      <Trash
        entries={data.trash}
        size={data.trash_size}
        onDeleted={(result) => setDone({ ...result, forGood: true })}
      />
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
              ? "Everything here is kept, requested, on a watchlist, still airing, or was watched or downloaded lately."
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
              const rest = without(query, "kind", spaceQualifiers);
              onQuery(
                value === "all"
                  ? rest
                  : withValue(rest, "kind", value, spaceQualifiers),
              );
            }}
          />
          <div className="flex items-center justify-between gap-2 text-sm">
            <div className="px-3">
              <Checkbox
                disabled={shown.length === 0 || stale}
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
              Nothing matches the filter.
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
                      {p.copy && (
                        // The name above is cut short on a phone.
                        <>
                          {slotNames.name(p.copy)} goes,{" "}
                          {slotNames.name(p.copy === "uhd" ? "hd" : "uhd")}{" "}
                          stays
                          <br />
                        </>
                      )}
                      {why(p)}
                      {sort === "here" && (
                        <>
                          <br />
                          on the server since {day(p.arrived_at)}
                        </>
                      )}
                      {sort === "released" && (
                        <>
                          <br />
                          {p.released_on
                            ? `released ${releaseDay(p.released_on)}`
                            : "release date unknown"}
                        </>
                      )}
                    </>
                  }
                >
                  <CheckUsenet proposal={p} />
                </Entity.Content>
              </Entity>
            ))}
          </Entity.List>
          {listed.length > shown.length && (
            <ShowMore
              expanded={false}
              moreLabel="Show More"
              lessLabel="Show Less"
              onClick={() => setMore({ query: applied, limit: limit + page })}
            />
          )}
          <div className="flex justify-end max-sm:flex-col">
            <Button
              variant="error"
              size="small"
              disabled={chosen.length === 0 || stale}
              onClick={() => {
                setDone(null);
                free.reset();
                setConfirming(new Set(chosen.map(keyOf)));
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
        open={confirming !== null}
        onCancel={() => setConfirming(null)}
        onConfirm={() =>
          free.mutate(
            chosen.map((p) => ({
              title_id: p.title_id,
              season: p.season,
              copy: p.copy,
            })),
            {
              onSuccess: (result) => {
                setDone({ ...result, forGood: false });
                setTicked(new Set());
                setConfirming(null);
              },
            },
          )
        }
        title="Delete Files"
        description={`Delete ${count} (${bytesText(bytes)}) and stop monitoring them. Of one Version, only its own files go and the other stays. The files wait 7 days in the trash, where you can undo this, and take up their space until then.`}
        confirmLabel="Delete Files"
        loading={free.isPending}
        error={free.error?.message ?? null}
      />
    </div>
  );
}
