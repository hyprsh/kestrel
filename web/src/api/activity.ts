// Activity's reads and actions beyond the queue: GET /grabs (stalled and finished Grabs, the finished ones a page at a time) and its summary,
// POST /grabs/{id}/retry-import and POST /grabs/{id}/discard, and the stream's `activity` frames.
import { queryOptions, skipToken, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client'
import { ApiError, usePluginInstances } from './queries'
import type { components } from './schema.gen'
import { getGrabSteps, unblock } from '@contract/acquire.ts'
import { call } from './v2'

export type GrabEntry = components['schemas']['GrabEntry']
type ActivitySnapshot = components['schemas']['ActivitySnapshot']

/**
 * The background work running now, as the stream's `activity` frames put it in the cache
 * (live/stream.ts). The stream sends one on connect and on every reconnect, so this reads no
 * GET /activity: until the first frame it is undefined.
 */
export function useActivity() {
  return useQuery<ActivitySnapshot>({ queryKey: ['activity'], queryFn: skipToken }).data
}

/** The most a page of Done and Failed Grabs holds; more load as the list is scrolled. */
const PAGE = 50

/**
 * What narrows the Grab history on the server: the filter's words, kinds, Slots and ids, the UTC days the Grabs finished on (`day`,
 * or the first and last of a range, `from` and `to`) and the indexers (ids) they came from.
 */
export type GrabsFilter = {
  q: string
  kind: string[] | null
  slot: string[] | null
  grab: number[] | null
  day: string[] | null
  from: string | null
  to: string | null
  indexer: number[] | null
}

function filterQuery(f: GrabsFilter) {
  return {
    ...(f.q.trim() && { q: f.q.trim() }),
    ...(f.kind && { kind: f.kind as components['schemas']['TitleKind'][] }),
    ...(f.slot && { slot: f.slot as components['schemas']['SlotId'][] }),
    ...(f.grab && { grab: f.grab }),
    ...(f.day && { day: f.day }),
    ...(f.from && { from: f.from }),
    ...(f.to && { to: f.to }),
    ...(f.indexer && { indexer: f.indexer }),
  }
}

/**
 * Imported and failed Grabs that pass `f`, newest first, a page at a time as far back as there are any.
 * `states` is the history stages shown; with none the query waits.
 */
export function useFinishedGrabs(f: GrabsFilter, states: readonly ('imported' | 'failed')[]) {
  return useInfiniteQuery({
    queryKey: ['grabs', 'finished', f, states],
    enabled: states.length > 0,
    initialPageParam: null as string | null,
    getNextPageParam: (last: components['schemas']['GrabList']) => last.next_cursor,
    queryFn: async ({ pageParam }) => {
      const query = { state: [...states], limit: PAGE, ...filterQuery(f), ...(pageParam && { cursor: pageParam }) }
      const { data, error } = await api.GET('/grabs', { params: { query } })
      if (!data) throw error
      return data
    },
  })
}

/** How many Done and Failed Grabs pass `f` over all the history, and when the oldest happened. */
export function useGrabsSummary(f: GrabsFilter) {
  return useQuery({
    queryKey: ['grabs', 'summary', f],
    queryFn: async () => {
      const { data, error } = await api.GET('/grabs/summary', { params: { query: filterQuery(f) } })
      if (!data) throw error
      return data
    },
  })
}

/** Imports that wait for the environment, newest Grab first. */
export function useStalledGrabs() {
  return useQuery({
    queryKey: ['grabs', 'stalled'],
    queryFn: async () => {
      const { data, error } = await api.GET('/grabs', { params: { query: { stalled: true, limit: PAGE } } })
      if (!data) throw error
      return data.items
    },
  })
}

function problemOf(error: unknown, status: number, fallback: string) {
  const p = error as { code?: string; detail?: string } | undefined
  return new ApiError(p?.code ?? 'internal', status, p?.detail ?? fallback)
}

/** Retry a stalled Import now, or discard it (its files go and the Version is Wanted again). */
export function useStalledImport() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, action }: { id: number; action: 'retry' | 'discard' }) => {
      const path = action === 'retry' ? '/grabs/{id}/retry-import' : '/grabs/{id}/discard'
      const { error, response } = await api.POST(path, { params: { path: { id } } })
      if (!response.ok) throw problemOf(error, response.status, action === 'retry' ? 'Retry failed' : 'Discard failed')
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['grabs'] })
      void qc.invalidateQueries({ queryKey: ['attention'] })
    },
  })
}

/** A Grab's steps with its Custom Formats as the facts list reads them. */
export const grabSteps = (id: number | null) =>
  queryOptions({
    queryKey: ['grabs', 'steps', id],
    enabled: id !== null,
    queryFn: () => call(getGrabSteps, { params: { id: id! } }),
    select: (s) => ({ ...s, formats: s.formats.map((f) => ({ name: f.name, points: f.score })) }),
  })

export type GrabSteps = ReturnType<NonNullable<ReturnType<typeof grabSteps>['select']>>

/** What happened to one Grab (GET /grabs/{id}/steps), read when its History row is opened. */
export function useGrabSteps(id: number | null) {
  return useQuery(grabSteps(id))
}

/** Takes a Grab's Release off the Blocklist (DELETE /blocklist/{id}); the opened row's steps and the Blocklist reload. */
export function useRemoveFromBlocklist() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => call(unblock, { params: { id } }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['grabs'] }), qc.invalidateQueries({ queryKey: ['blocklist'] })]),
  })
}

/** The enabled download client with the highest priority: its name and, when it has a `url` setting, where to open it. */
export function useDownloadClient() {
  const { data } = usePluginInstances()
  const client = data?.filter((i) => i.contract === 'download_client.v1' && i.enabled).sort((a, b) => a.priority - b.priority)[0]
  if (!client) return null
  const url = client.config?.url
  return { name: client.name, url: typeof url === 'string' && /^https?:\/\//.test(url) ? url : null }
}
