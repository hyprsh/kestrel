import { afterEach, describe, expect, test } from 'bun:test'
import { MetadataError, standingOf } from '../../src/metadata/error.ts'
import { certificationFor, dateOf, releasedOn } from '../../src/metadata/release-dates.ts'
import { clockOf, Tmdb, type TmdbOptions } from '../../src/metadata/tmdb.ts'
import { releaseType, titleIn, type ReleaseDate, type ReleaseType } from '../../src/metadata/types.ts'
import { fakeTmdb, listen, tmdbKey, stopFakes } from './fake.ts'

afterEach(stopFakes)

function setup(key = tmdbKey, options: Partial<TmdbOptions> = {}) {
  const fake = fakeTmdb()
  return { fake, tmdb: new Tmdb({ key: () => key, baseUrl: fake.apiBase, imageBase: fake.imageBase, ...options }) }
}

test('search finds movies and series and skips people', async () => {
  const { fake, tmdb } = setup()
  const results = await tmdb.search('paddington')
  expect(results).toHaveLength(2)
  expect(results[0]).toMatchObject({ kind: 'movie', tmdbId: 116149, title: 'Paddington', year: 2014, posterPath: '/pyFVnLq1sG1jdXZQhxNdCP0DLg3.jpg', originCountry: null })
  expect(results[1]).toMatchObject({ kind: 'series', tmdbId: 61814, title: 'The Adventures of Paddington Bear', year: 1997, originCountry: 'GB' })
  for (const part of ['/3/search/multi?', 'query=paddington', 'language=en-US', 'include_adult=false']) expect(fake.requests[0]).toContain(part)
})

test('movie details come in one call', async () => {
  const { fake, tmdb } = setup()
  const movie = await tmdb.movie(116149)
  expect(movie).toMatchObject({ tmdbId: 116149, imdbId: 'tt1109624', title: 'Paddington', originalTitle: 'Paddington', originalLanguage: 'en', year: 2014, runtime: 95 })
  expect(titleIn(movie, 'de')).toBe('Ein Bär namens Paddington')
  expect(titleIn(movie, 'fr')).toBeNull() // an empty translation is no title
  expect(movie.aliases.map((a) => `${a.country}:${a.title}`)).toEqual(['DE:Paddington (2014)', "FR:Paddington, l'ours"])
  expect(movie.releaseDates).toHaveLength(9)
  expect(fake.requests[0]).toContain('append_to_response=release_dates%2Calternative_titles%2Ctranslations%2Cexternal_ids')
})

test('series details carry ids, aliases, translations and content ratings', async () => {
  const { fake, tmdb } = setup()
  const series = await tmdb.series(1396)
  expect(series).toMatchObject({ tmdbId: 1396, tvdbId: 81189, imdbId: 'tt0903747', title: 'Breaking Bad', originalLanguage: 'en', year: 2008, runtime: 47 })
  expect(titleIn(series, 'de')).toBe('Breaking Bad Deutsch')
  expect(titleIn(series, 'fr')).toBeNull()
  expect(series.aliases).toEqual([{ country: 'DE', title: 'Breaking Bad - Total verhext' }])
  expect(certificationFor(series.ratings, 'DE')).toEqual({ country: 'DE', certification: '16' })
  expect(certificationFor(series.ratings, 'FR')).toEqual({ country: 'US', certification: 'TV-MA' })
  expect(fake.requests[0]).toContain('/3/tv/1396?')
  expect(fake.requests[0]).toContain('append_to_response=external_ids%2Calternative_titles%2Ctranslations%2Ccontent_ratings')
  expect((await tmdb.series(9001)).tvdbId).toBeNull()
})

test('external ids and finding by another id', async () => {
  const { tmdb } = setup()
  expect(await tmdb.seriesExternalIds(7001)).toEqual({ tvdbId: null, imdbId: 'tt7777777' })
  expect((await tmdb.seriesExternalIds(1396)).tvdbId).toBe(81189)
  expect(await tmdb.findMovieByImdb('tt1109624')).toBe(116149)
  expect(await tmdb.findSeriesByImdb('tt0903747')).toBe(1396)
  expect(await tmdb.findSeriesByTvdb(81189)).toBe(1396)
  expect(await tmdb.findMovieByImdb('tt0000000')).toBeNull()
})

test('a brief tells a series and a movie apart and is cached for a day', async () => {
  let now = Date.now()
  const { fake, tmdb } = setup(tmdbKey, { now: () => now })
  const series = { network: 'AMC', country: 'US', seasons: 5, runtime: 47 }
  expect(await tmdb.brief('series', 1396)).toEqual(series)
  expect(await tmdb.brief('movie', 116149)).toEqual({ network: 'Heyday Films', country: 'GB', seasons: null, runtime: 95 })
  expect(await tmdb.brief('series', 1396)).toEqual(series)
  const asked = () => fake.requests.filter((r) => r.startsWith('/3/tv/1396?'))
  expect(asked()).toHaveLength(1)
  expect(asked()[0]).not.toContain('append_to_response')
  now += 25 * 60 * 60 * 1000
  await tmdb.brief('series', 1396)
  expect(asked()).toHaveLength(2)
})

test('changes lists the ids that changed since a time', async () => {
  const { fake, tmdb } = setup()
  expect(await tmdb.changes('movie', new Date('2026-10-16T08:00:00Z'))).toEqual([116149, 77])
  expect(await tmdb.changes('series', new Date())).toEqual([1396])
  expect(fake.requests[0]).toContain('/3/movie/changes?')
  expect(fake.requests[0]).toContain('start_date=2026-10-16')
})

test('an image URL, and none for no image', () => {
  const tmdb = new Tmdb({ key: () => '' })
  expect(tmdb.imageUrl('/a.jpg', 'w92')).toBe('https://image.tmdb.org/t/p/w92/a.jpg')
  expect(tmdb.imageUrl(null, 'w92')).toBeNull()
})

describe('release dates', () => {
  test("use the country's, then the US, then the earliest anywhere", async () => {
    const { tmdb } = setup()
    const paddington = (await tmdb.movie(116149)).releaseDates
    const lost = (await tmdb.movie(77)).releaseDates
    expect(dateOf(paddington, releaseType.theatrical, 'DE')).toBe('2015-01-22')
    expect(dateOf(paddington, releaseType.digital, 'DE')).toBe('2015-04-14')
    expect(dateOf(paddington, releaseType.tv, 'DE')).toBe('2015-03-23')
    expect(dateOf(lost, releaseType.theatrical, 'DE')).toBe('2020-05-01')
    expect(dateOf(lost, releaseType.physical, 'DE')).toBeNull()
    expect(releasedOn(paddington, 'US')).toBe('2015-04-14')
    expect(releasedOn(paddington, 'DE')).toBe('2015-06-18')
  })

  const on = (country: string, type: ReleaseType, date: string, certification: string | null = null): ReleaseDate => ({ country, type, date, certification })
  const { premiere, theatricalLimited, theatrical, digital, physical, tv } = releaseType

  test.each<[string, ReleaseDate[], string | null]>([
    ['digital beats a later physical', [on('DE', theatrical, '2020-01-01'), on('DE', physical, '2020-05-01'), on('DE', digital, '2020-04-01')], '2020-04-01'],
    ['the home date wins even after theatrical plus 90 days', [on('DE', theatrical, '2020-01-01'), on('DE', digital, '2020-08-01')], '2020-08-01'],
    ['theatrical alone is released 90 days later', [on('DE', theatrical, '2020-01-01')], '2020-03-31'],
    ['the earlier of limited and wide theatrical counts', [on('DE', theatricalLimited, '2020-01-01'), on('DE', theatrical, '2020-02-01')], '2020-03-31'],
    ['a premiere alone is released 90 days later', [on('DE', premiere, '2020-01-01')], '2020-03-31'],
    ['a TV date stands as it is', [on('DE', tv, '2020-01-01')], '2020-01-01'],
    ['no dates is unknown', [], null],
    ["the household's country decides", [on('DE', theatrical, '2020-01-01'), on('US', digital, '2020-02-01')], '2020-03-31'],
    ['a country with no dates at all falls back to the US', [on('FR', digital, '2020-02-01'), on('US', digital, '2020-06-01')], '2020-06-01'],
    ['with neither, the earliest anywhere', [on('JP', digital, '2020-07-01'), on('FR', theatrical, '2020-01-01')], '2020-07-01'],
  ])('released: %s', (_, dates, want) => {
    expect(releasedOn(dates, 'DE')).toBe(want)
  })

  test("certification uses the country's, then the US, then the earliest anywhere", async () => {
    const { tmdb } = setup()
    const paddington = (await tmdb.movie(116149)).releaseDates
    const lost = (await tmdb.movie(77)).releaseDates
    expect(certificationFor(paddington, 'DE')).toEqual({ country: 'DE', certification: '0' })
    expect(certificationFor(paddington, 'FR')).toEqual({ country: 'US', certification: 'PG' })
    expect(certificationFor(paddington, 'GB')).toEqual({ country: 'GB', certification: 'PG' })
    expect(certificationFor(lost, 'DE')).toEqual({ country: 'US', certification: 'PG-13' })
    const neither = [on('JP', theatrical, '2020-07-01', 'G'), on('FR', theatrical, '2020-05-01', 'U'), on('US', digital, '2021-01-01')]
    expect(certificationFor(neither, 'DE')).toEqual({ country: 'FR', certification: 'U' })
    expect(certificationFor([], 'DE')).toBeNull()
  })
})

describe('errors', () => {
  test('carry a stable code', async () => {
    await expect(setup('wrong-key').tmdb.search('paddington')).rejects.toMatchObject({ code: 'auth' })
    await expect(setup().tmdb.movie(424242)).rejects.toMatchObject({ code: 'not_found' })
    const unreachable = new Tmdb({ key: () => 'k', baseUrl: 'http://127.0.0.1:1' })
    await expect(unreachable.search('x')).rejects.toMatchObject({ code: 'unavailable' })
  })

  test('report a rate limit with Retry-After', async () => {
    const tmdb = new Tmdb({ key: () => 'k', baseUrl: listen(() => new Response(null, { status: 429, headers: { 'Retry-After': '7' } })) })
    await expect(tmdb.search('x')).rejects.toMatchObject({ code: 'rate_limited', retryAfterMs: 7000 })
  })

  test('an unreadable answer is unavailable', async () => {
    const tmdb = new Tmdb({ key: () => 'k', baseUrl: listen(() => new Response('<html>')) })
    await expect(tmdb.search('x')).rejects.toMatchObject({ code: 'unavailable' })
  })

  test.each(['[]', '{}', '{"id":"603","title":"A"}'])('an answer without the record is not an empty one: %s', async (body) => {
    const tmdb = new Tmdb({ key: () => 'k', baseUrl: listen(() => new Response(body)) })
    await expect(tmdb.movie(603)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(tmdb.series(603)).rejects.toMatchObject({ code: 'unavailable' })
  })

  test('never carry the key', async () => {
    const tmdb = new Tmdb({ key: () => 'very-secret', fetch: (url) => Promise.reject(new Error(`cannot fetch ${url}`)) })
    const error = (await tmdb.search('x').catch((e: unknown) => e)) as MetadataError
    expect(error.code).toBe('unavailable')
    expect(error.message).not.toContain('very-secret')
  })

  test("the caller's abort is not the provider's failure", async () => {
    const { tmdb } = setup()
    const error = await tmdb.search('x', AbortSignal.abort()).catch((e: unknown) => e)
    expect(error).not.toBeInstanceOf(MetadataError)
    expect(standingOf(error).counts).toBe(false)
  })

  test('no key sends nothing', async () => {
    const { fake, tmdb } = setup('')
    await expect(tmdb.search('paddington')).rejects.toMatchObject({ code: 'auth' })
    expect(fake.requests).toHaveLength(0)
  })

  test.each<[string, unknown, object]>([
    ['a good call', undefined, { counts: true, failing: false }],
    ['not found says nothing wrong', new MetadataError('not_found', ''), { counts: true, failing: false }],
    ['a rate limit is ignored', new MetadataError('rate_limited', ''), { counts: false, failing: false }],
    ["a foreign error is not the provider's", new Error('x'), { counts: false, failing: false }],
    ['a refused key', new MetadataError('auth', 'bad key'), { counts: true, failing: true, auth: true, message: 'bad key' }],
    ['an outage', new MetadataError('unavailable', '502'), { counts: true, failing: true, auth: false, message: '502' }],
  ])('standing: %s', (_, error, want) => {
    expect(standingOf(error)).toMatchObject(want)
  })
})

describe('the clock', () => {
  const sent = Date.parse('2026-11-01T12:00:10Z')
  const header = { Date: 'Sun, 01 Nov 2026 12:00:00 GMT' }

  test('reads the Date header and corrects for Age and the trip there', () => {
    expect(clockOf(new Headers(header), sent, sent + 2000)).toEqual({ reference: new Date('2026-11-01T12:00:00Z'), local: new Date(sent + 1000) })
    expect(clockOf(new Headers({ ...header, Age: '9' }), sent, sent + 2000)?.reference).toEqual(new Date('2026-11-01T12:00:09Z'))
    expect(clockOf(new Headers(), sent, sent)).toBeNull()
    expect(clockOf(new Headers({ Date: 'yesterday-ish' }), sent, sent)).toBeNull()
  })

  test('is reported on every answer, even a refusal', async () => {
    const heard: Date[] = []
    const { tmdb } = setup('wrong', { onClock: (reference, local) => heard.push(reference, local) })
    await expect(tmdb.search('paddington')).rejects.toBeInstanceOf(MetadataError)
    expect(heard).toHaveLength(2)
    expect(Math.abs(Date.now() - heard[0]!.getTime())).toBeLessThan(60_000)
  })
})
