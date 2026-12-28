import { apiRoot, type Resource } from './api/contract/route.ts'
import { getStream } from './api/contract/stream.ts'
import { openapi } from './api/openapi.ts'
import { Problem } from './api/problem.ts'
import { apiRoutes, type Guard, handle, type Handler } from './api/router.ts'
import { createStream, type Stream, type StreamOptions } from './api/stream.ts'
import { activity, jobList, systemHandlers } from './api/system.ts'
import type { Config } from './config.ts'
import type { Store } from './db/store.ts'
import { createHistory, type History, type NewEvent } from './history/history.ts'
import { createRunner, type Runner } from './jobs/runner.ts'

export interface AppOptions {
  config: Pick<Config, 'port' | 'baseUrl'>
  store: Store
  version?: string
  commit?: string
  /** Who may call. Until accounts are ported, nobody can log in: everything but the public routes refuses. */
  guard?: Guard
  /** The routes of the pieces built on top, built from the core they record to, kick and stream through. */
  handlers?: (core: Core) => Handler[]
  stream?: StreamOptions
}

export interface Core {
  history: History
  jobs: Runner
  stream: Stream
}

const nobody: Guard = { authenticate: () => null, accountExists: () => false }

// What a recorded event tells an open tab to refetch.
function changedBy(event: NewEvent): [Resource, number | null][] {
  const out: [Resource, number | null][] = [['log', null]]
  if (event.titleId) out.push(['title', event.titleId])
  if (event.grabId) out.push(['grab', event.grabId])
  if (event.requestId) out.push(['request', event.requestId])
  if (/^(grab|import)/.test(event.kind)) out.push(['queue', null])
  if (/^blocklist/.test(event.kind)) out.push(['blocklist', null])
  if (/^adoption/.test(event.kind)) out.push(['adoption', null])
  if (/^(health|import)|^title_refreshed$|^original_offered$/.test(event.kind)) out.push(['attention', null])
  return out
}

/** Builds the modules, wires them and serves. Loops run after `jobs.start()`. */
export function createApp({ config, store, version = 'dev', commit = '', guard = nobody, handlers, stream: streamOptions }: AppOptions) {
  const history = createHistory(store)
  const jobs = createRunner(store)
  const stream = createStream(streamOptions)
  history.onRecord((event) => {
    for (const [resource, id] of changedBy(event)) stream.changed(resource, id)
  })
  stream.snapshot('jobs', () => jobList(jobs))
  stream.snapshot('activity', () => activity(jobs))
  jobs.add({ name: 'prune', run: () => history.prune(), everyMs: 3_600_000, runsEveryMs: 3_600_000 })

  const all = [
    ...systemHandlers({ version, commit, baseUrl: config.baseUrl, history, jobs }),
    handle(getStream, ({ request, noTimeout }) => {
      noTimeout()
      return stream.response(request)
    }),
    ...(handlers?.({ history, jobs, stream }) ?? []),
  ]
  const root = `${config.baseUrl}${apiRoot}`
  const spec = openapi(
    all.map((handler) => handler.route),
    { version, baseUrl: config.baseUrl },
  )
  const unknown = () => new Problem(404, 'not_found', 'no such API endpoint').response()

  const server = Bun.serve({
    port: config.port,
    // Bun cuts a request off after 10 s; a search over slow indexers takes longer.
    idleTimeout: 60,
    routes: {
      ...apiRoutes({ baseUrl: config.baseUrl, guard, handlers: all, changed: stream.changed }),
      [`${root}/openapi.json`]: { GET: () => Response.json(spec) },
      [`${config.baseUrl}/api/*`]: unknown,
      [`${config.baseUrl}/ping`]: {
        GET: () => {
          try {
            store.db.query('SELECT 1 FROM settings LIMIT 1').get()
            return new Response()
          } catch (error) {
            console.error('ping: database unreachable', error)
            return new Response(null, { status: 503 })
          }
        },
      },
    },
    fetch: () => new Response('Not found', { status: 404 }),
  })

  return {
    server,
    history,
    jobs,
    stream,
    async stop(): Promise<void> {
      await jobs.stop()
      stream.close()
      await server.stop()
    },
  }
}
