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
import { timezoneOfCountry } from "./timezones.ts";

/** One aired-order episode from TheTVDB. */
export interface Episode {
  id: number;
  /** 0 is Specials. */
  season: number;
  number: number;
  /** The original title, from TheTVDB's default list. */
  name: string;
  /** `YYYY-MM-DD`, or null when TheTVDB has none. */
  aired: string | null;
  overview: string;
}

/** A Series on TheTVDB with every episode in aired order, because indexers and Sonarr libraries number that way. */
export interface TvdbSeries {
  id: number;
  name: string;
  aliases: string[];
  episodes: Episode[];
  /** TheTVDB's ISO 639-2/T code ("eng"). */
  originalLanguage: string | null;
  /** "continuing", "ended" or "upcoming", as TheTVDB says. */
  status: string | null;
  network: string | null;
  /** The time of day ("21:00") the Series airs at, in `airTimezone`; both are null unless both are known. */
  airTime: string | null;
  /** The IANA zone of the Series' network, worked out from the network's (else the Series') country. */
  airTimezone: string | null;
}

/** A series TheTVDB's title search found. */
export interface TvdbCandidate {
  id: number;
  name: string;
  /** The series' other names on TheTVDB, its translations included. */
  aliases: string[];
  year: number | null;
  /** Original country, ISO 3166 alpha-3 lower-case ("deu"). */
  country: string | null;
}

/** What callers need of TheTVDB; `Tvdb` satisfies it and tests can swap it. */
export interface TvdbProvider {
  /** A Series with all episodes of the official (aired) order. */
  series(id: number, signal?: AbortSignal): Promise<TvdbSeries>;
  seriesByImdb(imdbId: string, signal?: AbortSignal): Promise<number | null>;
  /** The id of the Series a link to TheTVDB names. */
  seriesBySlug(slug: string, signal?: AbortSignal): Promise<number | null>;
  searchSeries(query: string, signal?: AbortSignal): Promise<TvdbCandidate[]>;
  /** The ids of the Series changed since a time. */
  updates(since: Date, signal?: AbortSignal): Promise<number[]>;
  /** The aired order's episode titles in a language (ISO 639-1), by episode id; untranslated episodes are missing. */
  episodeNames(
    id: number,
    language: string,
    signal?: AbortSignal,
  ): Promise<Map<number, string>>;
}

export interface TvdbOptions {
  /** The API key for a login; "" when none is configured. */
  key: () => string | Promise<string>;
  baseUrl?: string;
  fetch?: Fetch;
  /** The clock for token expiry. */
  now?: () => number;
  /** Hears how every call went: with nothing for a good one, else with what was thrown. */
  onCall?: (error?: unknown) => void;
}

// TheTVDB issues tokens valid for a month; renewing a few days early avoids racing the expiry, and a 401 triggers a
// fresh login in any case.
const tokenLifeMs = 25 * 24 * 60 * 60 * 1000;
/** A hard stop against a provider that never ends its pages. */
const maxPages = 200;
/** The Primary Languages (ISO 639-1) as TheTVDB's ISO 639-2/T codes. */
const tvdbLanguages: Record<string, string> = {
  en: "eng",
  de: "deu",
  fr: "fra",
};

/** The TheTVDB v4 client. It logs in with the API key, reuses the bearer token and logs in again when refused. */
export class Tvdb implements TvdbProvider {
  #key: TvdbOptions["key"];
  #base: string;
  #fetch: Fetch;
  #now: () => number;
  #onCall: TvdbOptions["onCall"];
  #token: { value: string; expires: number } | null = null;
  #login: Promise<string> | null = null;

  constructor(options: TvdbOptions) {
    this.#key = options.key;
    this.#base = (options.baseUrl ?? "https://api4.thetvdb.com/v4").replace(
      /\/+$/,
      "",
    );
    this.#fetch = options.fetch ?? fetch;
    this.#now = options.now ?? Date.now;
    this.#onCall = options.onCall;
  }

  async #request(
    path: string,
    init: RequestInit,
    signal?: AbortSignal,
    secret?: string,
  ): Promise<Json> {
    return object(
      await getJson({
        provider: "TheTVDB",
        fetch: this.#fetch,
        url: `${this.#base}${path}`,
        init,
        signal,
        secret,
      }),
    );
  }

  // One login at a time: calls that need a token while one is under way share it, so no caller's signal may abort it.
  #bearer(refused?: string, signal?: AbortSignal): Promise<string> {
    const token = this.#token;
    if (token && token.value !== refused && this.#now() < token.expires)
      return Promise.resolve(token.value);
    this.#login ??= this.#logIn().finally(() => {
      this.#login = null;
    });
    return abortable(this.#login, signal);
  }

  async #logIn(): Promise<string> {
    const key = await this.#key();
    if (!key)
      throw new MetadataError("auth", "no TheTVDB API key is configured");
    const answer = await this.#request(
      "/login",
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ apikey: key }),
      },
      undefined,
      key,
    );
    const value = text(object(answer.data).token);
    if (!value) throw new MetadataError("unavailable", "TheTVDB sent no token");
    this.#token = { value, expires: this.#now() + tokenLifeMs };
    return value;
  }

  // An authenticated GET; a refused token is replaced once.
  async #get(path: string, signal?: AbortSignal): Promise<Json> {
    try {
      const answer = await this.#authorized(path, signal);
      this.#onCall?.();
      return answer;
    } catch (error) {
      this.#onCall?.(error);
      throw error;
    }
  }

  async #authorized(path: string, signal?: AbortSignal): Promise<Json> {
    const send = (token: string) =>
      this.#request(
        path,
        {
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
          },
        },
        signal,
      );
    const token = await this.#bearer(undefined, signal);
    try {
      return await send(token);
    } catch (error) {
      if (!(error instanceof MetadataError) || error.code !== "auth")
        throw error;
      return send(await this.#bearer(token, signal));
    }
  }

  // Follows `links.next` of a paged list, handing each page's `data` over.
  async #pages(
    path: (page: number) => string,
    each: (data: unknown) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    for (let page = 0; page < maxPages; page++) {
      const answer = await this.#get(path(page), signal);
      each(answer.data);
      if (!text(object(answer.links).next)) return;
    }
  }

  async series(id: number, signal?: AbortSignal): Promise<TvdbSeries> {
    // The extended record is the base one plus the air time and the networks.
    const data = object(
      (await this.#get(`/series/${id}/extended?short=true`, signal)).data,
    );
    const seriesId = recordId("TheTVDB", data);
    const latest = object(data.latestNetwork);
    const network = text(latest.name) ? latest : object(data.originalNetwork);
    const zone = timezoneOfCountry(
      text(network.country) || text(data.originalCountry),
    );
    const airTime = timeOfDay(data.airsTime);
    const episodes: Episode[] = [];
    await this.#pages(
      (page) => `/series/${id}/episodes/official?page=${page}`,
      (list) => {
        // An unreadable list must not read as a Series without episodes. TheTVDB sends null for an empty one.
        const page = object(list).episodes;
        if (page !== null && !Array.isArray(page))
          throw new MetadataError(
            "unavailable",
            "TheTVDB sent an answer without the episodes",
          );
        for (const e of objects(page)) {
          episodes.push({
            id: number(e.id),
            season: number(e.seasonNumber),
            number: number(e.number),
            name: text(e.name),
            aired: calendarDay(e.aired),
            overview: text(e.overview).trim(),
          });
        }
      },
      signal,
    );
    return {
      id: seriesId,
      name: text(data.name),
      aliases: objects(data.aliases)
        .map((a) => text(a.name))
        .filter((name) => name !== ""),
      episodes,
      originalLanguage: textOrNull(data.originalLanguage),
      status: textOrNull(object(data.status).name)?.toLowerCase() ?? null,
      network: textOrNull(network.name),
      airTime: zone ? airTime : null,
      airTimezone: airTime ? zone : null,
    };
  }

  async episodeNames(
    id: number,
    language: string,
    signal?: AbortSignal,
  ): Promise<Map<number, string>> {
    const names = new Map<number, string>();
    const code = tvdbLanguages[language];
    if (!code) return names;
    await this.#pages(
      (page) => `/series/${id}/episodes/official/${code}?page=${page}`,
      (list) => {
        for (const e of objects(object(list).episodes))
          if (text(e.name)) names.set(number(e.id), text(e.name));
      },
      signal,
    );
    return names;
  }

  async seriesByImdb(
    imdbId: string,
    signal?: AbortSignal,
  ): Promise<number | null> {
    const answer = await this.#get(
      `/search/remoteid/${encodeURIComponent(imdbId)}`,
      signal,
    );
    for (const hit of objects(answer.data)) {
      const id = positive(object(hit.series).id);
      if (id) return id;
    }
    return null;
  }

  async seriesBySlug(
    slug: string,
    signal?: AbortSignal,
  ): Promise<number | null> {
    try {
      const answer = await this.#get(
        `/series/slug/${encodeURIComponent(slug)}`,
        signal,
      );
      return positive(object(answer.data).id);
    } catch (error) {
      if (error instanceof MetadataError && error.code === "not_found")
        return null;
      throw error;
    }
  }

  async searchSeries(
    query: string,
    signal?: AbortSignal,
  ): Promise<TvdbCandidate[]> {
    const answer = await this.#get(
      `/search?${new URLSearchParams({ query, type: "series" })}`,
      signal,
    );
    return objects(answer.data).flatMap((d): TvdbCandidate[] => {
      const id = positive(Number(d.tvdb_id));
      if (!id) return [];
      const translations = strings(Object.values(object(d.translations)));
      return [
        {
          id,
          name: text(d.name),
          aliases: [...strings(d.aliases), ...translations],
          year: positive(Number(d.year)),
          country: textOrNull(d.country),
        },
      ];
    });
  }

  async updates(since: Date, signal?: AbortSignal): Promise<number[]> {
    const ids = new Set<number>();
    const query = `since=${Math.floor(since.getTime() / 1000)}&type=series&action=update`;
    await this.#pages(
      (page) => `/updates?${query}&page=${page}`,
      (list) => {
        for (const d of objects(list)) {
          const id = positive(
            d.recordType !== "series" && positive(d.seriesId)
              ? d.seriesId
              : d.recordId,
          );
          if (id) ids.add(id);
        }
      },
      signal,
    );
    return [...ids];
  }
}

// Waits for `promise`, or stops waiting when the caller aborts. The work behind it carries on.
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

/** TheTVDB's "21:00" as "HH:MM", or null for anything else. */
function timeOfDay(v: unknown): string | null {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(text(v).trim());
  return match && Number(match[1]) < 24
    ? `${match[1]!.padStart(2, "0")}:${match[2]}`
    : null;
}

export interface LocalisedEpisode extends Episode {
  /**
   * The title in the Primary Language, with `name` standing in where TheTVDB has no translation. Null when the
   * translated titles could not be fetched: an add then shows `name`, and a refresh keeps the stored title.
   */
  primaryName: string | null;
}

/**
 * A Series with every episode's title in the Primary Language (ISO 639-1) as well. A Series already in that language
 * asks for no translation. The titles are a nicety: failing to fetch them fails nothing else.
 */
export async function seriesIn(
  tvdb: TvdbProvider,
  id: number,
  language: string,
  signal?: AbortSignal,
): Promise<Omit<TvdbSeries, "episodes"> & { episodes: LocalisedEpisode[] }> {
  const series = await tvdb.series(id, signal);
  const code = tvdbLanguages[language];
  let names: Map<number, string> | null = new Map();
  if (code && code !== series.originalLanguage) {
    try {
      names = await tvdb.episodeNames(id, language, signal);
    } catch (error) {
      signal?.throwIfAborted();
      // A translation TheTVDB does not have leaves the original title in its place.
      if (!(error instanceof MetadataError && error.code === "not_found"))
        names = null;
    }
  }
  return {
    ...series,
    episodes: series.episodes.map((e) => ({
      ...e,
      primaryName: names ? names.get(e.id) || e.name : null,
    })),
  };
}
