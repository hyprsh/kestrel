import { MetadataError } from "./error.ts";
import { getJson, type Fetch } from "./http.ts";
import {
  calendarDay,
  number,
  object,
  objects,
  positive,
  recordId,
  strings,
  text,
  textOrNull,
  type Json,
} from "./read.ts";
import type {
  AudienceRating,
  Brief,
  ExternalIds,
  Kind,
  MovieDetails,
  ReleaseDate,
  ReleaseType,
  SearchResult,
  SeriesDetails,
} from "./types.ts";

/** What callers need of TMDB; `Tmdb` satisfies it and tests can swap it. */
export interface TmdbProvider {
  /** The add-search: one query across Movies and Series, in English. */
  search(query: string, signal?: AbortSignal): Promise<SearchResult[]>;
  movie(id: number, signal?: AbortSignal): Promise<MovieDetails>;
  series(id: number, signal?: AbortSignal): Promise<SeriesDetails>;
  /** The cheap TMDB-to-TheTVDB bridge call used per search result. */
  seriesExternalIds(id: number, signal?: AbortSignal): Promise<ExternalIds>;
  /** From a light details call, cached for a day. */
  brief(kind: Kind, id: number, signal?: AbortSignal): Promise<Brief>;
  findMovieByImdb(imdbId: string, signal?: AbortSignal): Promise<number | null>;
  findSeriesByImdb(
    imdbId: string,
    signal?: AbortSignal,
  ): Promise<number | null>;
  findSeriesByTvdb(
    tvdbId: number,
    signal?: AbortSignal,
  ): Promise<number | null>;
  /** The URL of an image at a TMDB size such as "w92". */
  imageUrl(posterPath: string | null, size: string): string | null;
  /** The ids whose data changed since a time. TMDB keeps a window of 14 days. */
  changes(kind: Kind, since: Date, signal?: AbortSignal): Promise<number[]>;
}

export interface TmdbOptions {
  /** The API key for a call; "" when none is configured. */
  key: () => string | Promise<string>;
  baseUrl?: string;
  imageBase?: string;
  fetch?: Fetch;
  /** Hears what TMDB's clock said at every answer, beside the local time that matches: see `clockOf`. */
  onClock?: (reference: Date, local: Date) => void;
  /** Hears how every call went: with nothing for a good one, else with what was thrown. */
  onCall?: (error?: unknown) => void;
  now?: () => number;
  /** The TheTVDB ids set by hand, which win over TMDB's own. */
  links?: {
    tvdbOf(tmdbId: number): number | null;
    tmdbOf(tvdbId: number): number | null;
  };
}

export const tmdbImageBase = "https://image.tmdb.org/t/p";

const briefTtlMs = 24 * 60 * 60 * 1000;
const briefCap = 512;
/** A hard stop against a provider that never ends its pages. */
const maxChangePages = 100;

/** The TMDB v3 client. It sends the key as `api_key`. */
export class Tmdb implements TmdbProvider {
  #key: TmdbOptions["key"];
  #base: string;
  #images: string;
  #fetch: Fetch;
  #onClock: TmdbOptions["onClock"];
  #onCall: TmdbOptions["onCall"];
  #now: () => number;
  #links: TmdbOptions["links"];
  // Briefs for a day, so typing a query again, or one letter more, asks TMDB for none of them again.
  #briefs = new Map<string, { brief: Brief; expires: number }>();

  constructor(options: TmdbOptions) {
    this.#key = options.key;
    this.#base = (options.baseUrl ?? "https://api.themoviedb.org/3").replace(
      /\/+$/,
      "",
    );
    this.#images = (options.imageBase ?? tmdbImageBase).replace(/\/+$/, "");
    this.#fetch = options.fetch ?? fetch;
    this.#onClock = options.onClock;
    this.#onCall = options.onCall;
    this.#now = options.now ?? Date.now;
    this.#links = options.links;
  }

  async #get(
    path: string,
    query: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<Json> {
    try {
      const answer = await this.#send(path, query, signal);
      this.#onCall?.();
      return answer;
    } catch (error) {
      this.#onCall?.(error);
      throw error;
    }
  }

  async #send(
    path: string,
    query: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<Json> {
    const key = await this.#key();
    if (!key) throw new MetadataError("auth", "no TMDB API key is configured");
    const sent = this.#now();
    const answer = await getJson({
      provider: "TMDB",
      fetch: this.#fetch,
      url: `${this.#base}${path}?${new URLSearchParams({ ...query, api_key: key })}`,
      init: { headers: { Accept: "application/json" } },
      signal,
      secret: key,
      onResponse: (response) => {
        const clock =
          this.#onClock && clockOf(response.headers, sent, this.#now());
        if (clock) this.#onClock?.(clock.reference, clock.local);
      },
    });
    return object(answer);
  }

  imageUrl(posterPath: string | null, size: string): string | null {
    return posterPath
      ? `${this.#images}/${size}/${posterPath.replace(/^\/+/, "")}`
      : null;
  }

  async search(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
    const answer = await this.#get(
      "/search/multi",
      { query, language: "en-US", include_adult: "false" },
      signal,
    );
    return objects(answer.results).flatMap((r): SearchResult[] => {
      if (r.media_type !== "movie" && r.media_type !== "tv") return []; // People and whatever else TMDB finds
      const movie = r.media_type === "movie";
      return [
        {
          kind: movie ? "movie" : "series",
          tmdbId: number(r.id),
          title: text(movie ? r.title : r.name),
          originalTitle: text(movie ? r.original_title : r.original_name),
          year: year(movie ? r.release_date : r.first_air_date),
          posterPath: textOrNull(r.poster_path),
          overview: text(r.overview),
          rating: rating(r),
          originCountry: movie ? null : (strings(r.origin_country)[0] ?? null),
        },
      ];
    });
  }

  findMovieByImdb(
    imdbId: string,
    signal?: AbortSignal,
  ): Promise<number | null> {
    return this.#find(imdbId, "imdb_id", "movie_results", signal);
  }

  findSeriesByImdb(
    imdbId: string,
    signal?: AbortSignal,
  ): Promise<number | null> {
    return this.#find(imdbId, "imdb_id", "tv_results", signal);
  }

  async findSeriesByTvdb(
    tvdbId: number,
    signal?: AbortSignal,
  ): Promise<number | null> {
    return (
      this.#links?.tmdbOf(tvdbId) ??
      this.#find(String(tvdbId), "tvdb_id", "tv_results", signal)
    );
  }

  async #find(
    id: string,
    source: string,
    results: string,
    signal?: AbortSignal,
  ): Promise<number | null> {
    const answer = await this.#get(
      `/find/${encodeURIComponent(id)}`,
      { external_source: source },
      signal,
    );
    return positive(objects(answer[results])[0]?.id);
  }

  async movie(id: number, signal?: AbortSignal): Promise<MovieDetails> {
    const r = await this.#get(
      `/movie/${id}`,
      {
        language: "en-US",
        append_to_response:
          "release_dates,alternative_titles,translations,external_ids",
      },
      signal,
    );
    const releaseDates = objects(object(r.release_dates).results).flatMap(
      (country) =>
        objects(country.release_dates).flatMap((entry): ReleaseDate[] => {
          const at = Date.parse(text(entry.release_date));
          const type = number(entry.type);
          if (
            Number.isNaN(at) ||
            !Number.isInteger(type) ||
            type < 1 ||
            type > 6
          )
            return [];
          return [
            {
              country: text(country.iso_3166_1),
              type: type as ReleaseType,
              date: new Date(at).toISOString().slice(0, 10),
              certification: textOrNull(entry.certification),
            },
          ];
        }),
    );
    return {
      tmdbId: recordId("TMDB", r),
      imdbId:
        textOrNull(r.imdb_id) ?? textOrNull(object(r.external_ids).imdb_id),
      title: text(r.title),
      originalTitle: text(r.original_title),
      originalLanguage: textOrNull(r.original_language),
      year: year(r.release_date),
      runtime: positive(r.runtime),
      overview: text(r.overview),
      posterPath: textOrNull(r.poster_path),
      rating: rating(r),
      releaseDates,
      aliases: objects(object(r.alternative_titles).titles).map((a) => ({
        country: text(a.iso_3166_1),
        title: text(a.title),
      })),
      translations: translations(r, "title"),
      genres: names(r.genres),
    };
  }

  async series(id: number, signal?: AbortSignal): Promise<SeriesDetails> {
    const r = await this.#get(
      `/tv/${id}`,
      {
        language: "en-US",
        append_to_response:
          "external_ids,alternative_titles,translations,content_ratings",
      },
      signal,
    );
    const external = object(r.external_ids);
    const firstAired = calendarDay(r.first_air_date) ?? "";
    return {
      tmdbId: recordId("TMDB", r),
      tvdbId: this.#links?.tvdbOf(id) ?? positive(external.tvdb_id),
      imdbId: textOrNull(external.imdb_id),
      title: text(r.name),
      originalTitle: text(r.original_name),
      originalLanguage: textOrNull(r.original_language),
      year: year(r.first_air_date),
      runtime: positive(
        (Array.isArray(r.episode_run_time) ? r.episode_run_time : [])[0],
      ),
      overview: text(r.overview),
      posterPath: textOrNull(r.poster_path),
      rating: rating(r),
      ratings: objects(object(r.content_ratings).results)
        .filter((c) => text(c.rating) !== "")
        .map((c) => ({
          country: text(c.iso_3166_1),
          type: 6,
          date: firstAired,
          certification: text(c.rating),
        })),
      aliases: objects(object(r.alternative_titles).results).map((a) => ({
        country: text(a.iso_3166_1),
        title: text(a.title),
      })),
      translations: translations(r, "name"),
      genres: names(r.genres),
      network: names(r.networks)[0] ?? null,
      country: strings(r.origin_country)[0] ?? null,
    };
  }

  async seriesExternalIds(
    id: number,
    signal?: AbortSignal,
  ): Promise<ExternalIds> {
    const r = await this.#get(`/tv/${id}/external_ids`, {}, signal);
    return {
      tvdbId: this.#links?.tvdbOf(id) ?? positive(r.tvdb_id),
      imdbId: textOrNull(r.imdb_id),
    };
  }

  async brief(kind: Kind, id: number, signal?: AbortSignal): Promise<Brief> {
    const cacheKey = `${kind}-${id}`;
    const cached = this.#briefs.get(cacheKey);
    if (cached && cached.expires >= this.#now()) return cached.brief;

    const r = await this.#get(
      `/${kind === "series" ? "tv" : "movie"}/${id}`,
      { language: "en-US" },
      signal,
    );
    const origin = strings(r.origin_country)[0];
    const brief: Brief =
      kind === "series"
        ? {
            network: names(r.networks)[0] ?? null,
            country: origin ?? null,
            seasons: positive(r.number_of_seasons),
            runtime: positive(
              (Array.isArray(r.episode_run_time) ? r.episode_run_time : [])[0],
            ),
          }
        : {
            network: names(r.production_companies)[0] ?? null,
            country:
              origin ??
              textOrNull(objects(r.production_countries)[0]?.iso_3166_1),
            seasons: null,
            runtime: positive(r.runtime),
          };
    this.#remember(cacheKey, brief);
    return brief;
  }

  #remember(key: string, brief: Brief) {
    const now = this.#now();
    if (this.#briefs.size >= briefCap) {
      for (const [k, entry] of this.#briefs)
        if (entry.expires < now) this.#briefs.delete(k);
      if (this.#briefs.size >= briefCap) this.#briefs.clear();
    }
    this.#briefs.set(key, { brief, expires: now + briefTtlMs });
  }

  async changes(
    kind: Kind,
    since: Date,
    signal?: AbortSignal,
  ): Promise<number[]> {
    const day = (at: number) => new Date(at).toISOString().slice(0, 10);
    const ids: number[] = [];
    for (let page = 1; page <= maxChangePages; page++) {
      const query = {
        start_date: day(since.getTime()),
        end_date: day(this.#now() + 24 * 60 * 60 * 1000),
        page: String(page),
      };
      const answer = await this.#get(
        `/${kind === "series" ? "tv" : "movie"}/changes`,
        query,
        signal,
      );
      for (const r of objects(answer.results)) ids.push(number(r.id));
      if (page >= number(answer.total_pages)) break;
    }
    return ids;
  }
}

const rating = (r: Json): AudienceRating => ({
  average: number(r.vote_average),
  votes: number(r.vote_count),
});

const year = (date: unknown): number | null =>
  positive(Number(/^\d{4}/.exec(text(date))?.[0] ?? 0));

/** The non-empty `name`s of a list, such as genres or networks. */
const names = (list: unknown): string[] =>
  objects(list)
    .map((x) => text(x.name))
    .filter((name) => name !== "");

/** A Movie's translations call the title `title`, a Series' `name`. */
const translations = (r: Json, field: "title" | "name") =>
  objects(object(r.translations).translations).map((t) => ({
    language: text(t.iso_639_1),
    country: text(t.iso_3166_1),
    title: text(object(t.data)[field]),
  }));

/**
 * The time a server's answer says it is, from its Date header (whole seconds) plus Age when a cache served it, and the
 * local time that matches: halfway between sending the request and getting the answer, so the trip does not count as
 * drift. Null when the header is missing or unreadable.
 */
export function clockOf(
  headers: Headers,
  sent: number,
  received: number,
): { reference: Date; local: Date } | null {
  const date = Date.parse(headers.get("Date") ?? "");
  if (Number.isNaN(date)) return null;
  const age = Number(headers.get("Age")?.trim() || 0);
  return {
    reference: new Date(
      date + (Number.isInteger(age) && age > 0 ? age * 1000 : 0),
    ),
    local: new Date(sent + (received - sent) / 2),
  };
}
