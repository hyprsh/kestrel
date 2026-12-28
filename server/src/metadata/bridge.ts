import { countryCode } from "./countries.ts";
import { MetadataError } from "./error.ts";
import { fold } from "./fold.ts";
import type { TmdbProvider } from "./tmdb.ts";
import type { TvdbCandidate, TvdbProvider } from "./tvdb.ts";
import type { SeriesDetails } from "./types.ts";

// Series episodes come from TheTVDB, so a TMDB series needs its TheTVDB id.

/** A TMDB series' TheTVDB id, or why it has none, for the lookup's `not_addable_reason`. */
export type Bridged =
  | { tvdbId: number; reason: null }
  | { tvdbId: null; reason: "not_on_tvdb" | "tvdb_unavailable" };

export type BridgedDetails = Pick<
  SeriesDetails,
  "tvdbId" | "imdbId" | "title" | "originalTitle" | "year" | "country"
>;

/**
 * The TheTVDB id of a TMDB series: the one TMDB (or the caller) knows, else the remote-id search by its IMDb id, else
 * the one TheTVDB series a title search finds with the same name, year and country. Null when it is not found.
 */
export async function tvdbIdOf(
  tvdb: TvdbProvider,
  details: BridgedDetails,
  signal?: AbortSignal,
): Promise<number | null> {
  if (details.tvdbId) return details.tvdbId;
  if (details.imdbId) {
    const id = await tvdb.seriesByImdb(details.imdbId, signal);
    if (id) return id;
  }
  const hits: TvdbCandidate[] = [];
  for (const query of new Set([details.originalTitle, details.title])) {
    if (query) hits.push(...(await tvdb.searchSeries(query, signal)));
  }
  return titleMatch(details, hits);
}

// The only candidate that has one of the series' names (ignoring case, accents and punctuation), first aired within a
// year of it (both years known) and, when both name one, comes from the same country. Kestrel never guesses: none or
// several such candidates is null.
function titleMatch(
  details: BridgedDetails,
  hits: TvdbCandidate[],
): number | null {
  const names = new Set(
    [details.title, details.originalTitle]
      .map(fold)
      .filter((name) => name !== ""),
  );
  const matches = hits.filter(
    (c) =>
      c.year !== null &&
      details.year !== null &&
      Math.abs(c.year - details.year) <= 1 &&
      sameCountry(details.country, c.country) &&
      [c.name, ...c.aliases].some((name) => names.has(fold(name))),
  );
  const ids = new Set(matches.map((c) => c.id));
  return ids.size === 1 ? [...ids][0]! : null;
}

// A country missing on either side, or one that is no code, does not differ.
function sameCountry(a: string | null, b: string | null): boolean {
  const left = countryCode(a ?? "");
  const right = countryCode(b ?? "");
  return !left || !right || left === right;
}

const parallel = 8;

/**
 * Bridges every series of a search. A TMDB series that has vanished is not on TheTVDB, and a TheTVDB outage greys that
 * result out instead of failing the search. Any other TMDB error fails the lookup.
 */
export async function bridgeLookup(
  tmdb: TmdbProvider,
  tvdb: TvdbProvider,
  tmdbIds: number[],
  signal?: AbortSignal,
): Promise<Map<number, Bridged>> {
  const out = new Map<number, Bridged>();
  const one = async (tmdbId: number): Promise<Bridged> => {
    let details: BridgedDetails;
    try {
      const external = await tmdb.seriesExternalIds(tmdbId, signal);
      // The IMDb id and title search need the names, year and country.
      details = external.tvdbId
        ? {
            ...external,
            title: "",
            originalTitle: "",
            year: null,
            country: null,
          }
        : await tmdb.series(tmdbId, signal);
    } catch (error) {
      if (error instanceof MetadataError && error.code === "not_found")
        return { tvdbId: null, reason: "not_on_tvdb" };
      throw error;
    }
    try {
      const tvdbId = await tvdbIdOf(tvdb, details, signal);
      return tvdbId
        ? { tvdbId, reason: null }
        : { tvdbId: null, reason: "not_on_tvdb" };
    } catch (error) {
      signal?.throwIfAborted();
      console.warn(
        `TheTVDB lookup failed for TMDB series ${tmdbId}:`,
        error instanceof Error ? error.message : error,
      );
      return { tvdbId: null, reason: "tvdb_unavailable" };
    }
  };
  const queue = [...tmdbIds];
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift())
      out.set(id, await one(id));
  };
  await Promise.all(
    Array.from({ length: Math.min(parallel, queue.length) }, worker),
  );
  return out;
}
