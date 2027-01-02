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

/** The season is not waited for any more. */
export const forgetReturn = (db: Database, titleId: number, season: number) =>
  db
    .query("DELETE FROM season_returns WHERE title_id = ? AND season = ?")
    .run(titleId, season);

const stored = (db: Database, titleId: number, season: number) =>
  JSON.parse(
    db
      .query<{ episodes: string }, [number, number]>(
        "SELECT episodes FROM season_returns WHERE title_id = ? AND season = ?",
      )
      .get(titleId, season)?.episodes ?? "[]",
  ) as Returning[];

/** The season comes back. One deleted in two parts comes back with both. */
export function keepForReturn(
  db: Database,
  titleId: number,
  season: number,
  since: number,
  episodes: Returning[],
): void {
  const now = new Set(episodes.map((e) => e.id));
  const all = [
    ...episodes,
    ...stored(db, titleId, season).filter((e) => !now.has(e.id)),
  ];
  db.query("INSERT OR REPLACE INTO season_returns VALUES (?, ?, ?, ?)").run(
    titleId,
    season,
    since,
    JSON.stringify(all),
  );
}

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
    /** Of each Series the next season to come back, and the newest one before it that is there or on its way. */
    next: () =>
      db
        .query<
          {
            titleId: number;
            season: number;
            since: number;
            after: number | null;
          },
          []
        >(
          `SELECT r.title_id AS titleId, min(r.season) AS season, r.since,
                  (SELECT max(e.season) FROM episodes e WHERE e.title_id = r.title_id AND e.season > 0 AND e.season < r.season
                     AND (e.monitored = 1 OR EXISTS (SELECT 1 FROM file_episodes f WHERE f.episode_id = e.id))) AS after
           FROM season_returns r GROUP BY r.title_id`,
        )
        .all(),

    isWaiting: (titleId: number, season: number) =>
      !!db
        .query("SELECT 1 FROM season_returns WHERE title_id = ? AND season = ?")
        .get(titleId, season),

    /**
     * Brings a season back: out of the trash while it is there, and what then is missing is monitored and due a
     * search. False when it has to wait, for an Import or for the disk.
     */
    async bringBack(titleId: number, season: number): Promise<boolean> {
      const title = records.title(titleId);
      if (
        !title ||
        deps.context.importing(titleId) ||
        !deps.context.rootUsable(title.root_folder)
      )
        return false;
      const back = stored(db, titleId, season);
      for (const { id } of db
        .query<{ id: string }, [number, number]>(
          "SELECT id FROM trash_entries WHERE title_id = ? AND season = ? AND copy IS NULL AND state = 'held' ORDER BY rowid",
        )
        .all(titleId, season))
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
        forgetReturn(db, titleId, season);
        // Else the plays that brought this one back could bring the next.
        db.query("UPDATE season_returns SET since = ? WHERE title_id = ?").run(
          now(),
          titleId,
        );
      })();
      return true;
    },
  };
}

export type Returns = ReturnType<typeof createReturns>;
