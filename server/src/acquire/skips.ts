// Searches that were due but did not run, or ran and could send nothing: one Log entry per reason and pass, never one
// per Title. A reason that lasts is told once a day.
import { type History, nameTitles } from "../history/history.ts";
import type { Due } from "../library/due.ts";

/** How often a reason that lasts is told again. */
const againAfterMs = 24 * 60 * 60_000;

/** Each reason, as a search did not run ("... did not run, as ...") or sent nothing. */
const reasons = {
  /** The 80 % stop alone holds every indexer back. */
  budget: [
    "did not run",
    "every indexer has used 80 % of its daily search budget",
  ],
  /** No indexer may be asked, and not only for the budget. */
  paused: [
    "did not run",
    "every indexer is paused, backing off or out of budget",
  ],
  active_grab: ["did not run", "a Grab is already on its way"],
  pause_grabs: ["sent nothing", "Grabs are paused"],
} as const;
export type SkipReason = keyof typeof reasons;

type Skipped = Map<number, { id: number; name: string }>;

export function createSkips({
  history,
  nameOf,
  now,
}: {
  history: Pick<History, "record">;
  nameOf: (titleId: number) => string;
  now: () => number;
}) {
  /** By reason, the Versions skipped since its last entry, and when that was. */
  const lasting = new Map<
    SkipReason,
    { toldAt: number | null; waiting: Skipped }
  >();
  /** The Versions told to wait for a Grab. They stay due until it ends, so each is told once. */
  let inFlight = new Set<number>();
  let indexers: string[] = [];
  let pass = new Map<SkipReason, Skipped>();

  function record(reason: SkipReason, skipped: Skipped): void {
    const [what, why] = reasons[reason];
    const titles = [
      ...new Map([...skipped.values()].map((t) => [t.id, t])).values(),
    ];
    const { text, data } = nameTitles(titles);
    const n = skipped.size;
    history.record({
      kind: "search_skipped",
      message: `${n} due search${n > 1 ? "es" : ""} ${what}, as ${why}: ${text}`,
      reason: why,
      data: {
        ...data,
        why: reason,
        searches: n,
        ...(reason === "budget" || reason === "paused" ? { indexers } : {}),
      },
    });
  }

  return {
    add(reason: SkipReason, due: Pick<Due, "titleId" | "versionId">[]): void {
      if (!due.length) return;
      const skipped: Skipped = pass.get(reason) ?? new Map();
      for (const { titleId, versionId } of due)
        skipped.set(versionId, { id: titleId, name: nameOf(titleId) });
      pass.set(reason, skipped);
    },

    /** `add` for searches no indexer could be asked for, whose names say what holds each. */
    blocked(
      due: Pick<Due, "titleId" | "versionId">[],
      by: { budget: boolean; names: string[] },
    ): void {
      indexers = by.names;
      this.add(by.budget ? "budget" : "paused", due);
    },

    /** The reason no longer holds: when it does again, that is told at once. */
    over(reason: SkipReason): void {
      lasting.delete(reason);
    },

    /**
     * Writes what the pass skipped. `due` holds every Version the pass found due; `answered` says that the indexers
     * answered one of its searches, which ends what held them back if nothing was left behind.
     */
    flush(due: Set<number>, answered: boolean): void {
      const skipped = pass;
      pass = new Map();
      if (answered && !skipped.has("budget") && !skipped.has("paused")) {
        lasting.delete("budget");
        lasting.delete("paused");
      }
      inFlight = new Set([...inFlight].filter((id) => due.has(id)));
      for (const [reason, versions] of skipped) {
        if (reason === "active_grab") {
          const fresh = new Map(
            [...versions].filter(([id]) => !inFlight.has(id)),
          );
          if (fresh.size) record(reason, fresh);
          for (const id of fresh.keys()) inFlight.add(id);
          continue;
        }
        const state = lasting.get(reason) ?? {
          toldAt: null,
          waiting: new Map(),
        };
        lasting.set(reason, state);
        // What no indexer could be asked for stays due, so each pass finds all of it. A search that sent nothing moves on.
        if (reason !== "pause_grabs") state.waiting = new Map();
        for (const [id, title] of versions) state.waiting.set(id, title);
        if (state.toldAt !== null && now() - state.toldAt < againAfterMs)
          continue;
        record(reason, state.waiting);
        lasting.set(reason, { toldAt: now(), waiting: new Map() });
      }
    },
  };
}
