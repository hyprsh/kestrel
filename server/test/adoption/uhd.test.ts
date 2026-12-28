import { expect, test } from 'bun:test'
import { start } from './harness.ts'

const show = 'Breaking Bad (2008)'
const uhdVideo = { width: 3840, height: 2160 }

/** The episodes by S/E, with whether each is wanted in UHD and what state its UHD Version is in. */
async function episodes(h: any, id: number) {
  const { items } = (await h.call('GET', `/titles/${id}/episodes`)).body
  return Object.fromEntries(items.filter((e: any) => e.season > 0).map((e: any) => [`${e.season}x${e.number}`, [e.uhd, e.versions.uhd?.state]]))
}

test('one UHD episode among HD ones does not make the Series want the others in UHD', async () => {
  const h = await start()
  h.episode(`${show}/Breaking.Bad.S01E01.1080p.mkv`)
  h.episode(`${show}/Breaking.Bad.S01E02.2160p.mkv`, uhdVideo)
  await h.scan()
  await h.commit()
  const [title] = await h.titles()
  const detail = (await h.call('GET', `/titles/${title.id}`)).body
  expect(detail.uhd_new_episodes).toBe(false)
  const found = await episodes(h, title.id)
  expect(found['1x2']).toEqual([true, 'filled'])
  expect(found['1x1']).toEqual([false, 'unmonitored'])
  expect(detail.versions.hd.coverage.filled).toBe(1)

  // Turned on by episode, then by season, then for what is still to come.
  const one = (await h.call('GET', `/titles/${title.id}/episodes`)).body.items.find((e: any) => e.season === 1 && e.number === 1)
  expect((await h.call('POST', `/titles/${title.id}/episodes/monitor`, { episode_ids: [one.id], uhd: true })).status).toBe(204)
  expect((await episodes(h, title.id))['1x1']).toEqual([true, 'wanted'])
  expect((await h.call('PATCH', `/titles/${title.id}/seasons/1`, { uhd: false })).status).toBe(204)
  expect((await episodes(h, title.id))['1x2']).toEqual([false, 'filled'])
  expect((await h.call('PATCH', `/titles/${title.id}`, { uhd_new_episodes: true })).body.uhd_new_episodes).toBe(true)
  expect((await h.call('PATCH', `/titles/${title.id}/seasons/1`, {})).status).toBe(422)
})

test('a Series on disk only in UHD stays wanted in UHD', async () => {
  const h = await start()
  h.episode(`${show}/Breaking.Bad.S01E01.2160p.mkv`, uhdVideo)
  await h.scan()
  await h.commit()
  const [title] = await h.titles()
  expect((await h.call('GET', `/titles/${title.id}`)).body.uhd_new_episodes).toBe(true)
  expect(Object.values(await episodes(h, title.id)).every((e: any) => e[0])).toBe(true)
})

test('HD and UHD in folders of their own are judged together, and a UHD Version added by hand wants everything', async () => {
  const h = await start()
  h.episode(`${show} [4K]/Breaking.Bad.S01E02.2160p.mkv`, uhdVideo)
  h.episode(`${show}/Breaking.Bad.S01E01.1080p.mkv`)
  await h.scan()
  await h.commit()
  const [title] = await h.titles()
  expect((await episodes(h, title.id))['1x1']).toEqual([false, 'unmonitored'])

  await h.call('DELETE', `/titles/${title.id}/versions/uhd`)
  await h.call('PUT', `/titles/${title.id}/versions/uhd`, { profile_key: '4k-primary' })
  expect((await h.call('GET', `/titles/${title.id}`)).body.uhd_new_episodes).toBe(true)
  expect((await episodes(h, title.id))['1x1'][0]).toBe(true)
})
