// The Stats screen's figures, worked out from what Kestrel already keeps: finished Grabs, the searches each indexer
// answered, when the download client started and finished a Grab, files with their parse and size, Requests, and the
// Root folders' disks. It writes nothing. A figure it cannot work out is null, never a guess.
import type { SQLQueryBindings } from "bun:sqlite";
import type { Store } from "../db/store.ts";

const dayMs = 86_400_000;

export const ranges = { "7d": 7, "30d": 30, "90d": 90 } as const;

/** The range's days as instants: [from, to) runs from the first day's UTC midnight to the midnight after today. */
export interface Window {
  from: number;
  to: number;
  prevFrom: number;
  prevTo: number;
}

export function windowOf(now: number, days: number): Window {
  const to = (Math.floor(now / dayMs) + 1) * dayMs;
  const from = to - days * dayMs;
  return { from, to, prevFrom: from - days * dayMs, prevTo: from };
}

/** A run of whole UTC days, [from, to). */
export interface Period {
  from: number;
  to: number;
}

/**
 * The chart columns, oldest first: a day each for 7 days, a week each for 30 and 90. They are aligned to the end of the
 * range, so only the oldest can be a part of a week.
 */
export function periodsOf({ from, to }: Window, days: number): Period[] {
  const step = (days <= 7 ? 1 : 7) * dayMs;
  const out: Period[] = [];
  for (let end = to; end > from; end -= step)
    out.unshift({ from: Math.max(end - step, from), to: end });
  return out;
}

/** The median (the mean of the middle two for an even count); null for none. */
export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const query = <T>({ db }: Store, sql: string, ...args: SQLQueryBindings[]) =>
  db.query<T, SQLQueryBindings[]>(sql).all(...args);

/** Each indexer's median answer time over the last day of searches, by instance id. */
export function responseTimes(store: Store, now: number): Map<number, number> {
  const rows = query<{ id: number; ms: number }>(
    store,
    "SELECT indexer_id AS id, duration_ms AS ms FROM indexer_searches WHERE ok = 1 AND indexer_id IS NOT NULL AND at >= ?",
    now - dayMs,
  );
  const by = Map.groupBy(rows, (r) => r.id);
  return new Map(
    [...by].map(([id, list]) => [
      id,
      Math.round(median(list.map((r) => r.ms))!),
    ]),
  );
}

export interface Indexer {
  id: number;
  name: string;
  imported: number;
  failed: number;
  searches: number;
  /** Answered searches that returned a Release fitting a Version, over all answered; null with none answered. */
  hitRate: number | null;
  medianAnswerMs: number | null;
}

/** A deleted indexer's Grabs and searches have lost their id, so they are left out. */
function indexersIn(store: Store, { from, to }: Window): Indexer[] {
  const grabs = query<{
    id: number;
    name: string;
    imported: number;
    failed: number;
  }>(
    store,
    `SELECT indexer_id AS id, max(indexer_name) AS name, count(*) FILTER (WHERE state = 'imported') AS imported, count(*) FILTER (WHERE state = 'failed') AS failed
     FROM grabs WHERE indexer_id IS NOT NULL AND state IN ('imported', 'failed') AND updated_at >= ? AND updated_at < ? GROUP BY indexer_id`,
    from,
    to,
  );
  const searches = query<{
    id: number;
    name: string;
    searches: number;
    answered: number;
    hits: number;
  }>(
    store,
    `SELECT indexer_id AS id, max(indexer_name) AS name, count(*) AS searches, count(*) FILTER (WHERE ok = 1) AS answered, count(*) FILTER (WHERE ok = 1 AND fit = 1) AS hits
     FROM indexer_searches WHERE indexer_id IS NOT NULL AND at >= ? AND at < ? GROUP BY indexer_id`,
    from,
    to,
  );
  const times = Map.groupBy(
    query<{ id: number; ms: number }>(
      store,
      "SELECT indexer_id AS id, duration_ms AS ms FROM indexer_searches WHERE indexer_id IS NOT NULL AND ok = 1 AND at >= ? AND at < ?",
      from,
      to,
    ),
    (r) => r.id,
  );
  const by = new Map<number, Indexer>();
  const get = (id: number, name: string) => {
    const found = by.get(id) ?? {
      id,
      name,
      imported: 0,
      failed: 0,
      searches: 0,
      hitRate: null,
      medianAnswerMs: null,
    };
    by.set(id, found);
    return found;
  };
  for (const g of grabs)
    Object.assign(get(g.id, g.name), {
      imported: g.imported,
      failed: g.failed,
    });
  for (const s of searches) {
    const answer = median((times.get(s.id) ?? []).map((r) => r.ms));
    Object.assign(get(s.id, s.name), {
      name: s.name,
      searches: s.searches,
      hitRate: s.answered ? s.hits / s.answered : null,
      medianAnswerMs: answer === null ? null : Math.round(answer),
    });
  }
  return [...by.values()].sort(
    (a, b) => b.imported - a.imported || a.name.localeCompare(b.name),
  );
}

/** The lowest Hit rate an indexer can have and still be called the best. */
const bestMinHitRate = 0.5;

/** The most imported Grabs among those with a Hit rate of at least half; ties to Hit rate, fewer failures, name. */
export function bestIndexer(indexers: Indexer[]): number | null {
  const fit = indexers.filter(
    (i) => i.imported > 0 && i.hitRate !== null && i.hitRate >= bestMinHitRate,
  );
  fit.sort(
    (a, b) =>
      b.imported - a.imported ||
      b.hitRate! - a.hitRate! ||
      a.failed - b.failed ||
      a.name.localeCompare(b.name),
  );
  return fit[0]?.id ?? null;
}

function downloads(store: Store, window: Window, periods: Period[]) {
  const rows = query<{ size: number; started: number; done: number }>(
    store,
    `SELECT size, download_started_at AS started, download_done_at AS done FROM grabs
     WHERE download_started_at IS NOT NULL AND download_done_at >= ? AND download_done_at < ?`,
    window.from,
    window.to,
  );
  const timed = rows.filter((r) => r.done > r.started);
  const speed = (list: typeof rows) => {
    const ms = list.reduce((n, r) => n + r.done - r.started, 0);
    return ms ? list.reduce((n, r) => n + r.size, 0) / (ms / 1000) : null;
  };
  // Those the client reported failed, not the ones Import rejected or that went missing.
  const [failed] = query<{ n: number }>(
    store,
    "SELECT count(*) AS n FROM grabs WHERE state = 'failed' AND failure IN ('download_failed', 'encrypted') AND updated_at >= ? AND updated_at < ?",
    window.from,
    window.to,
  );
  const took = median(timed.map((r) => r.done - r.started));
  return {
    completed: rows.length,
    failed: failed!.n,
    avgBytesPerSecond: speed(timed),
    medianDownloadSeconds: took === null ? null : Math.round(took / 1000),
    speed: periods.map((p) => ({
      ...p,
      bytesPerSecond: speed(
        timed.filter((r) => r.done >= p.from && r.done < p.to),
      ),
    })),
  };
}

/** Each resolution's files by the class of their source: Blu-ray and Remux, WEB-DL, or anything lower. */
function quality(store: Store) {
  const rows = query<{
    resolution: "hd" | "uhd";
    source: string;
    modifier: string;
    files: number;
  }>(
    store,
    `SELECT v.resolution, coalesce(json_extract(f.parsed_release, '$.quality.quality.source'), '') AS source,
            coalesce(json_extract(f.parsed_release, '$.quality.quality.modifier'), '') AS modifier, count(*) AS files
     FROM files f JOIN versions v ON v.id = f.version_id GROUP BY 1, 2, 3`,
  );
  return (["hd", "uhd"] as const).flatMap((resolution) => {
    const own = rows.filter((r) => r.resolution === resolution);
    if (!own.length) return [];
    const out = {
      resolution,
      files: 0,
      remux_bluray: 0,
      web_dl: 0,
      webrip_or_lower: 0,
    };
    for (const r of own) {
      out.files += r.files;
      const best =
        r.modifier === "remux" ||
        r.source === "bluray" ||
        r.source === "blurayraw";
      out[
        best
          ? "remux_bluray"
          : r.source === "webdl"
            ? "web_dl"
            : "webrip_or_lower"
      ] += r.files;
    }
    return [out];
  });
}

/** The most release groups listed: the Stats screen shows five and expands in place to the rest. */
const maxGroups = 50;

function requests(store: Store, { from, to }: Window) {
  const rows = query<{
    source: string;
    requester: string;
    name: string;
    created: number;
    versions: number;
    filled: number;
    filledAt: number | null;
  }>(
    store,
    `SELECT r.source, r.requester_id AS requester, r.requester_name AS name, r.created_at AS created,
            count(v.resolution) AS versions, count(v.filled_at) AS filled, max(v.filled_at) AS filledAt
     FROM requests r LEFT JOIN request_versions v ON v.request_id = r.id
     WHERE r.outcome = 'accepted' AND r.created_at >= ? AND r.created_at < ? GROUP BY r.id ORDER BY r.id`,
    from,
    to,
  );
  const by = new Map<
    string,
    { name: string; source: string; requests: number; done: number }
  >();
  const took: number[] = [];
  let done = 0;
  for (const r of rows) {
    const key = JSON.stringify([r.source, r.requester]);
    const requester = by.get(key) ?? {
      name: r.name,
      source: r.source.slice(0, 1).toUpperCase() + r.source.slice(1),
      requests: 0,
      done: 0,
    };
    by.set(key, requester);
    requester.name = r.name;
    requester.requests++;
    if (r.versions && r.filled === r.versions) {
      requester.done++;
      done++;
      if (r.filledAt! >= r.created) took.push(r.filledAt! - r.created);
    }
  }
  const fulfil = median(took);
  return {
    total: rows.length,
    searching: rows.length - done,
    median_fulfil_seconds: fulfil === null ? null : Math.round(fulfil / 1000),
    requesters: [...by.values()].sort((a, b) => b.requests - a.requests),
  };
}

export interface Disk {
  path: string;
  free: number;
  total: number;
}

/** The Root folders' disks and how fast the Library grows. A disk shared by several folders is counted once. */
export function storageOf(
  disks: Disk[],
  grabbedBytes: number,
  days: number,
  libraryBytes: number,
  seriesBytes: number,
) {
  const distinct = [
    ...new Map(disks.map((d) => [`${d.free}:${d.total}`, d])).values(),
  ];
  const free = distinct.reduce((n, d) => n + d.free, 0);
  const weekly =
    grabbedBytes > 0 ? Math.floor(grabbedBytes / (days / 7)) : null;
  return {
    disks: disks.map((d) => ({
      path: d.path,
      free_bytes: d.free,
      total_bytes: d.total,
    })),
    free_bytes: free,
    total_bytes: distinct.reduce((n, d) => n + d.total, 0),
    growth_bytes_per_week: weekly,
    series_share: libraryBytes > 0 ? seriesBytes / libraryBytes : null,
    months_until_full: weekly && free > 0 ? free / ((weekly * 52) / 12) : null,
  };
}

/** Everything the database says for a range, apart from what needs the Library's rules. */
export function compute(
  store: Store,
  now: number,
  days: number,
  disks: Disk[],
) {
  const window = windowOf(now, days);
  const periods = periodsOf(window, days);

  const finished = query<{ day: number; imported: number; failed: number }>(
    store,
    `SELECT updated_at / ${dayMs} AS day, count(*) FILTER (WHERE state = 'imported') AS imported, count(*) FILTER (WHERE state = 'failed') AS failed
     FROM grabs WHERE state IN ('imported', 'failed') AND updated_at >= ? AND updated_at < ? GROUP BY day`,
    window.from,
    window.to,
  );
  const byDay = new Map(finished.map((d) => [d.day * dayMs, d]));
  const perDay = Array.from({ length: days }, (_, i) => {
    const day = window.from + i * dayMs;
    const found = byDay.get(day);
    return { day, imported: found?.imported ?? 0, failed: found?.failed ?? 0 };
  });
  const sum = (list: typeof perDay, key: "imported" | "failed") =>
    list.reduce((n, d) => n + d[key], 0);
  const columns = periods.map((p) => {
    const own = perDay.filter((d) => d.day >= p.from && d.day < p.to);
    return { ...p, imported: sum(own, "imported"), failed: sum(own, "failed") };
  });

  const [titles] = query<{ titles: number; movies: number; series: number }>(
    store,
    "SELECT count(*) AS titles, count(*) FILTER (WHERE kind = 'movie') AS movies, count(*) FILTER (WHERE kind = 'series') AS series FROM titles",
  );
  const bytes = query<{ kind: string; bytes: number }>(
    store,
    "SELECT t.kind, sum(f.size) AS bytes FROM files f JOIN versions v ON v.id = f.version_id JOIN titles t ON t.id = v.title_id GROUP BY t.kind",
  );
  const libraryBytes = bytes.reduce((n, k) => n + k.bytes, 0);

  // The files that Grabs brought in the range.
  const grabbed = query<{ size: number; group: string | null }>(
    store,
    `SELECT size, json_extract(parsed_release, '$.releaseGroup') AS "group" FROM files WHERE grab_id IS NOT NULL AND imported_at >= ? AND imported_at < ?`,
    window.from,
    window.to,
  );
  const groups = [
    ...Map.groupBy(
      grabbed.filter((f) => f.group),
      (f) => f.group!,
    ),
  ].map(([name, list]) => ({ name, files: list.length }));
  groups.sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));

  const indexers = indexersIn(store, window);
  return {
    window,
    library: { ...titles!, bytes: libraryBytes },
    grabs: {
      imported: sum(perDay, "imported"),
      failed: sum(perDay, "failed"),
      perDay,
      columns,
    },
    indexers,
    best: bestIndexer(indexers),
    client: downloads(store, window, periods),
    quality: quality(store),
    releaseGroups: groups.slice(0, maxGroups),
    requests: requests(store, window),
    storage: storageOf(
      disks,
      grabbed.reduce((n, f) => n + f.size, 0),
      days,
      libraryBytes,
      bytes.find((k) => k.kind === "series")?.bytes ?? 0,
    ),
  };
}
