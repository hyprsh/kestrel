// What a person types or pastes to name one Movie or Series outright, instead of searching by name: a TMDB, TheTVDB or
// IMDb id, or a link to its page. A bare number is not one, because "1917" and "300" are titles.
import type { Kind } from "./types.ts";

export type ProviderId =
  | { source: "tmdb"; id: number; kind: Kind | null }
  | { source: "tvdb"; id: number }
  /** A link to TheTVDB names the Series by its slug, not its id. */
  | { source: "tvdb"; slug: string }
  | { source: "imdb"; id: string };

const link = (host: string, path: string) =>
  new RegExp(`^(?:https?://)?(?:www\\.)?${host}${path}`, "i");

const imdbLink = link(
  "(?:m\\.)?imdb\\.com",
  "/(?:[a-z]{2}(?:-[a-z]{2})?/)?title/(tt\\d+)",
);
const tmdbLink = link("themoviedb\\.org", "/(movie|tv)/(\\d+)");
const tvdbLink = link(
  "thetvdb\\.com",
  "/(?:(?:dereferrer/series/|(?:index\\.php)?\\?(?:\\S*&)?id=)(\\d+)|series/([^/?#\\s]+))",
);
const tagged = /^(tmdb|tvdb)(?:\s*[:=-]\s*|\s+)(\d+)$/i;

export function providerId(query: string): ProviderId | null {
  const text = query.trim();
  const imdb =
    /^(?:imdb\s*[:=-]?\s*)?(tt\d{7,})$/i.exec(text)?.[1] ??
    imdbLink.exec(text)?.[1];
  if (imdb) return { source: "imdb", id: imdb.toLowerCase() };
  const tmdb = tmdbLink.exec(text);
  if (tmdb)
    return {
      source: "tmdb",
      id: Number(tmdb[2]),
      kind: tmdb[1]!.toLowerCase() === "tv" ? "series" : "movie",
    };
  const tvdb = tvdbLink.exec(text);
  if (tvdb)
    return tvdb[1]
      ? { source: "tvdb", id: Number(tvdb[1]) }
      : { source: "tvdb", slug: tvdb[2]! };
  const tag = tagged.exec(text);
  if (!tag) return null;
  const id = Number(tag[2]);
  return tag[1]!.toLowerCase() === "tmdb"
    ? { source: "tmdb", id, kind: null }
    : { source: "tvdb", id };
}
