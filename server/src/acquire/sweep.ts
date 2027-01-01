// The sweep: searches what is due, new Versions first, then what is missing, then a few Upgrades.
import type { History } from "../history/history.ts";
import { withTrigger } from "../history/trigger.ts";
import type { Indexers } from "../indexers/indexers.ts";
import type { Due, Schedule } from "../library/due.ts";
import { searchEnd } from "./facts.ts";
import type { Outcome, Progress, Search, SearchOptions } from "./search.ts";
import type { SearchLog } from "./searchlog.ts";
import { createSkips } from "./skips.ts";

/** Keeps the Upgrade sweep from searching a whole library in one pass; the rest follow on later passes. */
export const upgradesPerPass = 5;

/** How long the Releases of a running search gather before the status is said to have moved. */
const progressEveryMs = 500;

/** The pass running now, through the Versions it found due and then its Upgrade searches. */
export interface SweepPass {
  startedAt: number;
  /** The Wanted Versions it has got through, of `total`. */
  done: number;
  total: number;
  current:
    | (ReturnType<SweepDeps["describe"]> & {
        resolution: "hd" | "uhd" | null;
        /** Null unless all it looks for is in one season. */
        season: number | null;
        /** The episode's number, when it looks for just one. */
        episode: number | null;
        /** How many episodes it looks for; 0 for a Movie. */
        episodes: number;
        /** The Releases this search has seen so far. */
        releases: number;
      })
    | null;
  /** The Releases of every search so far, those of the running one included as they come in. */
  releasesSeen: number;
  grabbed: number;
  upgradesDone: number;
  upgradesTotal: number;
}

export interface LastPass {
  finishedAt: number;
  searched: number;
  grabbed: number;
  releasesSeen: number;
  upgrades: number;
  durationMs: number;
}

export interface SweepDeps {
  schedule: Pick<
    Schedule,
    "missing" | "upgrades" | "searchedMissing" | "searchedUpgrade"
  >;
  search: Search["search"];
  /** Searches for the Albums that are due. */
  albums?: (signal?: AbortSignal) => Promise<void>;
  indexers: Pick<Indexers, "canSweep" | "enabledCount" | "sweepBlock">;
  logSearch: SearchLog;
  history: Pick<History, "record">;
  /** The Pause Grabs switch. */
  grabsPaused: () => boolean;
  /** What the status shows of the Title being searched. */
  describe: (titleId: number) => {
    title_id: number;
    title: string;
    has_poster: boolean;
  };
  resolutionOf: (versionId: number) => "hd" | "uhd" | null;
  /** Told when the status moved. */
  changed: () => void;
  now: () => number;
}

/** The episodes a search looks for, once each however many Versions want them. Specials are never asked for in a pass. */
function episodesOf(wanted: Progress["wanted"]) {
  const units = new Map(
    wanted
      .flatMap((v) => v.units)
      .filter((u) => u.season !== 0)
      .map((u) => [`${u.season}:${u.episode}`, u]),
  );
  const [first] = units.values();
  const oneSeason =
    first && [...units.values()].every((u) => u.season === first.season);
  return {
    season: oneSeason ? first.season : null,
    episode: first && units.size === 1 ? first.episode : null,
    episodes: units.size,
  };
}

export function createSweep({
  schedule,
  search,
  albums,
  indexers,
  logSearch,
  history,
  grabsPaused,
  describe,
  resolutionOf,
  changed,
  now,
}: SweepDeps) {
  const skips = createSkips({
    history,
    nameOf: (titleId) => describe(titleId).title,
    now,
  });
  /** Whether a sweep's search got an answer in this pass. */
  let answered = false;
  // What the last pass found due and has not searched yet; `missing` holds each Version's Wanted episodes.
  let missingDue = new Map<number, number>();
  let upgradeDue = new Set<number>();
  let pass: SweepPass | null = null;
  let last: LastPass | null = null;
  let searched = 0;
  let upgraded = 0;
  let moving: Timer | undefined;

  /** Says the status moved, once for all the answers that come in a short while. */
  const changedSoon = () => {
    moving ??= setTimeout(() => {
      moving = undefined;
      changed();
    }, progressEveryMs);
  };

  /** The Log's line for each Version the indexers were asked about. */
  function note(
    titleId: number,
    own: Due[],
    out: Outcome,
    upgrade: boolean,
    why: string,
  ): void {
    for (const versionId of out.searched) {
      // Only the Title's other Version had something to look for.
      const resolution = resolutionOf(versionId);
      if (!out.wanted.some((v) => v.resolution === resolution)) continue;
      const grabbed = out.grabbed.filter(
        (g) => g.versionId === versionId,
      ).length;
      const failed = out.failures.length;
      const asked = own.find((d) => d.versionId === versionId)?.asked;
      const line: Parameters<SearchLog>[0] = {
        said: upgrade ? "Searched for Upgrades" : "Searched",
        titleId,
        versionId,
        why: asked?.why ?? why,
        tail: `${grabbed ? `grabbed ${grabbed} Release${grabbed > 1 ? "s" : ""}` : "nothing to grab"}${failed ? `; ${failed} indexer(s) did not answer` : ""}`,
        releases: out.entries.length,
        grabbed,
        heldBack: out.heldBack.includes(versionId),
        result: searchEnd(versionId, out, indexers.enabledCount()),
      };
      if (asked) withTrigger(asked.trigger, () => logSearch(line));
      else logSearch(line);
    }
  }

  async function searchDue(
    due: Due[],
    upgrade: boolean,
    signal?: AbortSignal,
  ): Promise<void> {
    const titles = [...Map.groupBy(due, (d) => d.titleId)];
    for (const [i, [titleId, own]] of titles.entries()) {
      signal?.throwIfAborted();
      const fresh = own.every((d) => d.fresh);
      // Asked before every Title, so that the budget stop leaves the rest due.
      if (!fresh && !indexers.canSweep()) {
        const left = titles.slice(i).flatMap(([, own]) => own);
        skips.blocked(left, indexers.sweepBlock());
        return;
      }
      const why = upgrade
        ? "due: its next Upgrade search came"
        : fresh
          ? "new: the first search of a Version just added"
          : "due: its next search time came";
      // A Grab it makes names who asked only if that one asked for all it searches for.
      const { asked } = own[0]!;
      const shared = own.every((d) => d.asked?.trigger === asked?.trigger)
        ? asked
        : undefined;
      // The search on add asks all the same, and is refused where every indexer is paused or backing off.
      const block =
        fresh && !indexers.canSweep() ? indexers.sweepBlock() : null;
      const at = now();
      const [season, other] = new Set(own.flatMap((d) => d.seasons ?? []));
      const current: NonNullable<SweepPass["current"]> = {
        ...describe(titleId),
        resolution: own.length === 1 ? resolutionOf(own[0]!.versionId) : null,
        season: other === undefined ? (season ?? null) : null,
        episode: null,
        episodes: 0,
        releases: 0,
      };
      if (pass) pass.current = current;
      /** The search has seen `releases` in all: the pass's total grows by what is new, so nothing is added twice. */
      const saw = (releases: number) => {
        if (pass?.current !== current) return;
        pass.releasesSeen += releases - current.releases;
        current.releases = releases;
      };
      changed();
      try {
        const options: SearchOptions = {
          upgrade,
          why: shared?.why ?? why,
          // The search on add is not a sweep, so the 80 % budget stop does not apply to it.
          how: { sweep: !fresh, signal },
          progress({ wanted, releases }) {
            Object.assign(current, episodesOf(wanted));
            saw(releases);
            // An indexer may still answer after its search broke off.
            if (pass?.current === current) changedSoon();
          },
        };
        const ask = () =>
          search(
            titleId,
            own.map((d) => d.versionId),
            options,
          );
        const out = await (shared ? withTrigger(shared.trigger, ask) : ask());
        for (const error of out.errors)
          console.warn(
            `acquire: a Grab for Title ${titleId} could not be sent: ${error}`,
          );
        if (block?.all && !out.entries.length)
          skips.blocked(
            own.filter((d) => !out.covered.includes(d.versionId)),
            block,
          );
        else if (out.asked) note(titleId, own, out, upgrade, why);
        const those = (ids: number[]) =>
          own.filter((d) => ids.includes(d.versionId));
        skips.add("active_grab", those(out.covered));
        skips.add("pause_grabs", those(out.heldBack));
        if (
          !fresh &&
          out.queried &&
          (out.entries.length || !out.failures.length)
        )
          answered = true;
        const failed = out.errors.length > 0 || out.failures.length > 0;
        saw(out.entries.length);
        if (pass) pass.grabbed += out.grabbed.length;
        for (const versionId of out.searched) {
          if (upgrade) upgraded += upgradeDue.delete(versionId) ? 1 : 0;
          else searched += missingDue.delete(versionId) ? 1 : 0;
        }
        for (const versionId of out.searched) {
          if (upgrade) schedule.searchedUpgrade(versionId, at, failed);
          else schedule.searchedMissing(versionId, titleId, at, failed);
        }
      } catch (error) {
        signal?.throwIfAborted();
        console.warn(
          `acquire: the search for Title ${titleId} failed: ${error}`,
        );
        // Backs off, so that a Title whose search breaks is not tried every pass.
        for (const d of own) {
          if (upgrade) upgradeDue.delete(d.versionId);
          else missingDue.delete(d.versionId);
          if (upgrade) schedule.searchedUpgrade(d.versionId, at, true);
          else schedule.searchedMissing(d.versionId, titleId, at, true);
        }
      }
      if (pass) {
        pass.current = null;
        if (upgrade) pass.upgradesDone += own.length;
        else pass.done += own.length;
      }
      changed();
    }
  }

  /** One pass. A searched Version moves its next search out, so a second pass finds nothing to do. */
  async function run(signal?: AbortSignal): Promise<void> {
    const startedAt = now();
    const missing = schedule.missing();
    missingDue = new Map(missing.map((d) => [d.versionId, d.episodes ?? 0]));
    pass = {
      startedAt,
      done: 0,
      total: missing.length,
      current: null,
      releasesSeen: 0,
      grabbed: 0,
      upgradesDone: 0,
      upgradesTotal: 0,
    };
    searched = upgraded = 0;
    answered = false;
    if (!grabsPaused()) skips.over("pause_grabs");
    const due = new Set(missingDue.keys());
    changed();
    try {
      await searchDue(
        missing.filter((d) => d.fresh),
        false,
        signal,
      );
      // Where no indexer may be asked, what is due stays due.
      const waiting = missing.filter((d) => !d.fresh);
      if (indexers.canSweep()) await searchDue(waiting, false, signal);
      else skips.blocked(waiting, indexers.sweepBlock());
      await albums?.(signal);
      // All of them, to count what waits; the pass searches the first few. Read after the searches above, which take time.
      const upgrades = schedule.upgrades(Number.MAX_SAFE_INTEGER);
      upgradeDue = new Set(upgrades.map((d) => d.versionId));
      for (const id of upgradeDue) due.add(id);
      const next = upgrades.slice(0, upgradesPerPass);
      if (!indexers.canSweep()) {
        skips.blocked(next, indexers.sweepBlock());
        return;
      }
      pass.upgradesTotal = next.length;
      await searchDue(next, true, signal);
    } finally {
      if (!signal?.aborted) skips.flush(due, answered);
      const finishedAt = now();
      last = {
        finishedAt,
        searched,
        grabbed: pass.grabbed,
        releasesSeen: pass.releasesSeen,
        upgrades: upgraded,
        durationMs: finishedAt - startedAt,
      };
      pass = null;
      clearTimeout(moving);
      moving = undefined;
      changed();
    }
  }

  const status = () => ({
    due: {
      versions: missingDue.size,
      episodes: [...missingDue.values()].reduce((a, b) => a + b, 0),
      upgrades: upgradeDue.size,
    },
    pass: pass && { ...pass },
    last,
  });

  return { run, status };
}
