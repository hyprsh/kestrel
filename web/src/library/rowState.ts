// What a Library row says about its Title besides its name: one line on why it is in its state
// ("Long Missing · Wanted for 96 days", "S02: 2 Wanted, 1 downloading"), toned by that state, the
// Slot dots with the Grabs on their way counted in, and the poster badge of the grid. It reads the
// row (GET /titles) and the Title's Grabs in the queue (GET /queue, kept live by the stream), so a
// download's progress moves without the Library being fetched again.
import type { TitleRow } from '../api/queries'
import type { QueueItem } from '../api/queue'
import { percent, plural } from '../format'
import { ago, clockTime, span } from '../time'
import { expandCodes } from './cellDetail'
import { size as bytes } from './bits'
import { shownState } from '../ui/slotState'

export type Tone = 'error' | 'warning' | 'info' | 'quiet'

/** The text class of each tone. */
export const toneText: Record<Tone, string> = { error: 'text-destructive', warning: 'text-amber-700 dark:text-amber-400', info: 'text-blue-700 dark:text-blue-400', quiet: 'text-muted-foreground' }

const DAY = 24 * 60 * 60 * 1000

/** "12 days", or "5 h" under a day. */
function days(ms: number): string {
  const n = Math.floor(ms / DAY)
  return n < 1 ? span(ms) : `${n} ${n === 1 ? 'day' : 'days'}`
}

/** "last searched 14:02" today, "last searched 3 d 4 h ago" before, "not searched yet" when never. */
function searched(iso: string | null, now: number): string {
  if (!iso) return 'not searched yet'
  return now - Date.parse(iso) < 12 * 60 * 60 * 1000 ? `last searched ${clockTime(iso)}` : `last searched ${ago(iso, now)}`
}

/** "S02" */
const season = (n: number) => `S${String(n).padStart(2, '0')}`

/** The seasons Wanted episodes are in: "S02", "S01, S03" or, past three, "4 seasons". */
function seasons(ns: number[]): string {
  return ns.length > 3 ? `${ns.length} seasons` : ns.map(season).join(', ')
}

/** A Grab's progress in a word or two: "64% · 6 min left", "queued", "paused". */
function progress(g: QueueItem): string {
  if (g.stuck) return 'taking longer than usual'
  switch (g.phase) {
    case 'downloading': {
      const pct = percent(g.bytes_total, g.bytes_left)
      return [pct === null ? null : `${pct}%`, g.eta ? `${span(g.eta * 1000)} left` : null].filter(Boolean).join(' · ') || 'starting'
    }
    case 'queued':
      return 'queued'
    case 'paused':
      return 'paused'
    case 'post_processing':
      return 'unpacking'
    case 'importing':
      return 'importing'
  }
  return g.phase
}

/** The episodes a Series Grab covers, short: "S03E07", or "S03E01–S03E10" for several. */
function episodes(g: QueueItem): string {
  const e = g.episodes
  return e.length <= 1 ? (e[0] ?? 'Episodes') : `${e[0]}–${e[e.length - 1]}`
}

/** The Title's Versions with their Slots, in Slot order, in the state the Title's monitoring leaves them (see shownState). */
const kept = (r: TitleRow) => r.slot_states.map((v) => ({ slot: v.slot as string, v: { ...v, state: shownState(v.state, r.monitored) } }))

/** Whether a Grab fills a Version that has nothing yet (or a misfit), rather than Upgrading a file. */
const filling = (g: QueueItem) => !g.is_upgrade

/** `short` is the form the row falls back to when `text` does not fit its width; `text` is then its tooltip. */
export type StateLine = { text: string; tone: Tone; short?: string }

/** "10 d", "5 h": a span of time as short as the Library's rows need it. */
function shortDays(ms: number): string {
  const n = Math.floor(ms / DAY)
  return n < 1 ? span(ms) : `${n} d`
}

/**
 * Why the Title is where it is, in one line. In order: a Series' Wanted episodes (with the downloading ones), a Grab
 * on its way, Long Missing, Wanted (with when Kestrel last looked), not out yet, not monitored, and else what it holds.
 */
export function stateLine(r: TitleRow, grabs: readonly QueueItem[], now: number, opts: { size?: boolean } = {}): StateLine {
  const vs = kept(r)
  const two = vs.length > 1
  const w = r.wanted_episodes
  if (r.kind === 'series' && w && w.wanted > 0) {
    // A season pack that also holds filled episodes counts as an Upgrade, so any Grab counts here; the Wanted ones are all that can be downloading.
    const downloading = Math.min(w.wanted, new Set(grabs.flatMap((g) => expandCodes(g.episodes))).size)
    const text = `${seasons(w.seasons)}: ${w.wanted} Wanted${downloading > 0 ? `, ${downloading} downloading` : ''}`
    // Short: the downloading ones as an arrow, and a Long Missing line drops the seasons ("Long Missing · 46 Wanted").
    const count = `${w.wanted} Wanted${downloading > 0 ? ` \u00b7 ${downloading} \u2193` : ''}`
    if (w.long_missing > 0) return { text: `Long Missing · ${text}`, tone: 'error', short: `Long Missing · ${count}` }
    return { text, tone: 'warning', ...(downloading > 0 && { short: `${seasons(w.seasons)}: ${count}` }) }
  }
  const [g] = grabs
  if (g) {
    const verb = g.is_upgrade ? 'upgrading' : 'downloading'
    const what = r.kind === 'series' ? episodes(g) : two && g.slot ? (r.slot_states.find((s) => s.slot === g.slot)?.label ?? null) : null
    const lead = what ? `${what} ${verb}` : verb[0].toUpperCase() + verb.slice(1)
    const pct = g.phase === 'downloading' ? percent(g.bytes_total, g.bytes_left) : null
    const text = `${lead} · ${progress(g)}`
    const short = pct === null || g.stuck ? text : `${lead} · ${pct}%`
    return { text, tone: 'info', ...(short !== text && { short }) }
  }
  if (!r.monitored) return { text: 'Not monitored', tone: 'quiet' }
  const long = vs.filter((x) => x.v.long_missing)
  const wanted = vs.filter((x) => x.v.state === 'wanted')
  // A Slot is named when only some of the Title's Versions are in the state.
  const which = (some: typeof vs) => (two && some.length < vs.length ? `${some[0].v.label} ` : '')
  if (long.length > 0) {
    const ms = now - Date.parse(r.wanted_since ?? r.added_at)
    return { text: `Long Missing · ${which(long)}Wanted for ${days(ms)}`, tone: 'error', short: `Long Missing · ${which(long)}${shortDays(ms)}` }
  }
  if (wanted.length > 0) {
    const since = r.wanted_since ? `Wanted for ${days(now - Date.parse(r.wanted_since))}` : 'Wanted'
    const shortSince = r.wanted_since ? `Wanted \u00b7 ${shortDays(now - Date.parse(r.wanted_since))}` : 'Wanted'
    return { text: `${which(wanted)}${since} · ${searched(r.searched_at, now)}`, tone: 'warning', short: `${which(wanted)}${shortSince}` }
  }
  if (vs.length > 0 && vs.every((x) => x.v.state === 'unmonitored')) return { text: 'Not monitored', tone: 'quiet' }
  if (vs.some((x) => x.v.state === 'unreleased') && !vs.some((x) => x.v.state === 'filled')) return { text: 'Not out yet', tone: 'quiet' }
  const upgrading = vs.filter((x) => x.v.upgrade_wanted)
  if (upgrading.length > 0) {
    // Series: how many episodes sit below the Profile's cutoff; a Movie names the Slot when only some of its Versions do.
    const episodes = upgrading.reduce((n, x) => n + (x.v.episodes_upgrade ?? 0), 0)
    const text = r.kind === 'series' && episodes > 0 ? `Upgrade wanted \u00b7 ${plural(episodes, 'episode')} below cutoff` : `${which(upgrading)}Upgrade wanted \u00b7 below cutoff`.trim()
    const short = r.kind === 'series' && episodes > 0 ? `Upgrade wanted \u00b7 ${episodes} ${episodes === 1 ? 'ep' : 'eps'}` : `${which(upgrading)}Upgrade wanted`.trim()
    return { text: text[0].toUpperCase() + text.slice(1), tone: 'warning', short: short[0].toUpperCase() + short.slice(1) }
  }
  return { text: holding(r, vs, now, opts.size ?? false), tone: 'quiet' }
}

/**
 * What a Title that wants nothing holds: its Primary-Language title when it differs, its filled Slots (named when it
 * keeps two), its size, and when it was added if lately; "Filled" when none of that says anything.
 */
function holding(r: TitleRow, vs: ReturnType<typeof kept>, now: number, withSize: boolean): string {
  const filled = vs.filter((x) => x.v.state === 'filled').map((x) => x.v.label)
  const slots = vs.length > 1 && filled.length > 0 ? (filled.length === vs.length ? filled.join(' & ') : `${filled.join(' & ')} filled`) : null
  const added = now - Date.parse(r.added_at) < 7 * DAY ? `added ${ago(r.added_at, now)}` : null
  const parts = [r.primary_title !== r.title ? r.primary_title : null, slots, withSize && r.size > 0 ? bytes(r.size) : null, added]
  const text = parts.filter(Boolean).join(' · ')
  return text ? text[0].toUpperCase() + text.slice(1) : 'Filled'
}

/** Whether a Title is monitored, as GET /titles says: a Movie's flag, a Series' mode not being Not monitored. */
export const isMonitoredRow = (r: TitleRow) => r.monitored

/** The Slots as the chips show them, in Slot order: a Wanted Version a Grab is filling is downloading. */
export function shownSlots(r: TitleRow, grabs: readonly QueueItem[]): TitleRow['slot_states'] {
  return r.slot_states.map((v) => (v.state === 'wanted' && grabs.some((g) => g.slot === v.slot && filling(g)) ? { ...v, state: 'downloading' } : { ...v, state: shownState(v.state, r.monitored) }))
}

/** The grid's poster badge: Long Missing, or how far a Grab has got. */
export function posterBadge(r: TitleRow, grabs: readonly QueueItem[]): { label: string; tone: 'error' | 'info' } | null {
  const [g] = grabs
  if (g) {
    const pct = g.phase === 'downloading' ? percent(g.bytes_total, g.bytes_left) : null
    return { label: pct === null ? progress(g)[0].toUpperCase() + progress(g).slice(1) : `${pct}%`, tone: 'info' }
  }
  if (kept(r).some((x) => x.v.long_missing)) return { label: 'Long Missing', tone: 'error' }
  return null
}

/** The queue's Grabs by Title, for the rows to look up. */
export function grabsByTitle(queue: readonly QueueItem[] | undefined): Map<number, QueueItem[]> {
  const out = new Map<number, QueueItem[]>()
  for (const g of queue ?? []) {
    if (g.title_id === null) continue
    out.set(g.title_id, [...(out.get(g.title_id) ?? []), g])
  }
  return out
}
