// Free up space: ranks Movies and seasons by how much room they take and how long nobody has watched them. It only
// ever suggests; a person picks what goes. YouTube channels are not Titles, so they are never listed.
import { statSync } from "node:fs";
import { notFound } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import { historyServers } from "../history/plays.ts";
import type { Context } from "../imports/context.ts";
import type { createOrganiser } from "../imports/organise.ts";
import type { Library } from "../library/service.ts";
import type { createInstances } from "../plugins/instances.ts";

const day = 24 * 60 * 60 * 1000;
/** How long something just watched or downloaded is left alone. */
const recentDays = 30;
/** How long a half-watched season, or a requested Title, is left alone. */
const longDays = 365;
/** A history read longer ago than this is too old to delete by. */
const freshMs = day;
export interface Proposal {
  titleId: number;
  season: number | null;
  title: string;
  year: number | null;
  watched: "never" | "partly" | "all";
  size: number;
  files: number;
  lastPlayedAt: number | null;
  arrivedAt: number;
}

export interface Item {
  titleId: number;
  season: number | null;
}

export interface SpaceDeps {
  store: Store;
  library: Library;
  organiser: Pick<ReturnType<typeof createOrganiser>, "deleteFiles">;
  imports: Pick<Context, "importing" | "rootUsable">;
  /** Reads what was played since the last read; it throws when a server cannot be read. */
  readPlays: (signal?: AbortSignal) => Promise<unknown>;
  instances: ReturnType<typeof createInstances>;
  /** The Silo instance Watch-ahead names: its history is read even while it is switched off. */
  watchAheadInstance: () => string | null;
  now?: () => number;
}

interface FileRow {
  titleId: number;
  kind: "movie" | "series";
  title: string;
  year: number | null;
  id: number;
  path: string;
  size: number;
  importedAt: number;
  grabbed: number;
  season: number | null;
  episode: number | null;
}

interface Played {
  first: number;
  last: number;
  completed: number;
}

type Disk = ReturnType<typeof statSync> | null;

/** What deleting these files gives back: a file with a link elsewhere stays on the disk. */
function freed(files: FileRow[], disk: (path: string) => Disk): number {
  const links = new Map<string, { size: number; here: number; all: number }>();
  for (const { path } of files) {
    const stat = disk(path);
    if (!stat) continue; // Already gone: nothing to give back
    const inode = `${stat.dev}:${stat.ino}`;
    const found = links.get(inode);
    if (found) found.here++;
    else
      links.set(inode, {
        size: Number(stat.size),
        here: 1,
        all: Number(stat.nlink),
      });
  }
  return [...links.values()].reduce(
    (sum, l) => sum + (l.here >= l.all ? l.size : 0),
    0,
  );
}

export function createSpace(deps: SpaceDeps) {
  const { store, library, organiser, instances } = deps;
  const { db } = store;
  const now = deps.now ?? Date.now;

  function state(): "no_server" | "reading" | "ready" {
    const servers = historyServers(instances, deps.watchAheadInstance());
    if (!servers.length) return "no_server";
    const fresh = db.query<unknown, [number, number]>(
      "SELECT 1 FROM play_positions WHERE instance_id = ? AND read_at > ?",
    );
    return servers.every((s) => fresh.get(s.id, now() - freshMs))
      ? "ready"
      : "reading";
  }

  const historySince = () =>
    db
      .query<{ at: number | null }, []>("SELECT min(ended_at) AS at FROM plays")
      .get()!.at;

  /** The suggestions, of one Title or of all. */
  function propose(titleId: number | null = null): Proposal[] {
    // With no play at all there is nothing to tell watched from unwatched by.
    if (state() !== "ready" || historySince() === null) return [];
    const recent = now() - recentDays * day;
    const long = now() - longDays * day;
    const stats = new Map<string, Disk>();
    const disk = (path: string): Disk => {
      let found = stats.get(path);
      if (found === undefined) {
        try {
          found = statSync(path);
        } catch {
          found = null;
        }
        stats.set(path, found);
      }
      return found;
    };
    // Kept, being downloaded or asked for in the last year: never suggested.
    const files = db
      .query<FileRow, [number | null, number]>(
        `SELECT t.id AS titleId, t.kind, t.title, t.year, f.id, f.path, f.size, f.imported_at AS importedAt,
                f.grab_id IS NOT NULL AS grabbed, e.season, e.number AS episode
         FROM titles t
         JOIN versions v ON v.title_id = t.id
         JOIN files f ON f.version_id = v.id
         LEFT JOIN file_episodes fe ON fe.file_id = f.id
         LEFT JOIN episodes e ON e.id = fe.episode_id
         WHERE t.keep = 0 AND (?1 IS NULL OR t.id = ?1)
           AND t.id NOT IN (SELECT title_id FROM grabs WHERE title_id IS NOT NULL AND state IN ('sent', 'downloading', 'completed', 'importing'))
           AND t.id NOT IN (SELECT title_id FROM requests WHERE title_id IS NOT NULL AND outcome = 'accepted' AND created_at > ?2)`,
      )
      .all(titleId, long);

    const movies = new Map(
      db
        .query<Played & { titleId: number }, [number | null]>(
          `SELECT t.id AS titleId, min(p.ended_at) AS first, max(p.ended_at) AS last, max(p.completed) AS completed
           FROM titles t JOIN plays p ON p.kind = 'movie' AND (p.tmdb_id = t.tmdb_id OR p.tvdb_id = t.tvdb_id)
           WHERE t.kind = 'movie' AND (?1 IS NULL OR t.id = ?1) GROUP BY t.id`,
        )
        .all(titleId)
        .map((p) => [p.titleId, p]),
    );
    const episodes = new Map(
      db
        .query<
          Played & { titleId: number; season: number; episode: number },
          [number | null]
        >(
          `SELECT t.id AS titleId, p.season, p.episode, min(p.ended_at) AS first, max(p.ended_at) AS last, max(p.completed) AS completed
           FROM titles t JOIN plays p ON p.kind = 'episode' AND (p.tvdb_id = t.tvdb_id OR p.tmdb_id = t.tmdb_id)
           WHERE t.kind = 'series' AND (?1 IS NULL OR t.id = ?1) GROUP BY t.id, p.season, p.episode`,
        )
        .all(titleId)
        .map((p) => [`${p.titleId}:${p.season}:${p.episode}`, p]),
    );
    // Plays by season, whatever episode number the server gave them, and the Series somebody is watching now.
    const seasons = new Map<string, Played[]>();
    const current = new Set<number>();
    for (const p of episodes.values()) {
      const unit = `${p.titleId}:${p.season}`;
      if (!seasons.has(unit)) seasons.set(unit, []);
      seasons.get(unit)!.push(p);
      if (p.last > recent) current.add(p.titleId);
    }
    // A season with an episode still to air, or with no date for one, is not over.
    const airing = new Set(
      db
        .query<{ unit: string }, [string]>(
          "SELECT DISTINCT title_id || ':' || season AS unit FROM episodes WHERE air_date IS NULL OR air_date >= ?",
        )
        .all(new Date(now()).toISOString().slice(0, 10))
        .map((r) => r.unit),
    );

    const listed = new Map<string, number[]>();
    for (const e of db
      .query<{ unit: string; number: number }, []>(
        "SELECT title_id || ':' || season AS unit, number FROM episodes",
      )
      .all()) {
      if (!listed.has(e.unit)) listed.set(e.unit, []);
      listed.get(e.unit)!.push(e.number);
    }

    // One unit per Movie and per season. A file holding episodes of two seasons keeps both.
    const units = new Map<string, FileRow[]>();
    const seasonsOfFile = new Map<number, Set<number | null>>();
    for (const file of files) {
      const unit = `${file.titleId}:${file.season ?? ""}`;
      if (!units.has(unit)) units.set(unit, []);
      units.get(unit)!.push(file);
      if (!seasonsOfFile.has(file.id)) seasonsOfFile.set(file.id, new Set());
      seasonsOfFile.get(file.id)!.add(file.season);
    }

    const out: (Proposal & { rank: number })[] = [];
    for (const [unit, rows] of units) {
      const { titleId, kind, title, year, season } = rows[0]!;
      let watched: Proposal["watched"];
      let first: number | null = null;
      let last: number | null = null;
      if (kind === "movie") {
        const played = movies.get(titleId);
        first = played?.first ?? null;
        last = played?.last ?? null;
        watched = !played ? "never" : played.completed ? "all" : "partly";
      } else {
        if (!season || airing.has(unit)) continue; // Specials are never over
        if (rows.some((r) => seasonsOfFile.get(r.id)!.size > 1)) continue;
        if (current.has(titleId)) continue;
        const played = seasons.get(unit) ?? [];
        if (played.length) {
          first = Math.min(...played.map((p) => p.first));
          last = Math.max(...played.map((p) => p.last));
        }
        watched = !played.length
          ? "never"
          : listed
                .get(unit)!
                .every((n) => episodes.get(`${unit}:${n}`)?.completed)
            ? "all"
            : "partly";
      }
      const half = kind === "series" && watched === "partly";
      if (last !== null && last > (half ? long : recent)) continue;
      // A file a Grab brought arrived when it was imported. One found on disk is as old as the file itself says:
      // Adoption dates everything to the day it ran.
      const arrived = (r: FileRow) =>
        r.grabbed
          ? r.importedAt
          : Math.min(
              r.importedAt,
              Math.round(Number(disk(r.path)?.mtimeMs ?? r.importedAt)),
            );
      const newest = Math.max(...rows.map(arrived));
      if (newest > recent) continue;
      // It was there by its first play at the latest, whatever the files say.
      const arrivedAt = Math.min(newest, first ?? newest);
      const own = [...new Map(rows.map((r) => [r.id, r])).values()];
      const size = freed(own, disk);
      const idle = (now() - (last ?? arrivedAt)) / day;
      out.push({
        titleId,
        season,
        title,
        year,
        watched,
        size,
        files: own.length,
        lastPlayedAt: last,
        arrivedAt,
        // A day at least, so that what has only just arrived is still ordered by size.
        rank: size * Math.max(1, idle),
      });
    }
    return out
      .sort((a, b) => b.rank - a.rank)
      .map(({ rank: _, ...proposal }) => proposal);
  }

  return {
    overview() {
      return {
        state: state(),
        historySince: historySince(),
        // Switched-on media servers whose history Kestrel cannot read: what is watched there does not count.
        unreadServers: instances
          .list()
          .filter(
            (i) =>
              i.contract === "media_server.v1" &&
              i.enabled &&
              !historyServers(instances, null).some((s) => s.id === i.id),
          )
          .map((i) => i.name),
        unidentifiedPlays: db
          .query<{ n: number }, []>(
            // A Movie is only ever matched by its TMDB id.
            "SELECT count(*) AS n FROM plays WHERE tmdb_id IS NULL AND (kind = 'movie' OR tvdb_id IS NULL)",
          )
          .get()!.n,
        proposals: propose(),
        kept: db
          .query<{ title_id: number; title: string; year: number | null }, []>(
            "SELECT id AS title_id, title, year FROM titles WHERE keep = 1 ORDER BY title",
          )
          .all(),
      };
    },

    setKeep(titleId: number, keep: boolean): void {
      const { changes } = db
        .query("UPDATE titles SET keep = ? WHERE id = ?")
        .run(keep ? 1 : 0, titleId);
      if (!changes) throw notFound("no such Title");
    },

    /**
     * Deletes what is named, as far as it is still suggested: someone may have played or requested it since the list was
     * made. It is unmonitored first, so that no search brings it back.
     */
    async delete(items: Item[]) {
      let deleted = 0;
      let bytes = 0;
      const failed: { title: string; reason: string }[] = [];
      // Someone may have pressed play a minute ago: nothing goes without a read of the history first.
      try {
        await deps.readPlays();
      } catch (error) {
        const reason = `the watch history could not be read (${error instanceof Error ? error.message : error}), so nothing was deleted`;
        return { deleted, bytes, failed: [{ title: "Watch history", reason }] };
      }
      for (const item of items) {
        const found = propose(item.titleId).find(
          (p) => p.season === item.season,
        );
        if (!found) {
          const { title } = db
            .query<{ title: string }, [number]>(
              "SELECT title FROM titles WHERE id = ?",
            )
            .get(item.titleId) ?? { title: `Title ${item.titleId}` };
          failed.push({ title, reason: "it is no longer suggested" });
          continue;
        }
        const name = found.season
          ? `${found.title}, season ${found.season}`
          : found.title;
        if (deps.imports.importing(item.titleId)) {
          failed.push({ title: name, reason: "an Import into it is running" });
          continue;
        }
        // An unmounted disk looks like files already gone, and forgetting them would free nothing.
        const root = library.detail(item.titleId).root_folder;
        if (!deps.imports.rootUsable(root)) {
          failed.push({
            title: name,
            reason: "its Root folder cannot be reached",
          });
          continue;
        }
        try {
          if (found.season === null)
            library.patch(item.titleId, { monitored: false });
          else
            library.monitorSeason(item.titleId, found.season, {
              monitored: false,
            });
          let left = "";
          for (const version of Object.values(
            library.detail(item.titleId).versions,
          )) {
            if (!version) continue;
            const result = await organiser.deleteFiles(
              item.titleId,
              version.id,
              found.season === null ? {} : { season: found.season },
              false,
              "deleted to free up space",
            );
            left ||= result.notDeleted[0]?.reason ?? "";
          }
          if (left)
            failed.push({
              title: name,
              reason: `${left}; it is no longer monitored`,
            });
          else {
            deleted++;
            bytes += found.size;
          }
        } catch (error) {
          failed.push({
            title: name,
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return { deleted, bytes, failed };
    },
  };
}

export type Space = ReturnType<typeof createSpace>;
