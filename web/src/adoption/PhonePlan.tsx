// The plan on a phone: three segments, a tick on every Title that will be adopted, and a row's own details in a panel.
import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  useAdoptionRows,
  useBulkRows,
  usePatchRow,
  type Adoption,
  type AdoptionRow,
} from "../api/adoption";
import { ApiError } from "../api/queries";
import { Button } from "../components/Button";
import { Checkbox } from "../components/Checkbox";
import { EmptyState } from "../components/EmptyState";
import { Entity } from "../components/Entity";
import { LoadMoreButton } from "../components/LoadMoreButton";
import { Note } from "../components/Note";
import { Sheet } from "../components/Sheet";
import { Tabs } from "../components/Tabs";
import { useSlotNames, type SlotNames } from "../library/slots";
import { LoadingRegion, SkeletonRows } from "../loading";
import { skipText } from "./text";

type Segment = "matched" | "needs_choice" | "skipped";

const nameOf = (row: AdoptionRow) =>
  row.match
    ? `${row.match.title}${row.match.year ? ` (${row.match.year})` : ""}`
    : row.entry.slice(row.entry.lastIndexOf("/") + 1);

/** "HD, 4K": what adopting the row would keep. */
function resolutions(row: AdoptionRow, slots: SlotNames) {
  const found = row.files.filter((f) => !f.left).map((f) => f.resolution);
  return slots
    .order([...new Set(found)])
    .map((s) => slots.name(s))
    .join(", ");
}

export function PhonePlan({
  summary,
  detail,
}: {
  summary: Adoption["summary"];
  /** Everything about one row, with its controls. */
  detail: (row: AdoptionRow) => ReactNode;
}) {
  // Chosen when the plan appears: settling a row must not move the person to another list.
  const [segment, setSegment] = useState<Segment>(() =>
    summary.matched > 0
      ? "matched"
      : summary.needs_choice > 0
        ? "needs_choice"
        : "skipped",
  );
  const [openId, setOpenId] = useState<number>();
  const list = useAdoptionRows({ filter: segment }, true);
  const patch = usePatchRow();
  const bulk = useBulkRows();
  const slots = useSlotNames();
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  // A choice settles the row, which closes its panel.
  const open = rows.find(
    (r) =>
      r.id === openId &&
      (segment !== "needs_choice" || r.status === "needs_choice"),
  );
  const failed = patch.error ?? bulk.error;
  const unticking = summary.adopting > 0;
  if (summary.matched + summary.needs_choice + summary.skipped === 0)
    return (
      <EmptyState
        title="No Files To Adopt"
        description="No files to adopt were found."
      />
    );
  return (
    <div className="flex flex-col gap-3">
      <Tabs
        aria-label="Plan"
        selected={segment}
        onChange={(v) => {
          setSegment(v as Segment);
          setOpenId(undefined);
        }}
        tabs={[
          { value: "matched", title: `Ready ${summary.matched}` },
          { value: "needs_choice", title: `Needs you ${summary.needs_choice}` },
          { value: "skipped", title: `Skipped ${summary.skipped}` },
        ]}
      />
      {failed instanceof ApiError && (
        <Note variant="error" size="small">
          {failed.message}
        </Note>
      )}
      {segment === "matched" && rows.length > 0 && (
        <div>
          <Button
            variant="tertiary"
            size="small"
            disabled={bulk.isPending}
            onClick={() =>
              bulk.mutate({
                action: unticking ? "untick" : "tick",
                filter: "matched",
              })
            }
          >
            {unticking ? "Untick All" : "Tick All"}
          </Button>
        </div>
      )}
      {list.isPending ? (
        <LoadingRegion>
          <SkeletonRows count={3} />
        </LoadingRegion>
      ) : rows.length === 0 ? (
        <EmptyState
          title="Nothing Here"
          description="No Titles in this list."
        />
      ) : (
        <Entity.List aria-label="Adoption plan">
          {rows.map((r) => {
            const name = nameOf(r);
            if (r.status === "matched")
              return (
                <Entity
                  key={r.id}
                  left={
                    <Checkbox
                      checked={r.ticked}
                      onChange={(ticked) =>
                        patch.mutate({ id: r.id, patch: { ticked } })
                      }
                      aria-label={`Adopt ${name}`}
                    />
                  }
                  right={
                    <Button
                      svgOnly
                      variant="tertiary"
                      aria-label={`Details of ${name}`}
                      onClick={() => setOpenId(r.id)}
                    >
                      <ChevronRight aria-hidden />
                    </Button>
                  }
                >
                  <Entity.Content
                    fill
                    title={name}
                    description={resolutions(r, slots)}
                  />
                </Entity>
              );
            if (r.status === "needs_choice")
              return (
                <Entity
                  key={r.id}
                  right={
                    <Button
                      size="small"
                      aria-label={`Choose for ${name}`}
                      onClick={() => setOpenId(r.id)}
                    >
                      Choose
                    </Button>
                  }
                >
                  <Entity.Content
                    fill
                    title={name}
                    description={
                      r.candidates.length === 0
                        ? "No match found"
                        : `${r.candidates.length} possible ${r.candidates.length === 1 ? "match" : "matches"}`
                    }
                  />
                </Entity>
              );
            return (
              <Entity key={r.id}>
                <Entity.Content
                  fill
                  title={name}
                  description={skipText[r.skip_reason ?? ""] ?? r.skip_reason}
                />
              </Entity>
            );
          })}
        </Entity.List>
      )}
      {list.hasNextPage && (
        <LoadMoreButton
          size="small"
          noGap
          loading={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Show More
        </LoadMoreButton>
      )}
      <Sheet
        open={open !== undefined}
        onOpenChange={(next) => !next && setOpenId(undefined)}
      >
        {open && (
          <Sheet.Content>
            <Sheet.Header>
              <Sheet.Title>
                {open.status === "needs_choice"
                  ? "Choose a Match"
                  : nameOf(open)}
              </Sheet.Title>
            </Sheet.Header>
            <div className="px-6">{detail(open)}</div>
            <Sheet.Footer>
              <Button onClick={() => setOpenId(undefined)}>Done</Button>
            </Sheet.Footer>
          </Sheet.Content>
        )}
      </Sheet>
    </div>
  );
}
