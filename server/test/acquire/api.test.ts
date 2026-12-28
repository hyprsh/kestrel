// The acquire routes against a server with the real Newznab and SABnzbd adapters, pointed at stand-ins.
import { afterEach, describe, expect, test } from 'bun:test'
import { fakeTmdb, stopFakes, tmdbKey } from '../metadata/fake.ts'
import { startApp } from '../support.ts'
import { startProviders } from './providers.ts'

const running: { stop(): unknown }[] = []
afterEach(async () => {
  for (const app of running.splice(0).reverse()) await app.stop()
  await stopFakes()
})

const bluray = 'Paddington.2014.1080p.BluRay.x264-GRP'
const web = 'Paddington.2014.1080p.WEB-DL.DD5.1.H264-GRP'

async function start() {
  const tmdb = fakeTmdb()
  const providers = startProviders([bluray, web])
  const app = startApp({ config: { tmdbApiKey: tmdbKey, tmdbApiUrl: tmdb.apiBase, tmdbImageUrl: tmdb.imageBase } })
  running.push(providers, app)
  const call = await app.admin()
  await call('PATCH', '/settings/version-defaults', { movie: { hd: 'hd-primary' } })
  for (const [plugin_id, config] of [
    ['newznab', { url: providers.url, api_key: 'k' }],
    ['sabnzbd', { url: `${providers.url}/sab/`, api_key: 'k' }],
  ] as const) {
    const made = await call('POST', '/plugin-instances', { plugin_id, name: plugin_id, config })
    if (made.status !== 201) throw new Error(JSON.stringify(made.body))
  }
  return { ...app, call, providers }
}

async function until<T>(get: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = await get()
    if (done(value)) return value
    await Bun.sleep(10)
  }
  throw new Error('timed out')
}

describe('the acquire API', () => {
  test('lists Releases, grabs one, shows it in the queue and cancels it onto the Blocklist', async () => {
    const { call, providers } = await start()
    const movie = (await call('POST', '/titles', { kind: 'movie', tmdb_id: 116149 })).body
    const version = movie.versions.hd.id

    const found = await call('GET', `/versions/${version}/releases`)
    expect(found.status).toBe(200)
    expect(found.body.items.map((i: { name: string }) => i.name)).toEqual([bluray, web])
    expect(found.body.items[0]).toMatchObject({ fits: 'this_version', rejections: [], series: null, covers: [{ episode: null, state: 'wanted', file_score: null }] })

    const grabbed = await call('POST', `/versions/${version}/releases/${found.body.items[1].id}/grab`, {})
    expect(grabbed.status).toBe(201)
    expect(providers.added).toEqual([web])
    expect((await call('POST', `/versions/${version}/releases/${found.body.items[1].id}/grab`, {})).status).toBe(409)
    expect((await call('GET', `/titles/${movie.id}`)).body.versions.hd.state).toBe('wanted')

    const queue = await call('GET', '/queue')
    expect(queue.body.items).toMatchObject([{ grab: { id: grabbed.body.grab_id, title: 'Paddington', resolution: 'hd', release_name: web }, stuck: null }])

    expect((await call('POST', `/grabs/${grabbed.body.grab_id}/cancel`, { blocklist: true })).status).toBe(204)
    // The next best Release is grabbed at once.
    await until(
      async () => providers.added,
      (added) => added.length === 2,
    )
    expect(providers.added).toEqual([web, bluray])
    const blocked = await call('GET', '/blocklist')
    expect(blocked.body.items).toMatchObject([{ release_name: web, title: 'Paddington' }])
    expect((await call('DELETE', `/blocklist/${blocked.body.items[0].id}`)).status).toBe(204)
    expect((await call('GET', '/blocklist')).body.items).toEqual([])
    expect((await call('GET', '/grabs')).body.items).toMatchObject([{ release_name: bluray, state: 'sent' }])
  })

  test('Search now runs in the background, and Pause Grabs holds it back', async () => {
    const { app, call, providers, store } = await start()
    expect((await call('PATCH', '/settings/pause-grabs', { paused: true })).body).toEqual({ paused: true, from_config_file: false })
    const movie = (await call('POST', '/titles', { kind: 'movie', tmdb_id: 116149 })).body
    expect((await call('POST', `/versions/${movie.versions.hd.id}/search`, {})).status).toBe(202)
    const searched = () => call('GET', '/events?routine=true').then((r) => r.body.items.map((e: { message: string }) => e.message) as string[])
    await until(searched, (messages) => messages.includes('Searched by hand: nothing to grab while Grabs are paused'))
    expect(providers.added).toEqual([])

    await call('PATCH', '/settings/pause-grabs', { paused: false })
    // Switching it off made the Version due again; the loops do not run in a test.
    await app.jobs.pass('search')
    expect(providers.added).toEqual([bluray])
    expect(store.db.query('SELECT count(*) AS n FROM grabs').get()).toEqual({ n: 1 })
    expect((await call('POST', '/wanted/search', undefined)).status).toBe(202)
  })

  test('refuses what it cannot find', async () => {
    const { call } = await start()
    expect((await call('GET', '/versions/99/releases')).status).toBe(404)
    expect((await call('GET', '/grabs/99')).status).toBe(404)
    expect((await call('POST', '/grabs/99/cancel', {})).status).toBe(404)
    expect((await call('POST', '/grabs/99/discard', undefined)).status).toBe(404)
    expect((await call('DELETE', '/blocklist/99')).status).toBe(404)
    const movie = (await call('POST', '/titles', { kind: 'movie', tmdb_id: 116149 })).body
    const gone = await call('POST', `/versions/${movie.versions.hd.id}/releases/nothing/grab`, {})
    expect([gone.status, gone.body.code]).toEqual([409, 'release_expired'])
  })
})
