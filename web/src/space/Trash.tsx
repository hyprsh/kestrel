// What Free up space deleted and a person can still put back. The files take up their space until they are gone, and
// the screen says so.
import { useState } from "react";
import {
  useDeleteTrash,
  useUndoTrash,
  type Freed,
  type TrashEntry,
} from "../api/space";
import { Button } from "../components/Button";
import { DestructiveActionModal } from "../components/DestructiveActionModal";
import { Entity } from "../components/Entity";
import { ShowMore } from "../components/ShowMore";
import { bytesText } from "../format";
import { slotNames } from "../library/slots";
import { useReport } from "../toasts";

export const nameOf = (p: {
  title: string;
  year: number | null;
  season: number | null;
  copy: "hd" | "uhd" | null;
}) =>
  `${p.title}${p.year ? ` (${p.year})` : ""}${p.season ? `, season ${p.season}` : ""}${p.copy ? `, ${slotNames.name(p.copy)} Version` : ""}`;

export const day = (instant: string) =>
  new Date(instant).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

export const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

/** How many rows are shown until the rest is asked for. */
const few = 5;

export function Trash({
  entries,
  size,
  onDeleted,
}: {
  entries: TrashEntry[];
  /** What deleting all of them frees. */
  size: number;
  onDeleted: (result: Freed) => void;
}) {
  const report = useReport();
  const undo = useUndoTrash();
  const remove = useDeleteTrash();
  const [all, setAll] = useState(false);
  // What was asked to go, as it was listed then: what comes in later was not confirmed.
  const [going, setGoing] = useState<TrashEntry[]>([]);
  const [frees, setFrees] = useState(0);
  const [open, setOpen] = useState(false);
  const ask = (chosen: TrashEntry[], bytes: number) => {
    remove.reset();
    setGoing(chosen);
    setFrees(bytes);
    setOpen(true);
  };

  const reachable = entries.filter((e) => e.reachable);

  return (
    <>
      {entries.length > 0 && (
        <section aria-label="Trash" className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-muted-foreground">Trash</h2>
            <Button
              variant="tertiary"
              size="small"
              disabled={!reachable.length}
              onClick={() => ask(reachable, size)}
            >
              Delete All Now
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            These files still take up their space. Deleting them for good frees{" "}
            {bytesText(size)}, on the days shown or when you delete them now.
          </p>
          <Entity.List aria-label="In the trash">
            {entries.slice(0, all ? undefined : few).map((e) => (
              <Entity
                key={e.id}
                // On a phone the buttons go below, so that the season and the day can be read.
                className="max-sm:flex-col max-sm:items-stretch max-sm:gap-1"
                rightClassName="max-sm:justify-end"
                right={
                  <>
                    <Button
                      variant="tertiary"
                      size="small"
                      aria-label={`Undo deleting ${nameOf(e)}`}
                      disabled={undo.isPending}
                      onClick={() =>
                        void report(undo.mutateAsync(e.id), {
                          done: ({ missing, unlisted }) =>
                            `${nameOf(e)} is back in the Library${missing.length ? `, without ${missing.join(", ")}: no longer in the trash` : ""}${unlisted.length ? `. ${unlisted.join(", ")}: on the disk but not in the Library, since TheTVDB gave the episode's place to another` : ""}`,
                          warn: ({ missing, unlisted }) =>
                            missing.length + unlisted.length > 0,
                          failed: `Could not put ${nameOf(e)} back`,
                        })
                      }
                    >
                      Undo
                    </Button>
                    <Button
                      variant="tertiary"
                      size="small"
                      aria-label={`Delete ${nameOf(e)} now`}
                      disabled={!e.reachable}
                      onClick={() => ask([e], e.size)}
                    >
                      Delete Now
                    </Button>
                  </>
                }
              >
                <Entity.Content
                  fill
                  title={nameOf(e)}
                  description={
                    <>
                      {bytesText(e.size)}
                      <br />
                      {e.reachable
                        ? `deleted for good on ${day(e.expires_at)}`
                        : "its disk cannot be reached or an Undo was cut short, so it stays"}
                    </>
                  }
                />
              </Entity>
            ))}
          </Entity.List>
          {entries.length > few && (
            <ShowMore
              expanded={all}
              moreLabel={`Show All ${entries.length}`}
              lessLabel="Show Less"
              onClick={() => setAll(!all)}
            />
          )}
        </section>
      )}
      <DestructiveActionModal
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={() =>
          remove.mutate(
            going.map((e) => e.id),
            {
              onSuccess: (result) => {
                onDeleted(result);
                setOpen(false);
              },
            },
          )
        }
        title="Delete for Good"
        description={`Delete ${going.length === 1 ? nameOf(going[0]!) : items(going.length)} from the trash and free ${bytesText(frees)}.`}
        irreversibleDescription="These files are gone at once and cannot be put back."
        confirmLabel="Delete for Good"
        loading={remove.isPending}
        error={remove.error?.message ?? null}
      />
    </>
  );
}
