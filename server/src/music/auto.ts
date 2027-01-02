/**
 * The search for an Album that Kestrel makes by itself, as part of the Titles' search pass. It takes only a Release that
 * is clearly the Album, and after a few in a row that were no good it stops and asks a person.
 */
import { ReleaseGone } from "../acquire/grab.ts";
import { cacheTtlMs } from "../acquire/releases.ts";
import { normalize } from "../acquire/names.ts";
import { Problem } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import type { Downloads } from "../downloads/downloads.ts";
import { type History, nameTitles } from "../history/history.ts";
import type { Failure, Indexers } from "../indexers/indexers.ts";
import { nextMissing, retryAfterMs } from "../library/due.ts";
import { type AlbumGrabs, type AlbumRelease, better } from "./grab.ts";
import type { AlbumFiles } from "./import.ts";
import type { Quality } from "./match.ts";

/** How many Releases in a row may be no good before a person is asked. */
export const maxTries = 3;
/** At most this many Albums are searched for in `windowMs`, so that adding many asks the indexers little by little. */
export const perWindow = 5;
const windowMs = 5 * 60_000;
const day = 24 * 60 * 60_000;

const good = new Set<Quality>(["flac", "flac24", "mp3"]);
/**
 * One file of a post, such as `[02/31] "Artist-Album.part01.rar"`: nothing says that the rest comes with it. The `.FLAC`
 * in `Artist.Album.FLAC.2004-GRP` is no file's ending.
 */
const piece =
  /[[(]\d{1,4}\/\d{1,4}[\])]|\.(part\d+|rar|r\d\d|vol\d+[+-]\d+|par2|sfv|nfo|m3u|flac|mp3|zip|7z)(\.\d+)?(?=["'\s)\]]|$)/i;

/** The same upload has one name on every indexer, but not one size. */
const uploadOf = (name: string) => normalize(name);

/** Lossless, but not the FLAC that is asked for. */
const notFlac = (name: string) =>
  /\b(alac|wav|wavpack)\b/.test(normalize(name)) && !/flac/i.test(name);

/** The Releases Kestrel may take by itself, best first. `had` are the uploads it must not take again. */
export function clearOnes(
  items: AlbumRelease[],
  had: Set<string>,
): AlbumRelease[] {
  return items
    .filter(
      ({ release, quality, extra, blocked }) =>
        !blocked &&
        !extra &&
        good.has(quality) &&
        release.size > 0 &&
        !piece.test(release.title) &&
        !notFlac(release.title) &&
        !had.has(uploadOf(release.title)),
    )
    .sort(better);
}

interface Row {
  id: number;
  artist: string;
  title: string;
  year: number | null;
  added_at: number;
  monitored: number;
  last_search_at: number | null;
  next_search_at: number | null;
  search_failures: number;
  tries: number;
}

export interface AlbumSearchDeps {
  store: Store;
  history: History;
  roots: () => string[];
  files: Pick<AlbumFiles, "existing" | "reachable" | "ready">;
  indexers: Pick<Indexers, "canSweep" | "sweepBlock" | "enabledCount">;
  downloads: Pick<Downloads, "musicReady">;
  grabs: Pick<AlbumGrabs, "take">;
  /** Asks the indexers, as a sweep. */
  find: (
    id: number,
    signal?: AbortSignal,
  ) => Promise<{ items: AlbumRelease[]; failures: Failure[] }>;
  grabsPaused: () => boolean;
  /** Starts a search pass soon. */
  kick: () => void;
  /** Told when what an Album's page or Home says moved. */
  changed: () => void;
  now: () => number;
}

export function createAlbumSearch({
  store: { db },
  history,
  roots,
  files,
  indexers,
  downloads,
  grabs,
  find,
  grabsPaused,
  kick,
  changed,
  now,
}: AlbumSearchDeps) {
  /** What the last search found, for the next Release when the one it picked was no good. */
  const found = new Map<number, { at: number; items: AlbumRelease[] }>();
  /** The Albums whose next Release comes from there. */
  const again = new Set<number>();
  /** When the last searches ran. */
  let recent: number[] = [];
  /** When each reason for not searching was last told. */
  const told = new Map<string, number>();

  const get = (id: number) =>
    db.query<Row, [number]>("SELECT * FROM albums WHERE id = ?").get(id);

  /** What has a Grab on its way or waiting for a person is not searched for. */
  const wanted = `monitored = 1 AND tries < ${maxTries} AND coalesce(next_search_at, 0) <= ?
    AND NOT EXISTS (SELECT 1 FROM grabs WHERE album_id = a.id AND state NOT IN ('imported', 'failed'))`;

  const due = () =>
    db
      .query<Row, [number]>(
        `SELECT * FROM albums a WHERE ${wanted}
         ORDER BY next_search_at IS NOT NULL, next_search_at, added_at DESC, id DESC`,
      )
      .all(now())
      // These ask no indexer.
      .sort((a, b) => Number(again.has(b.id)) - Number(again.has(a.id)));

  /** Whether its files are there, as far as anybody knows. Once deleted by hand it is searched for again. */
  const there = (id: number) => !!files.existing(id) || !files.reachable(id);

  const off = () => !roots().length || grabsPaused();

  /** Whether it may still be grabbed, now that something was waited for: a person may have canceled one meanwhile. */
  const mayGrab = (id: number) =>
    !off() &&
    !!db
      .query(`SELECT 1 FROM albums a WHERE ${wanted} AND id = ?`)
      .get(now(), id);

  /** When an Album searched for now is searched for next, as a Movie: often while it is new. */
  function nextOf(a: Row, at: number): number {
    const isNew =
      a.year !== null && a.year >= new Date(a.added_at).getUTCFullYear();
    return nextMissing(isNew ? a.added_at : 0, a.added_at, at);
  }

  function searched(id: number, at: number, failed: boolean): void {
    const a = get(id);
    if (!a) return;
    // Put off by a person while the indexers were asked.
    if ((a.next_search_at ?? 0) > now()) {
      db.query("UPDATE albums SET last_search_at = ? WHERE id = ?").run(at, id);
      return;
    }
    const failures = failed ? a.search_failures + 1 : 0;
    const next = failed
      ? Math.min(
          nextOf(a, at),
          at + retryAfterMs * 2 ** Math.min(failures - 1, 20),
        )
      : nextOf(a, at);
    db.query(
      "UPDATE albums SET last_search_at = ?, next_search_at = ?, search_failures = ? WHERE id = ?",
    ).run(at, next, failures, id);
  }

  /** What the last search found, if that is not too old to be grabbed. */
  function heldOf(id: number): AlbumRelease[] | undefined {
    const held = found.get(id);
    return held && now() - held.at < cacheTtlMs ? held.items : undefined;
  }

  const nameOf = (a: Row) => `${a.title} by ${a.artist}`;

  /** A failed download that is not on the Blocklist: the disk was full, or the download client lost it. */
  const notItsFault = `(coalesce(failure, '') IN ('download_failed', 'lost')
    AND NOT EXISTS (SELECT 1 FROM blocklist WHERE release_name = grabs.release_name))`;

  /** The uploads that were no good for the Album or that a person gave up on, and every one on the Blocklist. */
  const hadOf = (id: number) =>
    new Set(
      db
        .query<{ name: string | null }, [number]>(
          `SELECT release_name AS name FROM blocklist
           UNION SELECT release_name FROM grabs WHERE album_id = ?1 AND state = 'failed' AND NOT ${notItsFault}
           UNION SELECT json_extract(data, '$.release') FROM events WHERE album_id = ?1 AND kind = 'grab_canceled'`,
        )
        .all(id)
        .map(({ name }) => uploadOf(name ?? "")),
    );

  /** Once a day, as for Titles. */
  function tellBlocked(albums: Row[]): void {
    const { budget, names } = indexers.sweepBlock();
    const why = budget
      ? "every indexer has used 80 % of its daily search budget"
      : "every indexer is paused, backing off or out of budget";
    if (now() - (told.get(why) ?? 0) < day) return;
    told.set(why, now());
    const n = albums.length;
    history.record({
      kind: "search_skipped",
      message: `${n} due album search${n > 1 ? "es" : ""} did not run, as ${why}: ${nameTitles(albums.map((a) => ({ id: a.id, name: nameOf(a) }))).text}`,
      reason: why,
      data: {
        why: budget ? "budget" : "paused",
        searches: n,
        indexers: names,
      },
    });
  }

  /** One Album: what its last search found if the one picked then was no good, else a new search. */
  async function one(
    a: Row,
    items: AlbumRelease[] | undefined,
    signal?: AbortSignal,
  ): Promise<void> {
    const at = now();
    const log = (tail: string, data: Record<string, unknown>) =>
      history.record({
        kind: "search",
        albumId: a.id,
        message: `Searched the indexers for ${nameOf(a)}${tail}`,
        reason: a.last_search_at
          ? "due: its next search time came"
          : "new: the first search of an Album",
        data,
      });
    const asks = !items;
    let failures = 0;
    let grabbed = 0;
    try {
      if (!items) {
        // Else a search would be spent on what cannot be downloaded.
        await downloads.musicReady(signal);
        if (!mayGrab(a.id)) return;
        recent.push(at);
        const answer = await find(a.id, signal);
        signal?.throwIfAborted();
        items = answer.items;
        failures = answer.failures.length;
        for (const id of found.keys()) if (!heldOf(id)) found.delete(id);
        found.set(a.id, { at, items });
      }
      for (const release of clearOnes(items, hadOf(a.id))) {
        if (!mayGrab(a.id)) break;
        try {
          await grabs.take(a.id, release, items, () => mayGrab(a.id));
          grabbed = 1;
          break;
        } catch (error) {
          if (!(error instanceof ReleaseGone)) throw error;
        }
      }
      if (asks)
        log(
          `: ${grabbed ? "grabbed 1 Release" : "nothing clear to grab"}${failures ? `; ${failures} indexer(s) did not answer` : ""}`,
          {
            releases: items.length,
            grabbed,
            result: grabbed
              ? "grabbed"
              : failures && !items.length
                ? "error"
                : "nothing_fit",
          },
        );
      // Paused or switched off meanwhile: it stays due, and what every indexer found is taken then.
      if (!grabbed && off()) {
        if (!failures) again.add(a.id);
      } else searched(a.id, at, failures > 0 && !grabbed);
    } catch (error) {
      signal?.throwIfAborted();
      // A person grabbed one, or removed the Album, at the same time.
      if (error instanceof Problem || off()) return;
      const message = error instanceof Error ? error.message : String(error);
      log(` and failed: ${message}`, { grabbed: 0, result: "error" });
      searched(a.id, at, true);
    }
  }

  async function run(signal?: AbortSignal): Promise<void> {
    const all = due();
    for (const [i, a] of all.entries()) {
      signal?.throwIfAborted();
      // What is due stays due while nothing may or can be grabbed.
      if (off() || !files.ready()) return;
      // Filed, or put there by somebody else: looked at again tomorrow.
      if (there(a.id)) {
        db.query("UPDATE albums SET next_search_at = ? WHERE id = ?").run(
          now() + day,
          a.id,
        );
        continue;
      }
      const items = again.delete(a.id) ? heldOf(a.id) : undefined;
      if (!items) {
        recent = recent.filter((t) => now() - t < windowMs);
        if (recent.length >= perWindow || !indexers.enabledCount()) return;
        if (!indexers.canSweep())
          return tellBlocked(all.slice(i).filter((d) => !there(d.id)));
      }
      if (!mayGrab(a.id)) continue;
      await one(a, items, signal);
      changed();
    }
  }

  const dueNow = (id: number) =>
    db
      .query("UPDATE albums SET next_search_at = ? WHERE id = ?")
      .run(now(), id);

  /** Takes the next best Release of the last search, or asks anew. */
  function next(id: number): void {
    dueNow(id);
    again.add(id);
    kick();
    changed();
  }

  /** A person canceled, discarded or grabbed one: the next search is a day away at least. */
  function rest(id: number): void {
    const a = get(id);
    if (!a) return;
    again.delete(id);
    const at = now();
    db.query("UPDATE albums SET next_search_at = ? WHERE id = ?").run(
      Math.max(a.next_search_at ?? 0, nextOf(a, at), at + day),
      id,
    );
    changed();
  }

  return {
    run,
    next,

    /** A Grab failed, or its Import did. Only what Kestrel picked is followed by another. */
    failed({ id, album_id }: { id: number; album_id: number }): void {
      // It may have taken hours, so the wait after it starts only now.
      if (
        db
          .query("SELECT 1 FROM grabs WHERE id = ? AND protocol = 'youtube'")
          .get(id)
      )
        return rest(album_id);
      const own = db
        .query<{ notItsFault: number }, [number]>(
          `SELECT ${notItsFault} AS notItsFault FROM grabs WHERE id = ? AND json_extract(verdict, '$.by') = 'by_search'`,
        )
        .get(id);
      if (!own) return;
      if (own.notItsFault) {
        // Another one would fail the same way now.
        db.query("UPDATE albums SET next_search_at = ? WHERE id = ?").run(
          now() + day,
          album_id,
        );
        return changed();
      }
      db.query("UPDATE albums SET tries = tries + 1 WHERE id = ?").run(
        album_id,
      );
      next(album_id);
    },

    filed(id: number): void {
      db.query("UPDATE albums SET tries = 0 WHERE id = ?").run(id);
      found.delete(id);
      again.delete(id);
      changed();
    },

    rest,

    /** A person grabbed one, so Kestrel may try again after it. */
    taken(id: number): void {
      db.query("UPDATE albums SET tries = 0 WHERE id = ?").run(id);
      rest(id);
    },

    /** Starts over, as a person asked. */
    keep(id: number): void {
      db.query(
        "UPDATE albums SET tries = 0, search_failures = 0 WHERE id = ?",
      ).run(id);
      again.delete(id);
      dueNow(id);
      kick();
    },

    monitor(id: number, on: boolean): void {
      const a = get(id)!;
      if (!!a.monitored === on) return;
      db.query("UPDATE albums SET monitored = ? WHERE id = ?").run(
        on ? 1 : 0,
        id,
      );
      history.record({
        kind: "monitoring",
        albumId: id,
        message: `Turned monitoring ${on ? "on" : "off"} for ${nameOf(a)}`,
        reason: "monitoring was changed by hand",
        data: { monitored: on, album_id: id },
      });
    },

    forget(id: number): void {
      found.delete(id);
      again.delete(id);
    },

    /** What an Album's page says; `search` is null while it is not searched for because it is there. */
    state(id: number) {
      const a = get(id)!;
      return {
        monitored: a.monitored === 1,
        search: there(id)
          ? null
          : {
              lastAt: a.last_search_at,
              nextAt: a.next_search_at,
              stopped: a.tries >= maxTries,
            },
      };
    },

    /** The Albums a person has to look at, with when their last Grab failed. */
    stopped: () =>
      roots().length
        ? db
            .query<
              { id: number; artist: string; title: string; since: number },
              [number]
            >(
              `SELECT id, artist, title, coalesce((SELECT max(updated_at) FROM grabs WHERE album_id = a.id), added_at) AS since
               FROM albums a WHERE tries >= ? AND monitored = 1
                 AND NOT EXISTS (SELECT 1 FROM grabs WHERE album_id = a.id AND state NOT IN ('imported', 'failed'))
               ORDER BY since DESC`,
            )
            .all(maxTries)
            .filter((a) => !there(a.id))
        : [],
  };
}

export type AlbumSearch = ReturnType<typeof createAlbumSearch>;
