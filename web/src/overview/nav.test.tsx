import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'bun:test'
import { App } from '../App'
import type { components } from '../api/schema.gen'
import { dayString } from '../api/upcoming'
import { http } from '../test/handlers'
import { row as titleRow } from '../test/library'
import { fakeRequests, request } from '../test/requests'
import { lastPassOf, passOf } from '../test/search'
import { queueItem } from '../test/queue'
import { server } from '../test/server'
import { RecentlyAdded } from './ComingRecent'

type Recent = components['schemas']['RecentItem']

const renderApp = () => render(<App client={new QueryClient({ defaultOptions: { queries: { retry: false } } })} />)

const recent = (over: Partial<Recent>): Recent => ({
  title_id: 7,
  title: 'Paddington',
  year: 2014,
  kind: 'movie',
  has_poster: false,
  slot: 'standard',
  release_name: 'Paddington.2014.1080p.BluRay-GRP',
  score: 250,
  score_delta: null,
  files: 1,
  is_upgrade: false,
  imported_at: '2026-10-17T12:00:00Z',
  ...over,
})

describe('Overview rows', () => {
  it('shows the Slot and age of a recent Import in its row', () => {
    // The list alone, from a filled cache: nothing to wait for, so no boot of the whole App
    // to race on a loaded machine.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    client.setQueryData(['titles', 'recent'], {
      items: [recent({ is_upgrade: true, score_delta: 150 }), recent({ title_id: 8, title: 'Arrival', slot: '4k' })],
      total: 2,
    })
    render(
      <QueryClientProvider client={client}>
        <RecentlyAdded onOpenTitle={() => {}} nav={{ base: 0, sel: -1, select: () => {} }} />
      </QueryClientProvider>,
    )

    const [first, second] = within(screen.getByRole('region', { name: 'Recently added · 2' })).getAllByRole('listitem')
    expect(first).toHaveTextContent('Paddington')
    expect(second).toHaveTextContent('Arrival')
    expect(second).toHaveTextContent('4K')
  })

  it('moves one selection with j through Happening now (Needs attention, Downloading, Wanted), Recently added, Recent requests and Coming this week, in reading order', async () => {
    server.use(
      http.get('/attention', ({ response }) =>
        response(200).json({
          count: 1,
          severity: 'warning',
          rows: [
            {
              id: 'health-2',
              severity: 'warning',
              kind: 'exdev',
              subject: { title_id: null, version_id: null, grab_id: null, plugin_instance_id: null },
              message: 'Imports copy instead of moving',
              since: '2026-10-18T09:30:00Z',
              count: 1,
              actions: [],
            },
          ],
          long_missing: { count: 0, items: [] },
          originals: { count: 0, items: [] },
        }),
      ),
      http.get('/queue', ({ response }) =>
        response(200).json({
          items: [
            {
              grab_id: 1,
              title_id: 5,
              has_poster: false,
              version_id: 11,
              title: 'Heat',
              year: 1995,
              kind: 'movie',
              slot: 'standard',
              episodes: [],
              release_name: 'Heat.1995-GRP',
              indexer: 'NZBgeek',
              size: 10,
              score: 0,
              phase: 'downloading',
              phase_since: '2026-10-18T09:30:00Z',
              grabbed_at: '2026-10-18T09:30:00Z',
              bytes_total: 10,
              bytes_left: 5,
              eta: null,
              is_upgrade: false,
              score_delta: null,
              stuck: null,
              episode_ids: [],
            },
          ],
        }),
      ),
      http.get('/titles', ({ response }) => response(200).json({ items: [titleRow(4, 'Alien', 'Alien')], next_cursor: null })),
      http.get('/upcoming', ({ response }) =>
        response(200).json({
          from: dayString(),
          to: dayString(6),
          items: [
            {
              date: dayString(1),
              kind: 'movie',
              title_id: 9,
              title: 'Dune',
              year: 2021,
              release_type: 'digital',
              season: null,
              episode: null,
              episode_name: null,
              searchable_from: null,
              released: true,
            },
          ],
        }),
      ),
      http.get('/recent', ({ response }) => response(200).json({ items: [recent({})], total: 1 })),
    )
    fakeRequests([request({ title: 'Severance', title_id: 3 })])
    renderApp()
    await screen.findByText('Imports copy instead of moving')
    await screen.findByText('Dune')
    await screen.findByText('Paddington')
    await screen.findByText('Severance')

    const current = () => document.querySelector('[aria-current="true"]')
    expect(current()).toHaveTextContent('Imports copy instead of moving')
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Heat')
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Wanted 1') // the right card follows the left one: its Wanted line, then its rows
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Alien')
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Paddington')
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Severance')
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Dune')
  })

  it("has no Long Missing group to stop at: the Searching card's Wanted line takes it, and Enter opens the Library on it", async () => {
    server.use(
      http.get('/attention', ({ response }) =>
        response(200).json({
          count: 0,
          severity: null,
          rows: [],
          long_missing: {
            count: 1,
            items: [{ title_id: 3, title: 'Ancient Film', version_id: 31, slot: 'standard', profile: 'hd-primary', wanted_since: '2026-01-01T00:00:00Z', last_failure: null }],
          },
          originals: { count: 0, items: [] },
        }),
      ),
      http.get('/titles', ({ response }) =>
        response(200).json({
          items: [titleRow(3, 'Ancient Film', 'Ancient Film', { slots: { standard: { version_id: 31, profile: 'hd-primary', state: 'wanted', long_missing: true }, '4k': null } })],
          next_cursor: null,
        }),
      ),
      http.get('/recent', ({ response }) => response(200).json({ items: [recent({})], total: 1 })),
    )
    renderApp()
    await screen.findByText('Paddington')
    await screen.findByText('Ancient Film')

    const current = () => document.querySelector('[aria-current="true"]')
    expect(screen.queryByRole('region', { name: /needs attention/i })).not.toBeInTheDocument()
    expect(current()).toHaveTextContent('Wanted 1 · 1 long missing')
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Ancient Film')
    await userEvent.keyboard('k')
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(location.pathname).toBe('/library'))
    expect(new URLSearchParams(location.search).get('q')).toBe('is:long_missing sort:wanted_since')
  })

  it('shows the running search pass in the Searching card, and j runs through it', async () => {
    server.use(
      http.get('/search/status', ({ response }) =>
        response(200).json({
          due: { versions: 4, episodes: 0, upgrades: 0 },
          pass: passOf({
            done: 1,
            total: 4,
            releases_seen: 30,
            grabbed: 2,
            current: { title_id: 7, title: 'Breaking Bad', has_poster: false, slot: 'Standard', season: 5, episodes: [], releases_seen: 12 },
          }),
          next_pass_at: null,
          last_pass: null,
          upgrades_per_pass: 5,
          indexers: [],
        }),
      ),
      http.get('/queue', ({ response }) => response(200).json({ items: [queueItem({ title: 'Heat' })] })),
      http.get('/titles', ({ response }) => response(200).json({ items: [titleRow(4, 'Alien', 'Alien')], next_cursor: null })),
      http.get('/recent', ({ response }) => response(200).json({ items: [recent({})], total: 1 })),
    )
    renderApp()
    const row = (await screen.findByText('Searching Wanted')).closest<HTMLElement>('[data-nav]')!

    expect(row).toHaveTextContent('Searching Wanted · Breaking Bad S05 · Standard')
    expect(row).toHaveTextContent('1 of 4 · 30 checked')
    expect(within(row).getByRole('progressbar', { name: 'Search progress' })).toBeInTheDocument()
    expect(screen.queryByText('Nothing downloading')).not.toBeInTheDocument()

    // j runs down the left card (Heat), then the pass, the Wanted line and the Wanted rows.
    const current = () => document.querySelector('[aria-current="true"]')
    expect(current()).toHaveTextContent('Heat')
    await userEvent.keyboard('j')
    expect(current()).toBe(row)
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Wanted 1')
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Alien')
    await userEvent.keyboard('j')
    expect(current()).toHaveTextContent('Paddington')
  })

  const fakeLastPass = (last: ReturnType<typeof lastPassOf>) =>
    server.use(
      http.get('/search/status', ({ response }) =>
        response(200).json({ due: { versions: 0, episodes: 0, upgrades: 0 }, pass: null, next_pass_at: null, last_pass: last, upgrades_per_pass: 5, indexers: [] }),
      ),
    )

  it('keeps a pass that has just finished as a row with its result, until dismissed', async () => {
    fakeLastPass(lastPassOf({ searched: 4, releases_seen: 37, grabbed: 1 }))
    renderApp()
    const row = (await screen.findByText('Search done: 4 searched · 37 releases checked · 1 Grab')).closest<HTMLElement>('[data-nav]')!

    await userEvent.click(within(row).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(/^Search done/)).not.toBeInTheDocument()
  })

  it('drops the finished row a minute after the pass ended', async () => {
    fakeLastPass(lastPassOf({ finished_at: new Date(Date.now() - 59_700).toISOString() }))
    renderApp()
    expect(await screen.findByText(/^Search done/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/^Search done/)).not.toBeInTheDocument(), { timeout: 2000 })
  })

  it('shows no finished row for a pass that ended long ago', async () => {
    fakeLastPass(lastPassOf({ finished_at: new Date(Date.now() - 5 * 60_000).toISOString() }))
    renderApp()
    await screen.findByText(/^nothing downloading$/i)
    expect(screen.queryByText(/^Search done/)).not.toBeInTheDocument()
  })

  it('has no search row when no pass runs', async () => {
    renderApp()
    await screen.findByText(/^nothing downloading$/i)

    expect(screen.queryByText(/^Searching /)).not.toBeInTheDocument()
  })
})
