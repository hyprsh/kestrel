import { apiRoot, type Resource } from './api/contract/route.ts'
import { getStream } from './api/contract/stream.ts'
import { openapi } from './api/openapi.ts'
import { Problem } from './api/problem.ts'
import { apiRoutes, type Guard, handle, type Handler } from './api/router.ts'
import { createStream, type Stream, type StreamOptions } from './api/stream.ts'
import { activity, jobList, systemHandlers } from './api/system.ts'
import { createAccounts } from './auth/accounts.ts'
import { createAcquire } from './acquire/acquire.ts'
import { createPause, pauseSection } from './acquire/pause.ts'
import { acquireHandlers } from './acquire/routes.ts'
import { authHandlers } from './auth/routes.ts'
import { completeSetup, setupState } from './auth/setup.ts'
import type { Config } from './config.ts'
import type { Store } from './db/store.ts'
import { createDownloads } from './downloads/downloads.ts'
import { createIndexers } from './indexers/indexers.ts'
import { downloadHandlers } from './downloads/routes.ts'
import { profileHandlers } from './profiles/api.ts'
import { profileSections } from './profiles/config.ts'
import { createProfiles } from './profiles/service.ts'
import { trashHandlers } from './scoring/api.ts'
import type { TrashSource } from './scoring/github.ts'
import { createUpdates } from './scoring/updates.ts'
import { createHistory, type History, type NewEvent } from './history/history.ts'
import { libraryHandlers } from './library/routes.ts'
import { createRefresher } from './library/refresh.ts'
import { createUpcoming } from './library/upcoming.ts'
import { createLibrary } from './library/service.ts'
import { withTrigger } from './history/trigger.ts'
import { createRunner, type Runner } from './jobs/runner.ts'
import { embeddedKeys, type KeyOverrides, Keys, metadataSettingsKey } from './metadata/keys.ts'
import { Posters } from './metadata/posters.ts'
import { Tmdb } from './metadata/tmdb.ts'
import { Tvdb } from './metadata/tvdb.ts'
import { pluginSection, testDeclared } from './plugins/config-section.ts'
import { createInstances } from './plugins/instances.ts'
import { builtins } from './plugins/registry.ts'
import { pluginHandlers } from './plugins/routes.ts'
import { type ConfigFile, createConfigFile } from './settings/config-file.ts'
import { createDocuments, type Documents } from './settings/documents.ts'
import { rootFolders } from './settings/root-folders.ts'
import { settingsHandlers } from './settings/routes.ts'
import { settingsSections } from './settings/sections.ts'

export interface AppOptions {
  config: Pick<Config, 'port' | 'baseUrl'> & Partial<Config>
  /** Where the Config File's secrets are read from. */
  env?: Record<string, string | undefined>
  store: Store
  version?: string
  commit?: string
  /** Who may call. Default: the accounts. */
  guard?: Guard
  /** The routes of the pieces built on top, built from the core they record to, kick and stream through. */
  handlers?: (core: Core) => Handler[]
  stream?: StreamOptions
  /** Where TRaSH's data comes from. `main` passes GitHub; without one it is unreachable, so no test asks GitHub. */
  trash?: TrashSource
}

const unreachable = () => Promise.reject(new Error('no source of TRaSH data is configured'))
const noTrash: TrashSource = { latest: unreachable, download: unreachable, commits: unreachable }

export interface Core {
  history: History
  jobs: Runner
  stream: Stream
  documents: Documents
  configFile: ConfigFile
  keys: Keys
}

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
export function createApp({ config, store, version = 'dev', commit = '', env = process.env, guard: givenGuard, handlers, stream: streamOptions, trash = noTrash }: AppOptions) {
  const history = createHistory(store)
  const jobs = createRunner(store)
  const stream = createStream(streamOptions)
  history.onRecord((event) => {
    for (const [resource, id] of changedBy(event)) stream.changed(resource, id)
  })
  stream.snapshot('jobs', () => jobList(jobs))
  stream.snapshot('activity', () => activity(jobs))

  const dataDir = config.dataDir ?? '/data'
  const documents = createDocuments(store)
  const accounts = createAccounts({ store, documents, baseUrl: config.baseUrl, apiKey: config.apiKey })
  const keys = new Keys({
    overrides: { read: () => documents.get<KeyOverrides>(metadataSettingsKey) ?? {}, write: (value) => documents.put(metadataSettingsKey, value) },
    env: { tmdb: config.tmdbApiKey, tvdb: config.tvdbApiKey },
    embedded: embeddedKeys(),
  })

  const instances = createInstances(store, builtins())
  const updates = createUpdates({ store, history, source: trash, used: () => profiles.used(), kick: () => jobs.kick('trash') })
  const profiles = createProfiles({ store, history, snapshot: updates.current })

  const tmdb = new Tmdb({ key: () => keys.key('tmdb'), baseUrl: config.tmdbApiUrl || undefined, imageBase: config.tmdbImageUrl || undefined })
  const tvdb = new Tvdb({ key: () => keys.key('tvdb'), baseUrl: config.tvdbApiUrl || undefined })
  const posters = new Posters({ configDir: config.configDir ?? dataDir, imageBase: config.tmdbImageUrl || undefined })
  const library = createLibrary({ store, history, profiles })
  const upcoming = createUpcoming({ store, profiles })
  const refresher = createRefresher({ library, tmdb, tvdb, posters, history, profiles, documents })

  // A download client may never delete in or above where the Library lives.
  const downloads = createDownloads({ instances, keep: () => Object.values(rootFolders(documents, dataDir)).flat() })
  const indexers = createIndexers({ instances, store, history })
  // Switching Pause Grabs off makes due again what was searched while it was on.
  const pause = createPause(documents, (since) => {
    acquire.searchedSince(since)
    jobs.kick('search')
  })
  const acquire = createAcquire({ store, history, downloads, indexers, profiles, library, grabsPaused: pause.paused })

  const configFile = createConfigFile(config.configFile ?? '')
  withTrigger({ kind: 'startup', actor: null, via: 'config file' }, () => {
    configFile.apply(store, [...settingsSections({ accounts, documents, history, dataDir }), ...profileSections(profiles), pluginSection(instances), pauseSection(pause, history)], env)
  })
  // What an earlier file declared goes back to the UI.
  if (!configFile.declares('plugin_instances')) instances.undeclare()
  else testDeclared(instances)
  // A file that declares everything leaves the wizard nothing to do.
  if (configFile.path && Object.values(setupState(store, documents).sections).every((state) => state === 'done')) completeSetup(documents)

  jobs.add({
    name: 'prune',
    run: () => {
      history.prune()
      accounts.pruneSessions()
    },
    everyMs: 3_600_000,
  })
  for (const loop of acquire.loops) jobs.add(loop)
  // What makes something due, or gives the download client work, is followed at once.
  history.onRecord((event) => {
    if (['title_added', 'version_added', 'monitoring'].includes(event.kind)) jobs.kick('search')
    if (event.kind === 'grab') jobs.kick('downloads')
    if (event.kind === 'grab_completed') jobs.kick('import')
    if (event.kind.startsWith('trash')) acquire.rescored()
  })
  jobs.add(updates.loop)
  jobs.add(refresher.loop)
  jobs.add({ name: 'backup', run: () => store.backupDaily(), everyMs: 3_600_000, runsEveryMs: 24 * 3_600_000 })

  const all = [
    ...systemHandlers({ version, commit, baseUrl: config.baseUrl, history, jobs }),
    handle(getStream, ({ request, noTimeout }) => {
      noTimeout()
      return stream.response(request)
    }),
    ...authHandlers({ store, documents, accounts, configFile }),
    ...settingsHandlers({ store, documents, history, configFile, keys, dataDir }),
    ...profileHandlers(profiles, configFile, history),
    ...trashHandlers(updates),
    ...pluginHandlers(instances),
    ...downloadHandlers(instances, store),
    ...libraryHandlers({ library, profiles, documents, dataDir, tmdb, tvdb, posters, refresher, upcoming, acquire }),
    ...acquireHandlers({ store, acquire, pause, history, configFile, kickSearch: () => jobs.kick('search') }),
    ...(handlers?.({ history, jobs, stream, documents, configFile, keys }) ?? []),
  ]
  const guard = givenGuard ?? accounts.guard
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
      await Promise.all([jobs.stop(), refresher.stop(), acquire.stop()])
      stream.close()
      await server.stop()
    },
  }
}
