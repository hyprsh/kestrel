// Keeps Titles' metadata current: every day those a provider reports changed, and any not refreshed for 30 days.
import { withTrigger } from '../history/trigger.ts'
import type { History } from '../history/history.ts'
import type { Loop, Pass } from '../jobs/runner.ts'
import { MetadataError } from '../metadata/error.ts'
import type { Posters } from '../metadata/posters.ts'
import type { TmdbProvider } from '../metadata/tmdb.ts'
import { seriesIn, type TvdbProvider } from '../metadata/tvdb.ts'
import type { Profiles } from '../profiles/service.ts'
import type { Documents } from '../settings/documents.ts'
import type { Library } from './service.ts'

const hour = 60 * 60 * 1000
const day = 24 * hour
/** How stale a Title may get before it is refreshed whether or not a change is reported (TMDB's terms: under six months). */
const fullRefreshAfter = 30 * day
/** How far back TMDB's changes feed reaches. */
const changesWindow = 14 * day
/** How many Titles refresh at once. */
const workers = 2
/** The settings key holding when the last daily pass ran. */
const lastRunKey = 'metadata_refresh'

export interface RefresherDeps {
  library: Library
  tmdb: Pick<TmdbProvider, 'movie' | 'series' | 'changes'>
  tvdb: TvdbProvider
  posters: Posters
  history: History
  profiles: Profiles
  documents: Documents
  now?: () => number
}

type Ref = ReturnType<Library['refreshable']>[number]

export function createRefresher({ library, tmdb, tvdb, posters, history, profiles, documents, now = Date.now }: RefresherDeps) {
  const stopping = new AbortController()
  const running = new Set<Promise<void>>()
  const waiting: number[] = []

  /** Refreshes one Title. A frozen one, and one the provider no longer has, keeps what is stored. */
  async function one({ id, kind, tmdbId, tvdbId }: Ref, signal: AbortSignal): Promise<void> {
    let written: boolean
    try {
      if (kind === 'movie') {
        written = library.refreshMovie(id, await tmdb.movie(tmdbId, signal))
      } else {
        const details = await tmdb.series(tmdbId, signal)
        written = library.refreshSeries(id, details, await seriesIn(tvdb, tvdbId!, profiles.primaryLanguage(), signal))
      }
    } catch (error) {
      if (!(error instanceof MetadataError) || error.code !== 'not_found') throw error
      console.warn(`title ${id} is gone upstream: ${error.message}`)
      return
    }
    if (!written) return
    const { title } = library.detail(id)
    history.record({ kind: 'title_refreshed', titleId: id, message: `Refreshed "${title}" from the metadata providers`, reason: 'its metadata was refreshed' })
  }

  const attempt = (ref: Ref, signal: AbortSignal) =>
    one(ref, signal).catch((error) => {
      if (!signal.aborted) console.warn(`refreshing title ${ref.id} failed:`, error instanceof Error ? error.message : error)
    })

  function drain(): void {
    while (running.size < workers && waiting.length && !stopping.signal.aborted) {
      const id = waiting.shift()!
      const ref = library.refreshable().find((r) => r.id === id)
      if (!ref) continue
      const task: Promise<void> = withTrigger({ kind: 'job', actor: null, via: 'refresh' }, () => attempt(ref, stopping.signal)).finally(() => {
        running.delete(task)
        drain()
      })
      running.add(task)
    }
  }

  async function daily(pass: Pass): Promise<void> {
    const started = now()
    const last = documents.get<number>(lastRunKey)
    if (last !== undefined && started - last < day) return
    await posters.sweep().catch((error) => console.warn('sweeping the poster cache failed:', error))

    const since = new Date(Math.max(last ?? 0, started - changesWindow))
    const titles = library.refreshable()
    // A feed that cannot be read fails the whole pass, which is tried again at the next hourly check.
    const has = (kind: Ref['kind']) => titles.some((t) => t.kind === kind)
    const movies = new Set(has('movie') ? await tmdb.changes('movie', since, pass.signal) : [])
    const series = new Set(has('series') ? await tmdb.changes('series', since, pass.signal) : [])
    const onTvdb = new Set(has('series') ? await tvdb.updates(since, pass.signal) : [])
    const due = titles.filter((t) => started - t.refreshedAt > fullRefreshAfter || (t.kind === 'movie' ? movies.has(t.tmdbId) : series.has(t.tmdbId) || onTvdb.has(t.tvdbId!)))

    let done = 0
    let next = 0
    await Promise.all(
      Array.from({ length: Math.min(workers, due.length) }, async () => {
        while (next < due.length && !pass.signal.aborted) {
          await attempt(due[next++]!, pass.signal)
          pass.progress(++done, due.length)
        }
      }),
    )
    if (!pass.signal.aborted) documents.put(lastRunKey, started)
  }

  const loop: Loop = { name: 'refresh', run: daily, everyMs: hour, runsEveryMs: day }

  return {
    loop,
    /** Refreshes a Title in the background. A frozen one is left alone. */
    enqueue(id: number): void {
      if (!waiting.includes(id)) waiting.push(id)
      drain()
    },
    /** Waits for what was enqueued. */
    async idle(): Promise<void> {
      while (running.size) await Promise.all(running)
    },
    /** Aborts what is in flight and waits for it. */
    async stop(): Promise<void> {
      stopping.abort()
      await Promise.all(running)
    },
  }
}

export type Refresher = ReturnType<typeof createRefresher>
