// Free up space: ranks Movies and seasons by how much room they take and how long nobody has watched them. It only
// ever suggests; a person picks what goes. YouTube channels are not Titles, so they are never listed.
import { lstatSync, statSync } from "node:fs";
import { notFound } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import { historyServers } from "../history/plays.ts";
import type { Context } from "../imports/context.ts";
import type { Library } from "../library/service.ts";
import { markRef } from "../plugins/media-server.ts";
import type { Resolution } from "../profiles/service.ts";
import { resolutionName } from "../history/history.ts";
import type { createInstances } from "../plugins/instances.ts";
import { type Disk, freed, staysWithout, type Trash } from "./trash.ts";

const day = 24 * 60 * 60 * 1000;
const noFirst = "season 1 would not be complete";
/** How long something just watched or downloaded is left alone. */
const recentDays = 30;
/** How long a half-watched season, or a requested Title, is left alone, and how long a Version goes unplayed. */
const longDays = 365;
/** A history read longer ago than this is too old to delete by. */
const freshMs = day;
export interface Proposal {
  titleId: number;
  season: number | null;
  /** The one Version it is about, while the other stays; null for the whole Movie or season. */
  copy: Resolution | null;
  title: string;
  year: number | null;
  watched: "never" | "partly" | "all";
  size: number;
  files: number;
  lastPlayedAt: number | null;
  arrivedAt: number;
  /** A day, such as 2014-11-28; null when unknown. */
  releasedOn: string | null;
  /** Whether it is a whole season after season 1, and all of season 1 is on the disk and stays there without it. */
  afterFirst: boolean;
}

export interface Item {
  titleId: number;
  season: number | null;
  copy?: Resolution | null;
}

/**
 * The Version a play was of, by how the media server words its resolution. Silo says 480p, 720p, 1080p (up to 2560x1440),
 * 2160p or 4320p (its ResolutionLabel in internal/scanner/probe.go), and may hold an older SD, 4K, UHD or 8K.
 */
function versionPlayed(resolution: string | null): Resolution | null {
  const said = resolution?.trim().toLowerCase() ?? "";
  if (/^(sd|480p|576p|720p|1080p)$/.test(said)) return "hd";
  return /^(2160p|4320p|4k|8k|uhd)$/.test(said) ? "uhd" : null;
}

export interface SpaceDeps {
  store: Store;
  library: Library;
  trash: Pick<Trash, "put" | "list">;
  imports: Pick<Context, "importing" | "rootUsable">;
  /** Reads what was played since the last read; it throws when a server cannot be read. */
  readPlays: (signal?: AbortSignal) => Promise<unknown>;
  instances: ReturnType<typeof createInstances>;
  /** The Silo instance Watch-ahead names: its history is read even while it is switched off. */
  watchAheadInstance: () => string | null;
  /** Whether Watch-ahead is on, which brings back what was deleted as "all but season 1". */
  watchAhead: () => boolean;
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
  resolution: Resolution;
  misfit: number;
  /** Whether Silo takes the file for 4K by its size; null while that is not known. */
  large: number | null;
}

interface Played {
  first: number;
  last: number;
  completed: number;
}

export function createSpace(deps: SpaceDeps) {
  const { store, library, instances } = deps;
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
          found = lstatSync(path);
        } catch {
          found = null;
        }
        stats.set(path, found);
      }
      return found;
    };
    /** The date of the file itself, also of one that is a symlink here. */
    const changedAt = (path: string) => {
      const stat = disk(path);
      if (!stat?.isSymbolicLink()) return stat?.mtimeMs;
      try {
        return statSync(path).mtimeMs;
      } catch {
        return undefined;
      }
    };
    // Kept, being downloaded, asked for in the last year or on a watchlist: never suggested.
    const files = db
      .query<FileRow, [number | null, number]>(
        `SELECT t.id AS titleId, t.kind, t.title, t.year, f.id, f.path, f.size, f.imported_at AS importedAt,
                f.grab_id IS NOT NULL AS grabbed, e.season, e.number AS episode, v.resolution, f.misfit,
                json_extract(f.probe, '$.width') > 2560 OR json_extract(f.probe, '$.height') > 1440 AS large
         FROM titles t
         JOIN versions v ON v.title_id = t.id
         JOIN files f ON f.version_id = v.id
         LEFT JOIN file_episodes fe ON fe.file_id = f.id
         LEFT JOIN episodes e ON e.id = fe.episode_id
         WHERE t.keep = 0 AND (?1 IS NULL OR t.id = ?1)
           AND t.id NOT IN (SELECT title_id FROM grabs WHERE title_id IS NOT NULL AND state IN ('sent', 'downloading', 'completed', 'importing'))
           AND t.id NOT IN (SELECT title_id FROM requests WHERE title_id IS NOT NULL AND outcome = 'accepted' AND created_at > ?2)
           AND t.id NOT IN (SELECT l.id FROM watchlisted w JOIN titles l ON l.kind = w.kind AND (l.tmdb_id = w.tmdb_id OR l.tvdb_id = w.tvdb_id))`,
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

    // A file a Grab brought arrived when it was imported. One found on disk is as old as the file itself says: Adoption
    // dates everything to the day it ran.
    const arrived = (r: FileRow) =>
      r.grabbed
        ? r.importedAt
        : Math.min(
            r.importedAt,
            Math.round(Number(changedAt(r.path) ?? r.importedAt)),
          );

    // By unit: a Movie's first release that was not a premiere (type 1), a season's first air date.
    const released = new Map(
      db
        .query<{ unit: string; day: string }, [number | null]>(
          `SELECT title_id || ':' AS unit, min(date) AS day FROM title_release_dates
           WHERE type > 1 AND (?1 IS NULL OR title_id = ?1) GROUP BY title_id
           UNION ALL SELECT title_id || ':' || season, min(air_date) FROM episodes
           WHERE air_date IS NOT NULL AND (?1 IS NULL OR title_id = ?1) GROUP BY title_id, season`,
        )
        .all(titleId)
        .map((r) => [r.unit, r.day]),
    );
    const releasedOn = (unit: string, { kind, year }: FileRow) => {
      const first = released.get(unit) ?? null;
      if (kind === "series" || year === null) return first;
      // For an old Movie TMDB may only have the date of a later disc: it came out in its year all the same. The year may
      // be that of a premiere, so a release in the next one is believed.
      return first !== null && first <= `${year + 1}-12-31`
        ? first
        : `${year}-12-31`;
    };

    /** Whether every episode of season 1 has a file that is there without those `going`. */
    const firstStays = (titleId: number, going: string[]) => {
      const first = `${titleId}:1`;
      const there = new Set(
        (units.get(first) ?? [])
          .filter(
            (r) =>
              !r.misfit &&
              (disk(r.path)?.isFile() || staysWithout(r.path, going)),
          )
          .map((r) => r.episode),
      );
      return there.size > 0 && listed.get(first)!.every((n) => there.has(n));
    };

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
      const newest = Math.max(...rows.map(arrived));
      if (newest > recent) continue;
      // It was there by its first play at the latest, whatever the files say.
      const arrivedAt = Math.min(newest, first ?? newest);
      const own = [...new Map(rows.map((r) => [r.id, r])).values()];
      const size = freed(
        own.map((r) => r.path),
        disk,
      );
      const idle = (now() - (last ?? arrivedAt)) / day;
      out.push({
        titleId,
        season,
        copy: null,
        title,
        year,
        watched,
        size,
        files: own.length,
        lastPlayedAt: last,
        arrivedAt,
        releasedOn: releasedOn(unit, rows[0]!),
        afterFirst:
          season !== null &&
          season > 1 &&
          firstStays(
            titleId,
            own.map((r) => r.path),
          ),
        // A day at least, so that what has only just arrived is still ordered by size.
        rank: size * Math.max(1, idle),
      });
    }

    // Of what stays, the Version nobody plays while the other is played. In doubt about either, nothing is said.
    const { at: firstPlay } = db
      .query<{ at: number | null }, [string]>(
        "SELECT min(ended_at) AS at FROM plays WHERE ref NOT LIKE ? || '%'",
      )
      .get(markRef)!;
    if (firstPlay === null || firstPlay > long) return ranked(out);
    const listedWhole = new Set(
      out.map((p) => `${p.titleId}:${p.season ?? ""}`),
    );
    const played = versionPlays(titleId);
    // A reported file may be why the other Version is not enough.
    const reported = new Set(
      db
        .query<{ id: number }, []>(
          "SELECT v.title_id AS id FROM reports r JOIN versions v ON v.id = r.version_id WHERE r.status = 'open'",
        )
        .all()
        .map((r) => r.id),
    );
    // Dropped from one Version already: dropping the other too would leave something that neither wants.
    const dropped = new Set(
      db
        .query<{ unit: string }, []>(
          `SELECT id || ':' AS unit FROM titles WHERE kind = 'movie' AND dropped IS NOT NULL
           UNION SELECT title_id || ':' || number FROM seasons WHERE dropped IS NOT NULL
           UNION SELECT title_id || ':' || season FROM episodes WHERE dropped IS NOT NULL`,
        )
        .all()
        .map((r) => r.unit),
    );
    for (const [unit, rows] of units) {
      const { titleId, kind, title, year, season } = rows[0]!;
      if (
        listedWhole.has(unit) ||
        reported.has(titleId) ||
        dropped.has(unit) ||
        deps.imports.importing(titleId)
      )
        continue;
      if (
        kind === "series" &&
        (!season ||
          airing.has(unit) ||
          rows.some((r) => seasonsOfFile.get(r.id)!.size > 1))
      )
        continue;
      // Silo would name a play of such a file after the other Version, or may.
      if (rows.some((r) => r.large !== (r.resolution === "uhd" ? 1 : 0)))
        continue;
      const last = (of: Resolution | null) =>
        played.get(`${unit}:${of}`) ?? null;
      const lately = (of: Resolution | null) => (last(of) ?? 0) > long;
      if (lately(null) || lately("hd") === lately("uhd")) continue;
      // A play that does not say which season it was of could be of this one.
      if (season && (played.get(`${titleId}::any`) ?? 0) > long) continue;
      const copy = lately("hd") ? "uhd" : "hd";
      const own = [
        ...new Map(
          rows.filter((r) => r.resolution === copy).map((r) => [r.id, r]),
        ).values(),
      ];
      const going = own.map((r) => r.path);
      if (!going.every((path) => staysWithout(path, []))) continue;
      const stays = new Set(
        rows
          .filter(
            (r) =>
              r.resolution !== copy && !r.misfit && staysWithout(r.path, going),
          )
          .map((r) => r.episode),
      );
      if (
        !own.length ||
        !rows.every((r) => r.resolution !== copy || stays.has(r.episode))
      )
        continue;
      const arrivedAt = Math.max(...own.map(arrived));
      if (arrivedAt > long) continue;
      const size = freed(
        own.map((r) => r.path),
        disk,
      );
      const lastPlayedAt = last(copy);
      out.push({
        titleId,
        season,
        copy,
        title,
        year,
        watched: lastPlayedAt === null ? "never" : "partly",
        size,
        files: own.length,
        lastPlayedAt,
        arrivedAt,
        releasedOn: releasedOn(unit, rows[0]!),
        afterFirst: false,
        rank: size * ((now() - (lastPlayedAt ?? arrivedAt)) / day),
      });
    }
    return ranked(out);
  }

  const ranked = (out: (Proposal & { rank: number })[]): Proposal[] =>
    out
      .sort((a, b) => b.rank - a.rank)
      .map(({ rank: _, ...proposal }) => proposal);

  /**
   * When each Version of a Movie or a season was last played, by `title:season:resolution`, under `null` for the plays
   * that do not say which it was, and under `title::any` for those that name no season. A mark is no play of a file.
   */
  function versionPlays(titleId: number | null): Map<string, number> {
    const last = new Map<string, number>();
    for (const p of db
      .query<
        {
          titleId: number;
          season: number | null;
          resolution: string | null;
          at: number;
        },
        [number | null, string]
      >(
        `SELECT t.id AS titleId, p.season, p.resolution, max(p.ended_at) AS at
         FROM titles t JOIN plays p ON p.kind = CASE t.kind WHEN 'movie' THEN 'movie' ELSE 'episode' END AND (p.tmdb_id = t.tmdb_id OR p.tvdb_id = t.tvdb_id)
         WHERE (?1 IS NULL OR t.id = ?1) AND p.ref NOT LIKE ?2 || '%' GROUP BY t.id, p.season, p.resolution`,
      )
      .all(titleId, markRef)) {
      const key = `${p.titleId}:${p.season ?? ""}:${versionPlayed(p.resolution)}`;
      for (const k of p.season === null ? [key, `${p.titleId}::any`] : [key])
        last.set(k, Math.max(last.get(k) ?? 0, p.at));
    }
    return last;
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
        watchAhead: deps.watchAhead(),
        proposals: propose(),
        trash: deps.trash.list(),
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
     * Moves what is named to the trash, as far as it is still suggested: someone may have played, requested or
     * watchlisted it since the list was made. It is unmonitored first, or one Version is dropped, so that no search
     * brings it back. As `allButFirst` only seasons after a season 1 that stays go, and Watch-ahead brings them back.
     */
    async delete(items: Item[], allButFirst = false) {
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
          (p) => p.season === item.season && p.copy === (item.copy ?? null),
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
        const name = `${found.title}${found.season ? `, season ${found.season}` : ""}${found.copy ? `, ${resolutionName(found.copy)} Version` : ""}`;
        if (
          allButFirst &&
          (!found.afterFirst ||
            items.some((i) => i.titleId === item.titleId && i.season === 1))
        ) {
          failed.push({
            title: name,
            reason: noFirst,
          });
          continue;
        }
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
          const { moved, left } = await deps.trash.put(
            item.titleId,
            found.season,
            found.copy,
            allButFirst && deps.watchAhead(),
            () => {
              // Season 1 may have gone while this one waited for its turn.
              if (
                allButFirst &&
                !propose(item.titleId).some(
                  (p) => p.season === found.season && p.afterFirst,
                )
              )
                throw new Error(noFirst);
            },
          );
          if (left.length)
            failed.push({
              title: name,
              reason: `${left[0]}${left.length > 1 ? ` and ${left.length - 1} more` : ""}${moved ? `; the rest is in the trash and it is no longer ${found.copy ? "wanted" : "monitored"}` : ""}`,
            });
          else if (moved) {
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
