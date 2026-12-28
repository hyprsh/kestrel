export type Kind = "movie" | "series";

/** TMDB's audience rating: the average of its users' votes out of 10. No votes means not rated. */
export interface AudienceRating {
  average: number;
  votes: number;
}

/** One hit of the add-search. */
export interface SearchResult {
  kind: Kind;
  tmdbId: number;
  title: string;
  originalTitle: string;
  year: number | null;
  posterPath: string | null;
  overview: string;
  rating: AudienceRating;
  /** ISO 3166-1 alpha-2; only a Series' search hit carries one. */
  originCountry: string | null;
}

/** TMDB's release-date types. */
export const releaseType = {
  premiere: 1,
  theatricalLimited: 2,
  theatrical: 3,
  digital: 4,
  physical: 5,
  tv: 6,
} as const;

export type ReleaseType = (typeof releaseType)[keyof typeof releaseType];

/** One dated, certified release of a Title in a country. */
export interface ReleaseDate {
  /** ISO 3166-1 alpha-2. */
  country: string;
  type: ReleaseType;
  /** `YYYY-MM-DD`; "" for a Series' content rating without a first air date. */
  date: string;
  certification: string | null;
}

/** An alternative title in a country. */
export interface Alias {
  country: string;
  title: string;
}

/** A title in a language (ISO 639-1). */
export interface Translation {
  language: string;
  country: string;
  title: string;
}

interface TitleDetails {
  tmdbId: number;
  imdbId: string | null;
  /** English. */
  title: string;
  originalTitle: string;
  /** ISO 639-1. */
  originalLanguage: string | null;
  year: number | null;
  /** Minutes; for a Series, of a typical episode. */
  runtime: number | null;
  overview: string;
  posterPath: string | null;
  rating: AudienceRating;
  aliases: Alias[];
  translations: Translation[];
  /** TMDB's genre names, in its order. */
  genres: string[];
}

/** Everything Kestrel keeps about a Movie from TMDB. */
export interface MovieDetails extends TitleDetails {
  releaseDates: ReleaseDate[];
}

/** Everything Kestrel keeps about a Series from TMDB. Its seasons and episodes come from TheTVDB. */
export interface SeriesDetails extends TitleDetails {
  /** Null when TMDB does not know it. */
  tvdbId: number | null;
  /** The TV content rating of each country, as `tv`-typed release dates dated by the first air date. */
  ratings: ReleaseDate[];
  /** The network it first aired on. */
  network: string | null;
  /** The first origin country, ISO 3166-1 alpha-2. */
  country: string | null;
}

/** A TMDB series' ids elsewhere. */
export interface ExternalIds {
  tvdbId: number | null;
  imdbId: string | null;
}

/** What tells two search results apart beyond their title. */
export interface Brief {
  /** The network of a Series, or the first production company of a Movie. */
  network: string | null;
  /** ISO 3166-1 alpha-2. */
  country: string | null;
  seasons: number | null;
  /** Minutes: a Movie's, or a typical episode's. */
  runtime: number | null;
}

/** A Title's name in a language (ISO 639-1), or null when TMDB has no translation. */
export function titleIn(
  details: { translations: Translation[] },
  language: string,
): string | null {
  const wanted = language.toLowerCase();
  return (
    details.translations.find(
      (t) => t.language.toLowerCase() === wanted && t.title !== "",
    )?.title ?? null
  );
}
