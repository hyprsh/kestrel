import { apiRoot } from './api/contract/route.ts'
import { openapi } from './api/openapi.ts'
import { Problem } from './api/problem.ts'
import { apiRoutes, type Guard, type Handler } from './api/router.ts'
import { createStream, type StreamOptions } from './api/stream.ts'
import { activity, jobList, systemHandlers } from './api/system.ts'
import type { Config } from './config.ts'
import type { Store } from './db/store.ts'
import { createHistory, type NewEvent } from './history/history.ts'
import { createRunner } from './jobs/runner.ts'
import type { Resource } from './api/contract/route.ts'

export interface AppOptions {
  config: Pick<Config, 'port' | 'baseUrl'>
  store: Store
  version?: string
  commit?: string
  /** Who may call. Until accounts are ported, nobody can log in: everything but the public routes refuses. */
  guard?: Guard
  /** The routes of the pieces built on top. */
  handlers?: Handler[]
  stream?: StreamOptions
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
export function createApp({ config, store, version = 'dev', commit = '', guard = nobody, handlers = [], stream: streamOptions }: AppOptions) {
  const history = createHistory(store)
  const jobs = createRunner(store)
  const stream = createStream(streamOptions)
  history.onRecord((event) => {
    for (const [resource, id] of changedBy(event)) stream.changed(resource, id)
  })
  stream.snapshot('jobs', () => jobList(jobs))
  stream.snapshot('activity', () => activity(jobs))
  jobs.add({ name: 'prune', run: () => history.prune(), everyMs: 3_600_000, runsEveryMs: 3_600_000 })

  const all = [...systemHandlers({ version, commit, baseUrl: config.baseUrl, history, jobs }), ...handlers]
  const root = `${config.baseUrl}${apiRoot}`
  const spec = openapi(
    all.map((handler) => handler.route),
    { version, baseUrl: config.baseUrl },
  )
  const unknown = () => new Problem(404, 'not_found', 'no such API endpoint').response()

  const server = Bun.serve({
    port: config.port,
    routes: {
      ...apiRoutes({ baseUrl: config.baseUrl, guard, handlers: all, changed: stream.changed }),
      [`${root}/openapi.json`]: { GET: () => Response.json(spec) },
      [`${root}/stream`]: {
        GET: async (request: Bun.BunRequest, server: Bun.Server<undefined>) => {
          try {
            if (!(await guard.authenticate(request, server.requestIP(request)?.address ?? ''))) return new Problem(401, 'unauthenticated', 'log in first').response()
          } catch (error) {
            if (error instanceof Problem) return error.response()
            throw error
          }
          server.timeout(request, 0)
          return stream.response(request)
        },
      },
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
