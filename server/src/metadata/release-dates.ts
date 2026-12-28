import { releaseType, type ReleaseDate, type ReleaseType } from './types.ts'

// The lookups here share one fallback: the country asked for, then the US, then anywhere.

/** How long after a theatrical release a Movie with no digital or physical date is taken to be available. */
const theatricalToHomeDays = 90

const earliest = (dates: ReleaseDate[]): ReleaseDate | undefined => dates.reduce<ReleaseDate | undefined>((best, d) => (!best || d.date < best.date ? d : best), undefined)

/** The date of one release type for a country, with that fallback. */
export function dateOf(dates: ReleaseDate[], type: ReleaseType, country: string): string | null {
  const ofType = dates.filter((d) => d.type === type)
  const best = earliest(ofType.filter((d) => d.country === country)) ?? earliest(ofType.filter((d) => d.country === 'US')) ?? earliest(ofType)
  return best?.date ?? null
}

/** The dates of the country, or of the US if the country has none, or else all of them. */
export function scopeFor(dates: ReleaseDate[], country: string): ReleaseDate[] {
  for (const wanted of [country, 'US']) {
    const own = dates.filter((d) => d.country === wanted)
    if (own.length > 0) return own
  }
  return dates
}

function addDays(day: string, days: number): string {
  const at = new Date(`${day}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

/**
 * The day the Movie became searchable in a country: its earliest digital or physical date, else its theatrical date
 * plus 90 days, else its premiere plus 90 days, else its TV date. All of it is read in one country: the one asked for,
 * or the US only when that country has no dates at all, or else any.
 */
export function releasedOn(dates: ReleaseDate[], country: string): string | null {
  const scope = scopeFor(dates, country)
  const first = (...types: ReleaseType[]) => earliest(scope.filter((d) => types.includes(d.type)))?.date
  const home = first(releaseType.digital, releaseType.physical)
  if (home) return home
  const cinema = first(releaseType.theatricalLimited, releaseType.theatrical) ?? first(releaseType.premiere)
  if (cinema) return addDays(cinema, theatricalToHomeDays)
  return first(releaseType.tv) ?? null
}

/**
 * The certification to read for a country, and the country it was read in: the country's own, else the US, else the
 * earliest-released one anywhere. A rating means something only in its country.
 */
export function certificationFor(dates: ReleaseDate[], country: string): { country: string; certification: string } | null {
  const certified = dates.filter((d) => d.certification)
  const best = earliest(certified.filter((d) => d.country === country)) ?? earliest(certified.filter((d) => d.country === 'US')) ?? earliest(certified)
  return best ? { country: best.country, certification: best.certification! } : null
}
