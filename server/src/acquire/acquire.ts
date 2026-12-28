// Getting Releases for what is Wanted. What other pieces call is here.
import type { Store } from '../db/store.ts'
import type { Downloads } from '../downloads/downloads.ts'
import type { History } from '../history/history.ts'
import { withTrigger } from '../history/trigger.ts'
import type { Indexers } from '../indexers/indexers.ts'
import type { Loop } from '../jobs/runner.ts'
import { createDue } from '../library/due.ts'
import type { Profiles, Resolution } from '../profiles/service.ts'
import { createBlocklist } from './blocklist.ts'
import { createCooldown } from './cooldown.ts'
import { createFacts } from './facts.ts'
import { createGather } from './gather.ts'
import { createSender, ReleaseExpired } from './grab.ts'
import type { Scope } from './episodes.ts'
import { createImporting, type Retry } from './importing.ts'
import { createOffers } from './offers.ts'
import { createBlocked, createCache } from './releases.ts'
import { createRss } from './rss.ts'
import { createSearch } from './search.ts'
import { createSubjects } from './subject.ts'
import { createSweep } from './sweep.ts'
import { createTracking, type Tracked } from './track.ts'
import { createPlaceholders } from './unlisted.ts'

export interface AcquireDeps {
  store: Store
  history: History
  downloads: Pick<Downloads, 'add' | 'list' | 'remove'>
  indexers: Indexers
  profiles: Profiles
  library: { addPlaceholders(titleId: number, places: { season: number; number: number }[]): void; markReleaseSeen(titleId: number): void }
  grabsPaused?: () => boolean
  now?: () => number
}

export function createAcquire({ store, history, downloads, indexers, profiles, library, grabsPaused = () => false, now = Date.now }: AcquireDeps) {
  const { db } = store
  const blocklist = createBlocklist({ store, history, now })
  const cooldown = createCooldown({ store, now })
  const cache = createCache(now)
  const blocked = createBlocked(store)
  const subjectOf = createSubjects({ store, profiles, now })
  const send = createSender({ store, history, indexers, downloads, cache, blocked, now })
  const offers = createOffers({ store, history, profiles, subjectOf, send, blocked, now })
  const searches = createSearch({
    store,
    indexers,
    gather: createGather({ indexers, cache, blocked, markReleaseSeen: library.markReleaseSeen, now }),
    send,
    noteOffers: offers.note,
    recordFacts: createFacts({ store, enabledIndexers: indexers.enabledCount, now }),
    cache,
    placeholders: createPlaceholders({ library, history }),
    subjectOf,
    blocked,
    grabsPaused,
    now,
  })

  /** Retries running, so that shutting down can wait for them. */
  const running = new Set<Promise<unknown>>()
  const stopped = new AbortController()

  /** The season or episodes a Grab was for; all of the Title for a Movie. */
  function scopeOf(grabId: number): Scope {
    const rows = db.query<{ id: number; season: number }, [number]>('SELECT e.id, e.season FROM grab_episodes ge JOIN episodes e ON e.id = ge.episode_id WHERE ge.grab_id = ?').all(grabId)
    if (!rows.length) return {}
    const [season, other] = new Set(rows.map((r) => r.season))
    return { episodeIds: rows.map((r) => r.id), season: other === undefined ? season : undefined }
  }

  /** Takes the next best Release from what the last search saw. One that finds nothing leaves the Version Wanted. */
  const retry: Retry = ({ id, titleId, versionId, upgrade }, why) => {
    const scope = scopeOf(id)
    const run = withTrigger({ kind: 'retry', actor: null, via: null }, () => searches.search(titleId, [versionId], { scope, fromCache: true, upgrade, why, how: { signal: stopped.signal } }))
      .then((out) => {
        for (const error of out.errors) console.warn(`acquire: retry of Version ${versionId}: ${error}`)
      })
      .catch((error) => {
        if (!stopped.signal.aborted) console.warn(`acquire: retry of Version ${versionId}: ${error}`)
      })
      .finally(() => running.delete(run))
    running.add(run)
  }
  const importing = createImporting({ store, history, downloads, blocklist, cooldown, retry, now })

  const grab = (id: number) => db.query<Tracked, [number]>('SELECT * FROM grabs WHERE id = ?').get(id)

  /** Puts the Release of a Grab on the Blocklist; false for a Grab there is none of. */
  function blockGrab(grabId: number, reason: string): boolean {
    const g = grab(grabId)
    if (!g) return false
    blocklist.block({
      releaseName: g.release_name,
      indexerId: g.indexer_id,
      guid: g.release_guid,
      publishedAt: g.published_at,
      size: g.size,
      reason,
      titleId: g.title_id ?? undefined,
      versionId: g.version_id ?? undefined,
      grabId: g.id,
    })
    return true
  }

  const tracking = createTracking({
    store,
    history,
    downloads,
    blockGrab,
    retry: (g, why) => {
      if (g.title_id === null || g.version_id === null) return
      // A canceled Release that was blocklisted waits like a rejected one; a failed download does not.
      if (g.state !== 'failed' && why.includes('canceled') && !cooldown.note(g.version_id)) return
      retry({ id: g.id, titleId: g.title_id, versionId: g.version_id, upgrade: g.is_upgrade === 1 }, why)
    },
    now,
  })

  const syncRss = createRss({ store, indexers, searches, cache, subjectOf, noteOffers: offers.note, blocked, markReleaseSeen: library.markReleaseSeen, grabsPaused, now })
  const schedule = createDue({ store, profiles, now })
  const sweep = createSweep({ schedule, search: searches.search, indexers, history, now })

  const loops: Loop[] = [
    {
      name: 'downloads',
      run: (pass) => tracking.poll(pass.signal),
      everyMs: 5 * 60_000,
      busyEveryMs: 10_000,
      busy: tracking.downloading,
    },
    {
      name: 'rss',
      async run(pass) {
        const out = await syncRss(pass.signal)
        for (const f of out.failures) console.warn(`acquire: the RSS feed of ${f.indexerName} could not be read: ${f.message}`)
        if (out.errors.length) throw new AggregateError(out.errors, out.errors.map(String).join('; '))
      },
      everyMs: 15 * 60_000,
      runnable: true,
      trigger: { kind: 'rss', actor: null, via: 'rss' },
    },
    { name: 'search', run: (pass) => sweep(pass.signal), everyMs: 5 * 60_000, runnable: true, trigger: { kind: 'sweep', actor: null, via: 'search' } },
  ]

  /** A Title's HD or UHD Version, or null when it has none. */
  const versionOf = (titleId: number, resolution: Resolution) =>
    db
      .query<{ titleId: number; resolution: Resolution; versionId: number }, [number, string]>(
        'SELECT title_id AS titleId, resolution, id AS versionId FROM versions WHERE title_id = ? AND resolution = ?',
      )
      .get(titleId, resolution)

  /** Search now: the automatic search for one Version, started by hand and run in the background. */
  function searchNow(versionId: number, titleId: number, scope: Scope, upgrade: boolean): void {
    // Not a sweep, so the 80 % budget stop does not apply. The Log names whoever asked.
    const run = searches
      .search(titleId, [versionId], { scope, upgrade, why: 'by hand: Search now', how: { manual: true, signal: stopped.signal } })
      .then((out) => {
        const grabbed = out.grabbed.length
        const nothing = upgrade ? (out.asked ? 'no better Release found' : 'nothing to upgrade') : 'nothing to grab'
        const failed = out.errors.length ? `; ${out.errors.length} could not be sent: ${out.errors[0]}` : ''
        history.record({
          kind: 'search',
          titleId,
          versionId,
          message: `Searched by hand: ${grabbed ? `grabbed ${grabbed} Release${grabbed > 1 ? 's' : ''}` : nothing}${grabsPaused() && !grabbed ? ' while Grabs are paused' : ''}${failed}`,
          reason: 'by hand: Search now',
        })
      })
      .catch((error) => {
        if (!stopped.signal.aborted) console.warn(`acquire: Search now for Version ${versionId}: ${error}`)
      })
      .finally(() => running.delete(run))
    running.add(run)
  }

  /** Puts a Release a search listed on the Blocklist. */
  function blockRelease(versionId: number, releaseId: string, reason: string): void {
    const version = db.query<{ titleId: number }, [number]>('SELECT title_id AS titleId FROM versions WHERE id = ?').get(versionId)
    const entry = cache.get(releaseId)
    if (!version || entry?.titleId !== version.titleId) throw new ReleaseExpired()
    const r = entry.release
    blocklist.block({ releaseName: r.title, indexerId: r.indexerId, guid: r.guid, publishedAt: r.publishDate, size: r.size, reason, titleId: version.titleId, versionId })
  }

  /** Cancels what searching runs in the background and waits for it. */
  async function stop(): Promise<void> {
    stopped.abort()
    await Promise.all(running)
  }

  /** Scoring changed: what searches saw was judged by the old rules. */
  const rescored = () => cache.clear()

  return {
    ...importing,
    blocklist,
    blockGrab,
    search: searches.search,
    releases: searches.releases,
    grab: searches.grab,
    active: tracking.active,
    cancel: tracking.cancel,
    cancelDownloads: tracking.cancelDownloads,
    stalled: tracking.stalled,
    retryImport: tracking.retryImport,
    discard: tracking.discard,
    versionOf,
    searchNow,
    offers,
    blockRelease,
    searchWanted: schedule.searchWanted,
    searchedSince: schedule.searchedSince,
    loops,
    rescored,
    stop,
  }
}

export type Acquire = ReturnType<typeof createAcquire>
