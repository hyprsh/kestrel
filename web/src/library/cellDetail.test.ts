import { describe, expect, it } from 'bun:test'
import { queueItem } from '../test/queue'
import { cell, episode, episodeFile } from '../test/series'
import { cellText, expandCodes, grabOf, grabsByEpisode } from './cellDetail'

const now = Date.parse('2026-10-31T12:00:00Z')
const ep = (over = {}) => episode(1, 5, 5, 'Dead Freight', { air_date: '2026-10-28', ...over })
const text = (c: ReturnType<typeof cell> | null, e = ep(), grab?: ReturnType<typeof queueItem>) => cellText(c, e, grab, 'label', now)

describe('cellText', () => {
  it('says nothing for a Slot without a Version', () => {
    expect(text(null)).toBeNull()
  })

  it('gives a filled cell its file’s resolution and size', () => {
    const file = episodeFile({ id: 1, path: '/tv/x.mkv', size: 3.2 * 1024 ** 3, quality: 'WEBDL-1080p', episode_ids: [1] })
    expect(text(cell('filled', 100, file))).toBe('1080p · 3.2 GB')
    expect(text(cell('filled'))).toBe('label')
  })

  it('says how many days a Wanted episode has been out', () => {
    expect(text(cell('wanted'))).toBe('Wanted · 3 d')
    expect(text(cell('wanted'), ep({ air_date: null }))).toBe('label')
  })

  it('shows a download’s progress and time left, and Importing once it is imported', () => {
    const grab = queueItem({ phase: 'downloading', bytes_total: 1000, bytes_left: 600, eta: 780 })
    expect(text(cell('downloading'), ep(), grab)).toBe('40% · 13 min')
    expect(text(cell('downloading'), ep(), { ...grab, phase: 'importing' })).toBe('Importing')
    expect(text(cell('downloading'))).toBe('label')
  })

  it('gives an unreleased episode its air date, or says it is not aired', () => {
    expect(text(cell('unreleased'), ep({ air_date: '2026-11-04' }))).toBe('Nov 4')
    expect(text(cell('unreleased'), ep({ air_date: null }))).toBe('Not aired')
  })
})

describe('grabsByEpisode', () => {
  it('finds the Grab of an episode by Slot and code, of the one Title only', () => {
    const grab = queueItem({ title_id: 7, slot: 'standard', episodes: ['S05E05', 'S05E06'] })
    const grabs = grabsByEpisode([grab, queueItem({ title_id: 8, slot: 'standard', episodes: ['S05E05'], grab_id: 2 })], 7)
    expect(grabOf(grabs, 'standard', ep())).toBe(grab)
    expect(grabOf(grabs, '4k', ep())).toBeUndefined()
  })

  it('spells out the run of a season pack, so each covered cell gets the Grab’s percentage and time left', () => {
    const grab = queueItem({ title_id: 7, slot: 'standard', episodes: ['S05E01-E16'], bytes_total: 100, bytes_left: 60, eta: 780 })
    const grabs = grabsByEpisode([grab], 7)
    expect(grabOf(grabs, 'standard', ep())).toBe(grab)
    expect(grabOf(grabs, 'standard', ep({ number: 16 }))).toBe(grab)
    expect(grabOf(grabs, 'standard', ep({ number: 17 }))).toBeUndefined()
    expect(text(cell('downloading'), ep(), grabOf(grabs, 'standard', ep()))).toBe('40% · 13 min')
  })

  it('still reads single episodes by their code', () => {
    const grab = queueItem({ title_id: 7, slot: 'standard', episodes: ['S05E05'], bytes_total: 100, bytes_left: 60, eta: 780 })
    expect(text(cell('downloading'), ep(), grabOf(grabsByEpisode([grab], 7), 'standard', ep()))).toBe('40% · 13 min')
  })
})

describe('expandCodes', () => {
  it('spells out a run and keeps single codes', () => {
    expect(expandCodes(['S05E09-E11', 'S02E03'])).toEqual(['S05E09', 'S05E10', 'S05E11', 'S02E03'])
  })
})
