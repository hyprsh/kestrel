import { afterEach, describe, expect, test } from 'bun:test'
import { createAcquire } from '../../src/acquire/acquire.ts'
import { withTrigger } from '../../src/history/trigger.ts'
import { createIndexers } from '../../src/indexers/indexers.ts'
import { createLibrary } from '../../src/library/service.ts'
import { createInstances } from '../../src/plugins/instances.ts'
import { createRegistry, type Plugin } from '../../src/plugins/plugin.ts'
import { createProfiles } from '../../src/profiles/service.ts'
import { embeddedSnapshot } from '../../src/scoring/snapshot.ts'
import { fakeIndexer, release } from '../fakes.ts'
import { fakeTmdb, fakeTvdb, stopFakes, tmdbKey, tvdbKey } from '../metadata/fake.ts'
import { startApp } from '../support.ts'

const running: { stop(): Promise<void> }[] = []
afterEach(async () => {
  for (const app of running.splice(0)) await app.stop()
  await stopFakes()
})

const bluray = 'Paddington.2014.1080p.BluRay.x264-GRP'
const web = 'Paddington.2014.1080p.WEB-DL.DD5.1.H264-GRP'
const uhd = 'Paddington.2014.2160p.WEB-DL.DDP5.1.HEVC-GRP'
const movieRelease = (name: string, extra = {}) => release(name, { imdbId: 'tt1109624', size: 8 * 1024 ** 3, ...extra })

/** A server with the fakes for TMDB, TheTVDB and indexers, and acquire over a download client that only takes notes. */
async function start(priorities: number[] = [1]) {
  const tmdb = fakeTmdb()
  const tvdb = fakeTvdb()
  const app = startApp({ config: { tmdbApiKey: tmdbKey, tvdbApiKey: tvdbKey, tmdbApiUrl: tmdb.apiBase, tmdbImageUrl: tmdb.imageBase, tvdbApiUrl: tvdb.apiBase } })
  running.push(app)
  const call = await app.admin()
  await call('PATCH', '/settings/version-defaults', { movie: { hd: 'hd-primary' }, series: { hd: 'hd-primary' } })

  const fakes = priorities.map((_, i) => fakeIndexer(`fake${i}`))
  const history = app.app.history
  const instances = createInstances(app.store, createRegistry<Plugin>(fakes.map((f) => f.plugin)))
  for (const [i, priority] of priorities.entries()) instances.create({ pluginId: `fake${i}`, name: `Indexer ${i}`, priority, config: { api_key: 'k' } })
  const profiles = createProfiles({ store: app.store, history, snapshot: embeddedSnapshot })
  const added: string[] = []
  const switches = { paused: false }
  const made = createAcquire({
    store: app.store,
    history,
    indexers: createIndexers({ instances, store: app.store, history, sleep: async () => {} }),
    downloads: {
      add: async ({ name }) => (added.push(name), { instanceId: 1, clientId: `job-${added.length}`, category: 'movies' }),
      list: async () => [],
      remove: async () => null,
    },
    profiles,
    library: createLibrary({ store: app.store, history, profiles }),
    grabsPaused: () => switches.paused,
  })
  app.store.db.run("INSERT INTO plugin_instances (plugin_id, contract, name, enabled, config) VALUES ('sabnzbd', 'download_client.v1', 'c', 1, '{}')")
  const client = app.store.db.query<{ id: number }, []>("SELECT id FROM plugin_instances WHERE contract = 'download_client.v1'").get()!.id
  const acquire = {
    ...made,
    search: (...args: Parameters<typeof made.search>) => job(() => made.search(...args)),
    grab: (...args: Parameters<typeof made.grab>) => job(() => made.grab(...args)),
    recordImport: (...args: Parameters<typeof made.recordImport>) => job(() => made.recordImport(...args)),
  }
  // The fake's jobs need a client the Grab can name.
  app.store.db.run(`CREATE TRIGGER own_client AFTER INSERT ON grabs BEGIN UPDATE grabs SET client_instance_id = ${client} WHERE id = new.id; END`)
  const add = async (kind: 'movie' | 'series', tmdbId: number, more = {}) => (await call('POST', '/titles', { kind, tmdb_id: tmdbId, ...more })).body
  const grabs = () => app.store.db.query<{ release_name: string; state: string; covers_wanted: number; is_upgrade: number }, []>('SELECT * FROM grabs ORDER BY id').all()
  return { ...app, call, fakes, fake: fakes[0]!, acquire, added, switches, add, grabs }
}

const job = <T>(run: () => T) => withTrigger({ kind: 'job', actor: null, via: 'test' }, run)

describe('the automatic search', () => {
  test('grabs the best Release once, and nothing while it is on its way', async () => {
    const { fake, acquire, add, added, grabs } = await start()
    const movie = await add('movie', 116149)
    fake.releases = [movieRelease(web), movieRelease(bluray), movieRelease(uhd), movieRelease('Another.Film.2014.1080p.BluRay.x264-GRP', { imdbId: '' })]

    const first = await acquire.search(movie.id, [movie.versions.hd.id])
    expect(first.errors).toEqual([])
    expect(first.grabbed.map((g) => g.releaseName)).toEqual([bluray])
    expect(added).toEqual([bluray])
    expect(grabs()).toMatchObject([{ release_name: bluray, state: 'sent', covers_wanted: 1, is_upgrade: 0 }])

    const again = await acquire.search(movie.id, [movie.versions.hd.id])
    expect(again).toMatchObject({ asked: false, grabbed: [] })
  })

  test('grabs nothing while Grabs are paused', async () => {
    const { fake, acquire, add, added, switches } = await start()
    const movie = await add('movie', 116149)
    fake.releases = [movieRelease(bluray)]
    switches.paused = true
    expect((await acquire.search(movie.id, [movie.versions.hd.id])).entries).toHaveLength(1)
    expect(added).toEqual([])
  })

  test('asks the next priority only when the first has nothing to grab', async () => {
    const { fakes, acquire, add, added } = await start([1, 2])
    const movie = await add('movie', 116149)
    fakes[0]!.releases = [movieRelease(uhd)]
    fakes[1]!.releases = [movieRelease(web)]
    await acquire.search(movie.id, [movie.versions.hd.id])
    expect(added).toEqual([web])

    const other = await start([1, 2])
    const same = await other.add('movie', 116149)
    other.fakes[0]!.releases = [movieRelease(bluray)]
    await other.acquire.search(same.id, [same.versions.hd.id])
    expect(other.fakes[1]!.asked).toEqual([])
  })

  test('takes the next best Release after an Import is rejected, without asking again', async () => {
    const { fake, acquire, add, added, grabs, store } = await start()
    const movie = await add('movie', 116149)
    fake.releases = [movieRelease(bluray), movieRelease(web)]
    await acquire.search(movie.id, [movie.versions.hd.id])
    const asked = fake.asked.length

    await acquire.recordImport(1, false, { status: 'rejected', reason: 'language' })
    await acquire.stop()

    expect(added).toEqual([bluray, web])
    expect(grabs()).toMatchObject([{ state: 'failed' }, { state: 'sent' }])
    expect(fake.asked).toHaveLength(asked)
    expect(store.db.query("SELECT reason FROM events WHERE kind = 'grab' ORDER BY id DESC").get()).toMatchObject({ reason: expect.stringContaining('rejected') })
  })

  test('takes a season pack for a finished season, and single episodes where there is none', async () => {
    const { fake, acquire, add, added, store } = await start()
    const series = await add('series', 1396)
    const tv = (name: string, season: string, episode: string) => release(name, { tvdbId: series.tvdb_id, season, episode, categories: [5040], size: 4 * 1024 ** 3 })
    fake.releases = [tv('Breaking.Bad.S01.1080p.WEB-DL.H264-GRP', '1', ''), tv('Breaking.Bad.S01E01.1080p.WEB-DL.H264-GRP', '1', '1'), tv('Breaking.Bad.S02E02.1080p.WEB-DL.H264-GRP', '2', '2')]

    const out = await acquire.search(series.id, [series.versions.hd.id])

    expect(out.errors).toEqual([])
    expect(added.sort()).toEqual(['Breaking.Bad.S01.1080p.WEB-DL.H264-GRP', 'Breaking.Bad.S02E02.1080p.WEB-DL.H264-GRP'])
    const covered = store.db.query<{ season: number; n: number }, []>('SELECT e.season, count(*) AS n FROM grab_episodes ge JOIN episodes e ON e.id = ge.episode_id GROUP BY e.season ORDER BY 1').all()
    expect(covered).toEqual([
      { season: 1, n: 3 },
      { season: 2, n: 1 },
    ])
  })
})

describe('by hand', () => {
  test('lists every Release with why it is refused, and grabs one despite that when told to', async () => {
    const { fake, acquire, add, added } = await start()
    const movie = await add('movie', 116149)
    const telesync = 'Paddington.2014.1080p.TELESYNC.x264-GRP'
    fake.releases = [movieRelease(telesync), movieRelease(bluray), movieRelease(uhd)]

    const { items } = await acquire.releases(movie.id, 'hd')
    expect(items[0]).toMatchObject({ entry: { release: { title: bluray } }, fits: 'this_version', rejections: [] })
    expect(Object.fromEntries(items.slice(1).map((i) => [i.entry.release.title, i.fits]))).toEqual({ [uhd]: 'other_version', [telesync]: 'this_version' })
    const id = (name: string) => items.find((i) => i.entry.release.title === name)!.entry.id

    await expect(acquire.grab(movie.id, 'hd', id(telesync))).rejects.toThrow('release rejected')
    await expect(acquire.grab(movie.id, 'hd', id(uhd), true)).rejects.toThrow('other_resolution')
    await acquire.grab(movie.id, 'hd', id(telesync), true)
    await expect(acquire.grab(movie.id, 'hd', id(telesync), true)).rejects.toThrow('already grabbed')
    expect(added).toEqual([telesync])
    await expect(acquire.grab(movie.id, 'hd', 'nothing')).rejects.toThrow('no longer in the search results')
  })
})
