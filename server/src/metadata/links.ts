import type { Store } from "../db/store.ts";

/** The TheTVDB ids set by hand for TMDB Series that Kestrel could not match itself. */
export function createLinks({ db }: Store) {
  return {
    tvdbOf: (tmdbId: number) =>
      db
        .query<{ tvdb_id: number }, [number]>(
          "SELECT tvdb_id FROM tvdb_links WHERE tmdb_id = ?",
        )
        .get(tmdbId)?.tvdb_id ?? null,
    tmdbOf: (tvdbId: number) =>
      db
        .query<{ tmdb_id: number }, [number]>(
          "SELECT tmdb_id FROM tvdb_links WHERE tvdb_id = ?",
        )
        .get(tvdbId)?.tmdb_id ?? null,
    set(tmdbId: number, tvdbId: number) {
      db.query(
        "INSERT OR REPLACE INTO tvdb_links (tmdb_id, tvdb_id) VALUES (?, ?)",
      ).run(tmdbId, tvdbId);
    },
  };
}

export type Links = ReturnType<typeof createLinks>;
