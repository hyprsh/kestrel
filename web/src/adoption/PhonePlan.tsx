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

/** The files adopting the row could take: the rest are left in place whatever is ticked. */
const takeable = (row: AdoptionRow) => row.files.filter((f) => !f.left);

/** As the server decides it: a ticked row with a ticked file it can take. */
const willAdopt = (row: AdoptionRow) =>
  row.ticked && takeable(row).some((f) => f.ticked);

const leftText: Record<string, string> = {
  duplicate: "Duplicate, left in place",
  unmatched: "No matching episode, left in place",
  no_enabled_profile: "No enabled Profile, left in place",
  path_occupied: "Name taken, left in place",
};

/** A matched row in words: what adopting it keeps and replaces, and the folder or file it was found as. */
function about(row: AdoptionRow, slots: SlotNames) {
  const files = takeable(row);
  if (files.length === 0)
    return leftText[row.files[0]?.left ?? ""] ?? "Nothing to adopt";
  const kept = files.filter((f) => f.ticked);
  const shown = (kept.length > 0 ? kept : files).map((f) => f.resolution);
  const parts = [
    slots
      .order([...new Set(shown)])
      .map((s) => slots.name(s))
      .join(", "),
  ];
  if (files.some((f) => f.action === "replace"))
    parts.push(
      kept.some((f) => f.action === "replace")
        ? "replaces the current file"
        : "would replace the current file",
    );
  return parts.join(" · ");
}

const folderOf = (row: AdoptionRow) =>
  row.entry.slice(row.entry.lastIndexOf("/") + 1);

export function PhonePlan({
  summary,
  detail,
  onAccept,
  accepting,
  report,
}: {
  summary: Adoption["summary"];
  /** Everything about one row, with its controls. */
  detail: (row: AdoptionRow) => ReactNode;
  /** Settles every row whose suggested match is confident; `report` says what that did. */
  onAccept: () => void;
  accepting: boolean;
  report: string;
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
  // A choice can plan the row as Skipped, which takes it off this list as a good one does.
  const chosen = patch.data?.status === "skipped" ? patch.data : undefined;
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
  const canTick = rows.some((r) => !r.ticked) || list.hasNextPage;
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
      {chosen && (
        <Note size="small">
          {nameOf(chosen)} was skipped:{" "}
          {skipText[chosen.skip_reason ?? ""] ?? chosen.skip_reason}
        </Note>
      )}
      {segment === "needs_choice" && report && (
        <Note size="small">{report}</Note>
      )}
      {segment === "needs_choice" && rows.length > 0 && (
        <div>
          <Button
            variant="tertiary"
            size="small"
            disabled={accepting}
            onClick={onAccept}
          >
            Accept Suggested Matches
          </Button>
        </div>
      )}
      {segment === "matched" && rows.length > 0 && (unticking || canTick) && (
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
      ) : list.isError ? (
        <Note variant="error" size="small">
          Could not load the plan.
        </Note>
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
                      checked={willAdopt(r)}
                      disabled={takeable(r).length === 0}
                      onChange={(ticked) => {
                        const files = takeable(r);
                        patch.mutate({
                          id: r.id,
                          patch: {
                            ticked,
                            // A row whose files are all unticked, such as a replacement, takes them with its own tick.
                            ...(ticked &&
                              !files.some((f) => f.ticked) && {
                                files: files.map((f) => ({
                                  path: f.path,
                                  ticked: true,
                                })),
                              }),
                          },
                        });
                      }}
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
                  <Entity.Content fill title={name}>
                    <div className="text-sm break-words text-muted-foreground">
                      {about(r, slots)}
                    </div>
                    <div className="text-xs break-all text-muted-foreground">
                      {folderOf(r)}
                    </div>
                  </Entity.Content>
                </Entity>
              );
            if (r.status === "needs_choice" || r.skip_reason === "not_on_tvdb")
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
                      r.status === "skipped"
                        ? skipText.not_on_tvdb
                        : r.candidates.length === 0
                          ? "No match found"
                          : `${r.candidates.length} possible ${r.candidates.length === 1 ? "match" : "matches"}`
                    }
                  />
                </Entity>
              );
            return (
              <Entity key={r.id}>
                <Entity.Content fill>
                  <div className="text-sm font-medium break-all">{name}</div>
                  <div className="text-sm text-muted-foreground">
                    {skipText[r.skip_reason ?? ""] ?? r.skip_reason}
                  </div>
                </Entity.Content>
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
