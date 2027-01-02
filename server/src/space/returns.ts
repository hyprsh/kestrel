// The seasons deleted as "all but season 1", which Watch-ahead brings back one at a time. What a season held is stored
// with it, because one that was Adopted may never have been monitored.
import type { Database } from "bun:sqlite";
import type { Store } from "../db/store.ts";
import type { Context } from "../imports/context.ts";
import type { Library } from "../library/service.ts";
import type { Resolution } from "../profiles/service.ts";
import type { Trash } from "./trash.ts";

/** An episode that comes back, and the Versions it comes back in. */
export interface Returning {
  id: number;
  tvdbId: number | null;
  season: number;
  number: number;
  versions: Resolution[];
}

/** The season is not waited for any more, unless Watch-ahead is just bringing it back. */
export const forgetReturn = (db: Database, titleId: number, season: number) =>
  db
    .query(
      "DELETE FROM season_returns WHERE title_id = ? AND season = ? AND started = 0",
    )
    .run(titleId, season);

const stored = (db: Database, titleId: number, season: number) => {
  const row = db
    .query<{ episodes: string; entries: string }, [number, number]>(
      "SELECT episodes, entries FROM season_returns WHERE title_id = ? AND season = ?",
    )
    .get(titleId, season);
  return {
    episodes: JSON.parse(row?.episodes ?? "[]") as Returning[],
    entries: JSON.parse(row?.entries ?? "[]") as string[],
  };
};

/** Nothing went to this trash entry: the season still comes back if it was deleted before as well. */
export function forgetEntry(
  db: Database,
  titleId: number,
  season: number,
  entry: string,
): void {
  const { entries } = stored(db, titleId, season);
  const rest = entries.filter((id) => id !== entry);
  if (!rest.length) return void forgetReturn(db, titleId, season);
  db.query(
    "UPDATE season_returns SET entries = ? WHERE title_id = ? AND season = ?",
  ).run(JSON.stringify(rest), titleId, season);
}

/** The season comes back. One deleted in two parts comes back with both. */
export function keepForReturn(
  db: Database,
  titleId: number,
  season: number,
  since: number,
  episodes: Returning[],
  entry: string,
): void {
  const before = stored(db, titleId, season);
  const now = new Set(episodes.map((e) => e.id));
  const all = [...episodes, ...before.episodes.filter((e) => !now.has(e.id))];
  db.query(
    "INSERT OR REPLACE INTO season_returns (title_id, season, since, episodes, entries) VALUES (?, ?, ?, ?, ?)",
  ).run(
    titleId,
    season,
    since,
    JSON.stringify(all),
    JSON.stringify([...before.entries, entry]),
  );
}

/** Of each season waited for, the newest one before it that is there or on its way. */
const waitingSql = `SELECT r.title_id AS titleId, r.season, r.since,
    (SELECT max(e.season) FROM episodes e WHERE e.title_id = r.title_id AND e.season > 0 AND e.season < r.season
       AND NOT EXISTS (SELECT 1 FROM season_returns w WHERE w.title_id = e.title_id AND w.season = e.season)
       AND (e.monitored = 1 OR EXISTS (SELECT 1 FROM file_episodes f WHERE f.episode_id = e.id))) AS after
  FROM season_returns r`;

export interface ReturnsDeps {
  store: Store;
  context: Pick<Context, "records" | "importing" | "rootUsable">;
  library: Pick<Library, "monitorEpisodes">;
  trash: Pick<Trash, "undo">;
  now?: () => number;
}

export function createReturns(deps: ReturnsDeps) {
  const { db } = deps.store;
  const { records } = deps.context;
  const now = deps.now ?? Date.now;

  return {
    /** The seasons next to come back: the first one missing after each that is there. Lowest first. */
    next: () =>
      db
        .query<
          {
            titleId: number;
            season: number;
            since: number;
            after: number;
          },
          []
        >(
          `SELECT titleId, min(season) AS season, since, after FROM (${waitingSql}) WHERE after IS NOT NULL
           GROUP BY titleId, after ORDER BY titleId, season`,
        )
        .all(),

    isWaiting: (titleId: number, season: number) =>
      !!db
        .query("SELECT 1 FROM season_returns WHERE title_id = ? AND season = ?")
        .get(titleId, season),

    /**
     * Brings a season back: out of the trash while it is there, and what then is missing is monitored and due a
     * search. False when it has to wait: for an Import, for the disk, or for
     * its deletion to be finished.
     */
    async bringBack(titleId: number, season: number): Promise<boolean> {
      const title = records.title(titleId);
      if (
        !title ||
        deps.context.importing(titleId) ||
        !deps.context.rootUsable(title.root_folder)
      )
        return false;
      const { episodes: back, entries } = stored(db, titleId, season);
      const inTrash = db
        .query<{ id: string; state: string }, [string]>(
          "SELECT id, state FROM trash_entries WHERE id IN (SELECT value FROM json_each(?)) ORDER BY rowid",
        )
        .all(JSON.stringify(entries));
      if (inTrash.some((e) => e.state === "moving")) return false;
      db.query(
        "UPDATE season_returns SET started = 1 WHERE title_id = ? AND season = ?",
      ).run(titleId, season);
      for (const { id } of inTrash)
        try {
          await deps.trash.undo(id, "brought back by Watch-ahead");
        } catch (error) {
          console.warn(
            `season ${season} of ${title.title} is downloaded again, since its files could not be put back:`,
            error instanceof Error ? error.message : error,
          );
        }
      const versions = records.versionsOf(titleId);
      const has = (r: Resolution) => versions.some((v) => v.resolution === r);
      const episodes = db
        .query<Omit<Returning, "versions">, [number]>(
          "SELECT id, tvdb_id AS tvdbId, season, number FROM episodes WHERE title_id = ?",
        )
        .all(titleId);
      const missing = back.flatMap((was) => {
        const episode =
          episodes.find((e) => was.tvdbId && e.tvdbId === was.tvdbId) ??
          episodes.find(
            (e) =>
              e.season === was.season &&
              e.number === was.number &&
              (!was.tvdbId || !e.tvdbId || e.id === was.id),
          );
        const there = versions
          .filter((v) => was.versions.includes(v.resolution))
          .every((v) => episode && records.cell(v.id, episode.id));
        return episode && !there
          ? [{ id: episode.id, versions: was.versions }]
          : [];
      });
      db.transaction(() => {
        // What only the 4K Version held is not fetched in HD as well.
        if (has("hd"))
          for (const e of missing)
            if (!e.versions.includes("hd"))
              db.query("UPDATE episodes SET dropped = 'hd' WHERE id = ?").run(
                e.id,
              );
        for (const uhd of [false, true]) {
          const ids = missing
            .filter((e) => e.versions.includes("uhd") === uhd)
            .map((e) => e.id);
          if (ids.length)
            deps.library.monitorEpisodes(titleId, ids, {
              monitored: true,
              uhd: has("uhd") ? uhd : undefined,
            });
        }
        db.query(
          "DELETE FROM season_returns WHERE title_id = ? AND season = ?",
        ).run(titleId, season);
        // Those that follow this one wait for plays of it from now on.
        db.query(
          `UPDATE season_returns SET since = ?1 WHERE title_id = ?2
             AND season IN (SELECT season FROM (${waitingSql}) WHERE titleId = ?2 AND after = ?3)`,
        ).run(now(), titleId, season);
        // A Watch-ahead Request goes on from here, and does not monitor the rest of it.
        db.query(
          `INSERT OR IGNORE INTO request_seasons (request_id, season)
           SELECT r.id, s.number FROM requests r JOIN seasons s ON s.title_id = r.title_id AND s.number <= ?2
           WHERE r.title_id = ?1 AND r.watch_ahead = 1 AND r.outcome = 'accepted'
             AND s.number > (SELECT max(season) FROM request_seasons WHERE request_id = r.id)`,
        ).run(titleId, season);
      })();
      return true;
    },
  };
}

export type Returns = ReturnType<typeof createReturns>;
