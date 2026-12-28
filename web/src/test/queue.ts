import { cancelGrab, listQueue } from '@contract/acquire.ts'
import type { Reply } from '@contract/route.ts'
import type { QueueItem } from '../api/queue'
import { expandCodes } from '../library/cellDetail'
import { server } from './server'
import { on } from './v2'

export type { QueueItem }

/** An active Grab of the Movie Paddington (Title 5), three quarters downloaded. */
export const queueItem = (over: Partial<QueueItem> = {}): QueueItem => ({
  grab_id: 1,
  title_id: 5,
  has_poster: false,
  version_id: 11,
  title: 'Paddington',
  year: 2014,
  kind: 'movie',
  slot: 'hd',
  episodes: [],
  episode_ids: [],
  release_name: 'Paddington.2014.1080p.BluRay.x264-GRP',
  indexer: 'NZBgeek',
  size: 8000,
  score: 1450,
  phase: 'downloading',
  phase_since: '2026-10-18T09:30:00Z',
  grabbed_at: '2026-10-18T09:00:00Z',
  bytes_total: 8000,
  bytes_left: 2000,
  bytes_per_second: 0,
  eta: 125,
  is_upgrade: false,
  score_delta: null,
  stuck: null,
  ...over,
})

type Raw = Reply<typeof listQueue>['items'][number]

/** The server's shape of a fixture item, which the tests write flat, as the screens read it. */
export const rawQueueItem = ({ grab_id, slot, episodes, episode_ids, eta, ...i }: QueueItem): Raw => {
  const { phase, phase_since, bytes_total, bytes_left, bytes_per_second, stuck, ...grab } = i
  return {
    grab: {
      ...grab,
      id: grab_id,
      resolution: slot,
      episodes: expandCodes(episodes).map((code, n) => {
        const [, season, episode] = /S(\d+)E(\d+)/.exec(code)!
        return { id: episode_ids[n] ?? n + 1, season: Number(season), episode: Number(episode) }
      }),
      state: phase === 'importing' ? 'importing' : 'downloading',
      failure: null,
      failure_message: null,
      overridden: false,
      updated_at: grab.grabbed_at,
    },
    phase,
    phase_since,
    bytes_total,
    bytes_left,
    bytes_per_second: bytes_per_second ?? 0,
    eta: eta === null ? null : new Date(Date.now() + eta * 1000).toISOString(),
    stuck,
  }
}

/** GET /queue serving `items`, and POST /grabs/{id}/cancel taking a Grab off it and recording the request. */
export function fakeQueue(items: QueueItem[]) {
  const state = { items, cancels: [] as { id: string; body: unknown }[] }
  server.use(
    on(listQueue, ({ response }) => response(200).json({ items: state.items.map(rawQueueItem), stalled: [] })),
    on(cancelGrab, async ({ params, request, response }) => {
      state.cancels.push({ id: String(params.id), body: await request.clone().json() })
      state.items = state.items.filter((i) => String(i.grab_id) !== String(params.id))
      return response(204).empty()
    }),
  )
  return state
}
