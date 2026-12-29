import { MetadataError } from "./error.ts";
import { fold } from "./fold.ts";
import { type ProviderId, providerId } from "./ids.ts";
import type { TmdbProvider } from "./tmdb.ts";
import type { TvdbProvider } from "./tvdb.ts";
import type {
  Kind,
  MovieDetails,
  SearchResult,
  SeriesDetails,
} from "./types.ts";

// The add-search is TMDB's: Kestrel only makes it forgiving. It searches what was typed, so a year that is part of a
// title ("Blade Runner 2049") stays in; when TMDB finds nothing it asks once more with the query folded and any
// trailing year dropped. It ranks TMDB's results by how well they match what was typed, a trailing year breaking ties,
// and names the best one when it differs a lot, for a "Did you mean …?". An id or a link (ids.ts) is looked up instead.

/** A release year typed after the title: "dune 2021" or "dune (2021)". */
const trailingYear = /^(.*\S)\s+\(?((?:18|19|20)\d\d)\)?$/;

/** How close (0 to 1) the best result must come to the query for no "Did you mean …?". */
const unlike = 0.8;

export interface Found {
  /** Best first. */
  results: SearchResult[];
  /** The best result's title, when it differs a lot from the query. */
  didYouMean: string | null;
}

type Tmdb = Pick<
  TmdbProvider,
  | "search"
  | "movie"
  | "series"
  | "findMovieByImdb"
  | "findSeriesByImdb"
  | "findSeriesByTvdb"
>;

/** `value`, or null when the provider does not have what was asked for. */
async function known<T>(value: Promise<T>): Promise<T | null> {
  try {
    return await value;
  } catch (error) {
    if (error instanceof MetadataError && error.code === "not_found")
      return null;
    throw error;
  }
}

// The Movie, the Series or both that an id names: a TMDB id without a kind can be either.
async function byId(
  tmdb: Tmdb,
  tvdb: Pick<TvdbProvider, "seriesBySlug">,
  id: ProviderId,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  let movie: number | null = null;
  let series: number | null = null;
  if (id.source === "tmdb") {
    if (id.kind !== "series") movie = id.id;
    if (id.kind !== "movie") series = id.id;
  } else if (id.source === "imdb") {
    [movie, series] = await Promise.all([
      known(tmdb.findMovieByImdb(id.id, signal)),
      known(tmdb.findSeriesByImdb(id.id, signal)),
    ]);
  } else {
    const tvdbId =
      "id" in id ? id.id : await tvdb.seriesBySlug(id.slug, signal);
    if (tvdbId) series = await known(tmdb.findSeriesByTvdb(tvdbId, signal));
  }
  const asResult = async (kind: Kind, tmdbId: number | null) => {
    if (!tmdbId) return [];
    const d = await known<MovieDetails | SeriesDetails>(
      kind === "movie"
        ? tmdb.movie(tmdbId, signal)
        : tmdb.series(tmdbId, signal),
    );
    if (!d) return [];
    return [
      {
        kind,
        tmdbId: d.tmdbId,
        title: d.title,
        originalTitle: d.originalTitle,
        year: d.year,
        posterPath: d.posterPath,
        overview: d.overview,
        rating: d.rating,
        originCountry: "country" in d ? d.country : null,
      },
    ];
  };
  return (
    await Promise.all([asResult("movie", movie), asResult("series", series)])
  ).flat();
}

/** Runs the add-search, keeping the results `keep` wants, with at most one extra request. */
export async function find(
  tmdb: Tmdb,
  tvdb: Pick<TvdbProvider, "seriesBySlug">,
  query: string,
  keep: (result: SearchResult) => boolean = () => true,
  signal?: AbortSignal,
): Promise<Found> {
  const id = providerId(query);
  if (id)
    return {
      results: (await byId(tmdb, tvdb, id, signal)).filter(keep),
      didYouMean: null,
    };
  const match = trailingYear.exec(query);
  const bare = match?.[1] ?? query;
  const year = match ? Number(match[2]) : null;
  const search = async (q: string) =>
    (await tmdb.search(q, signal)).filter(keep);

  let found = await search(query);
  // The one retry: folded, without the year. Folding that changes nothing but case is no retry.
  const retry = fold(bare);
  if (
    found.length === 0 &&
    retry &&
    retry !== query.toLowerCase().trim().split(/\s+/).join(" ")
  )
    found = await search(retry);

  const typed: [string, string] = [fold(query), fold(bare)];
  const ranked = found
    .map((result) => ({ result, key: keyOf(typed, year, result) }))
    .sort((a, b) => compare(b.key, a.key));
  const best = ranked[0];
  return {
    results: ranked.map((r) => r.result),
    didYouMean: best && best.key.match < unlike ? best.result.title : null,
  };
}

// What orders results: how well the query, with or without its year, is found in the title, then the typed year, then
// how well the query as typed is (Blade Runner 2049 before Blade Runner), then how close the whole title is to it.
interface RankKey {
  match: number;
  year: boolean;
  whole: number;
  close: number;
}

const compare = (a: RankKey, b: RankKey) =>
  a.match - b.match ||
  Number(a.year) - Number(b.year) ||
  a.whole - b.whole ||
  a.close - b.close;

// The best key of a result's title and original title against either typed form; typed[0] is the query as typed.
function keyOf(
  typed: [string, string],
  year: number | null,
  result: SearchResult,
): RankKey {
  const key = {
    match: 0,
    year: year !== null && result.year === year,
    whole: 0,
    close: 0,
  };
  for (const title of [result.title, result.originalTitle]) {
    const t = fold(title);
    if (!t) continue;
    key.whole = Math.max(key.whole, within(typed[0], t));
    for (const q of typed) {
      key.match = Math.max(key.match, within(q, t));
      key.close = Math.max(key.close, closeness(compact(q), compact(t)));
    }
  }
  return key;
}

const compact = (s: string) => s.replaceAll(" ", "");

// How well (0 to 1) the folded query is found in the folded title: the closeness of the whole, or of each query word to
// the title word, or start of a word, it is closest to.
function within(query: string, title: string): number {
  if (compact(query) === compact(title)) return 1;
  const words = title.split(" ").map((word) => [...word]);
  const asked = query.split(" ");
  let sum = 0;
  for (const word of asked) {
    const length = [...word].length;
    sum += Math.max(
      0,
      ...words.map((w) =>
        Math.max(
          closeness(word, w.join("")),
          closeness(word, w.slice(0, length).join("")),
        ),
      ),
    );
  }
  return Math.max(
    closeness(compact(query), compact(title)),
    sum / asked.length,
  );
}

// 1 less the edits between a and b per letter of the longer one.
function closeness(a: string, b: string): number {
  const left = [...a];
  const right = [...b];
  const length = Math.max(left.length, right.length);
  return length === 0 ? 1 : 1 - edits(left, right) / length;
}

// The optimal string alignment distance: a letter added, dropped, changed, or two neighbours swapped each count one.
function edits(a: string[], b: string[]): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) =>
      i === 0 ? j : j === 0 ? i : 0,
    ),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        d[i - 1]![j]! + 1,
        d[i]![j - 1]! + 1,
        d[i - 1]![j - 1]! + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        best = Math.min(best, d[i - 2]![j - 2]! + 1);
      d[i]![j] = best;
    }
  }
  return d[a.length]![b.length]!;
}
