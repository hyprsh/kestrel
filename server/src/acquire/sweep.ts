// The sweep: searches what is due, new Versions first, then what is missing, then a few Upgrades.
import type { History } from '../history/history.ts'
import type { Indexers } from '../indexers/indexers.ts'
import type { Due, Schedule } from '../library/due.ts'
import type { Outcome, Search } from './search.ts'

/** Keeps the Upgrade sweep from searching a whole library in one pass; the rest follow on later passes. */
const upgradesPerPass = 5

export interface SweepDeps {
  schedule: Schedule
  search: Search['search']
  indexers: Pick<Indexers, 'canSweep'>
  history: History
  now: () => number
}

export function createSweep({ schedule, search, indexers, history, now }: SweepDeps) {
  /** The Log's line for each Version the indexers were asked about. */
  function note(titleId: number, out: Outcome, upgrade: boolean, why: string): void {
    for (const versionId of out.searched) {
      const grabbed = out.grabbed.filter((g) => g.versionId === versionId).length
      const failed = out.failures.length
      history.record({
        kind: 'search',
        titleId,
        versionId,
        message: `${upgrade ? 'Searched for Upgrades' : 'Searched'}: ${grabbed ? `grabbed ${grabbed} Release${grabbed > 1 ? 's' : ''}` : 'nothing to grab'}${failed ? `; ${failed} indexer(s) did not answer` : ''}`,
        reason: why,
      })
    }
  }

  async function searchDue(due: Due[], upgrade: boolean, signal?: AbortSignal): Promise<void> {
    for (const [titleId, own] of Map.groupBy(due, (d) => d.titleId)) {
      signal?.throwIfAborted()
      const fresh = own.every((d) => d.fresh)
      // Asked before every Title, so that the budget stop leaves the rest due.
      if (!fresh && !indexers.canSweep()) return
      const why = upgrade ? 'due: its next Upgrade search came' : fresh ? 'new: the first search of a Version just added' : 'due: its next search time came'
      const at = now()
      try {
        const out = await search(
          titleId,
          own.map((d) => d.versionId),
          // The search on add is not a sweep, so the 80 % budget stop does not apply to it.
          { upgrade, why, how: { sweep: !fresh, signal } },
        )
        for (const error of out.errors) console.warn(`acquire: a Grab for Title ${titleId} could not be sent: ${error}`)
        if (out.asked) note(titleId, out, upgrade, why)
        const failed = out.errors.length > 0 || out.failures.length > 0
        for (const versionId of out.searched) {
          if (upgrade) schedule.searchedUpgrade(versionId, at, failed)
          else schedule.searchedMissing(versionId, titleId, at, failed)
        }
      } catch (error) {
        signal?.throwIfAborted()
        console.warn(`acquire: the search for Title ${titleId} failed: ${error}`)
        // Backs off, so that a Title whose search breaks is not tried every pass.
        for (const d of own) {
          if (upgrade) schedule.searchedUpgrade(d.versionId, at, true)
          else schedule.searchedMissing(d.versionId, titleId, at, true)
        }
      }
    }
  }

  /** One pass. A searched Version moves its next search out, so a second pass finds nothing to do. */
  return async function sweep(signal?: AbortSignal): Promise<void> {
    const missing = schedule.missing()
    await searchDue(
      missing.filter((d) => d.fresh),
      false,
      signal,
    )
    // Where no indexer may be asked, what is due stays due.
    if (!indexers.canSweep()) return
    await searchDue(
      missing.filter((d) => !d.fresh),
      false,
      signal,
    )
    await searchDue(schedule.upgrades(upgradesPerPass), true, signal)
  }
}
