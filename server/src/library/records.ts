// The Library's rows as stored, and the Units the rules read from them.
import type { Database } from "bun:sqlite";
import { releasedOn } from "../metadata/release-dates.ts";
import type { Kind, ReleaseDate } from "../metadata/types.ts";
import type { Resolution } from "../profiles/service.ts";
import {
  type AiredEpisode,
  dayStart,
  type SeriesMonitor,
  type Unit,
  wants,
} from "./rules.ts";

export interface TitleRecord {
  id: number;
  kind: Kind;
  tmdb_id: number | null;
  tvdb_id: number | null;
  imdb_id: string | null;
  title: string;
  original_title: string;
  primary_title: string;
  year: number | null;
  original_language: string | null;
  overview: string;
  runtime_minutes: number | null;
  poster_path: string | null;
  tmdb_vote_average: number | null;
  tmdb_vote_count: number | null;
  network: string | null;
  tvdb_status: string | null;
  air_time: string | null;
  air_timezone: string | null;
  monitored: number;
  series_monitor: SeriesMonitor | null;
  monitor_new_seasons: number;
  monitor_specials: number;
  uhd_new_episodes: number;
  /** The Version of a Movie that Free up space dropped. */
  dropped: Resolution | null;
  metadata_frozen: number;
  root_folder: string;
  folder: string | null;
  release_seen_at: number | null;
  added_at: number;
  refreshed_at: number;
}

export interface VersionRecord {
  id: number;
  title_id: number;
  resolution: Resolution;
  profile_key: string;
  added_at: number;
}

export interface EpisodeRecord extends AiredEpisode {
  titleId: number;
  name: string;
  primaryName: string;
  overview: string;
  tvdbId: number | null;
  monitored: number;
  uhd: number;
  /** The Version that Free up space dropped it from. */
  dropped: Resolution | null;
}

export const episodeColumns =
  "id, title_id AS titleId, season, number, tvdb_id AS tvdbId, name, primary_name AS primaryName, overview, air_date AS airDate, monitored, uhd, dropped, placeholder_at AS placeholderAt";

export const clockOf = (t: TitleRecord) => ({
  time: t.air_time,
  timezone: t.air_timezone,
});

/** A Movie's release: its date in the household's country, else when a Release for it was first seen. */
export function movieReleased(
  dates: ReleaseDate[],
  country: string,
  seen: number | null,
): number | null {
  const day = releasedOn(dates, country);
  return day ? dayStart(day) : seen;
}

export const movieUnit = (
  t: TitleRecord,
  v: VersionRecord,
  hasFile: boolean,
  released: number | null,
): Unit => ({
  monitored: t.monitored === 1 && t.dropped !== v.resolution,
  hasFile,
  released,
  addedAt: v.added_at,
});

export const episodeUnit = (
  e: EpisodeRecord,
  v: VersionRecord,
  released: Map<number, number>,
  held: ReadonlyMap<string, number>,
): Unit => ({
  monitored: wants(e, v.resolution),
  hasFile: held.has(`${v.id}:${e.id}`),
  released: released.get(e.id) ?? null,
  addedAt: v.added_at,
  special: e.season === 0,
});

/**
 * The episodes each Version holds a fitting file for (`held`, that file's id by `version:episode`), and each episode's
 * earliest import: a misfit proves it is out too. Of one Title, of the named episodes, or of everything.
 */
export function holdings(
  db: Database,
  of: { titleId?: number; episodeIds?: number[] } = {},
) {
  const [where, args] =
    of.titleId !== undefined
      ? [
          "JOIN versions v ON v.id = fe.version_id WHERE v.title_id = ?",
          [of.titleId],
        ]
      : of.episodeIds
        ? [
            "WHERE fe.episode_id IN (SELECT value FROM json_each(?))",
            [JSON.stringify(of.episodeIds)],
          ]
        : ["", []];
  const rows = db
    .query<
      {
        version_id: number;
        episode_id: number;
        file_id: number;
        imported_at: number;
        misfit: number;
      },
      (string | number)[]
    >(
      `SELECT fe.version_id, fe.episode_id, fe.file_id, f.imported_at, f.misfit FROM file_episodes fe JOIN files f ON f.id = fe.file_id ${where}`,
    )
    .all(...args);
  const held = new Map<string, number>();
  const filed = new Map<number, number>();
  for (const r of rows) {
    if (!r.misfit) held.set(`${r.version_id}:${r.episode_id}`, r.file_id);
    filed.set(
      r.episode_id,
      Math.min(filed.get(r.episode_id) ?? r.imported_at, r.imported_at),
    );
  }
  return { held, filed };
}

export function group<T>(rows: T[], key: (row: T) => number): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const row of rows)
    (out.get(key(row)) ?? out.set(key(row), []).get(key(row))!).push(row);
  return out;
}
