import type { SQLQueryBindings } from "bun:sqlite";
import type { EventKind } from "../api/contract/events.ts";
import type { Store } from "../db/store.ts";
import { type Trigger, triggerNow } from "./trigger.ts";

/** How long routine events are kept. The others are kept forever. */
export const routineDays = 30;
const day = 24 * 60 * 60 * 1000;

/** The kinds pruned after 30 days and left out of the Log unless asked for. A piece adds its own kinds here. */
export const routineKinds = new Set([
  "grab_downloading",
  "grab_completed",
  "adoption_scanned",
  "title_refreshed",
  "search",
  "search_skipped",
  "original_offered",
  "file_rescored",
]);
// What the Log's Errors and Warnings views show.
const errorKinds = ["grab_failed", "import_rejected", "blocklist"];
const warningKinds = [
  "import_stalled",
  "health_raised",
  "original_offered",
  "trash_rejected",
];

/**
 * What a bulk change writes for each Title: kept for the Title's own history (`bulk_part` in its data) and left out of
 * the Log, where the bulk change has one entry.
 */
const bulkKinds = new Set([
  "monitoring",
  "version_added",
  "version_changed",
  "version_removed",
  "title_removed",
  "file_misfit",
  "file_rescored",
]);
// The kinds first, so that no other payload is parsed.
const notBulkPart = `NOT (kind IN (${[...bulkKinds].map((kind) => `'${kind}'`).join(", ")}) AND json_extract(data, '$.bulk_part') IS 1)`;

/** How many Titles an entry about several names in its message, and in its data. */
const namedInMessage = 3;
const namedInData = 500;

/** The Titles of an entry about several: the first few for its message, and `count` and `titles` for its data. */
export function nameTitles(titles: { id: number; name: string }[]) {
  const more = titles.length - namedInMessage;
  const names = titles.slice(0, namedInMessage).map((t) => t.name);
  return {
    text: `${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}`,
    data: { count: titles.length, titles: titles.slice(0, namedInData) },
  };
}

/** A resolution as a message names it. */
export const resolutionName = (resolution: "hd" | "uhd") =>
  resolution === "uhd" ? "4K" : "HD";

export interface NewEvent {
  kind: EventKind;
  message: string;
  /** Why it happened, or why something was not done. */
  reason: string;
  /** Left out, the one the request or the job pass carries. */
  trigger?: Trigger;
  titleId?: number;
  versionId?: number;
  episodeId?: number;
  grabId?: number;
  requestId?: number;
  albumId?: number;
  data?: Record<string, unknown>;
}

export interface Event {
  id: number;
  at: number;
  kind: string;
  routine: boolean;
  titleId: number | null;
  versionId: number | null;
  episodeId: number | null;
  grabId: number | null;
  requestId: number | null;
  message: string;
  trigger: Trigger;
  reason: string;
  data: Record<string, unknown> | null;
}

export interface Filter {
  kinds?: string[];
  excludeKinds?: string[];
  titleIds?: number[];
  excludeTitleIds?: number[];
  resolutions?: string[];
  excludeResolutions?: string[];
  triggers?: string[];
  excludeTriggers?: string[];
  routine?: boolean;
  before?: number;
  limit?: number;
}

interface Row {
  id: number;
  at: number;
  kind: string;
  routine: number;
  title_id: number | null;
  version_id: number | null;
  episode_id: number | null;
  grab_id: number | null;
  request_id: number | null;
  trigger_kind: Trigger["kind"];
  trigger_actor: string | null;
  trigger_via: string | null;
  reason: string | null;
  message: string;
  data: string | null;
}

/** The append-only events log. Every change a screen must see records one; the stream is told of each. */
export function createHistory({ db }: Store, now: () => number = Date.now) {
  const listeners = new Set<(event: NewEvent) => void>();

  return {
    onRecord(listener: (event: NewEvent) => void): void {
      listeners.add(listener);
    },

    /** Never throws for a failed write: losing a Log line must not fail the work that caused it. */
    record(event: NewEvent): void {
      const given = event.trigger ?? triggerNow();
      if (!given || !event.reason) {
        // A bug at the call: a test should fail on it, a running server should still write the line.
        const bug = `event ${event.kind} (${event.message}) has no trigger or no reason`;
        if (process.env.NODE_ENV === "test") throw new Error(bug);
        console.error(bug);
      }
      const part = !!given?.bulk && bulkKinds.has(event.kind);
      if (part) given!.bulk!.push(event);
      const trigger: Trigger = given ?? { kind: "job", actor: null, via: null };
      const log = errorKinds.includes(event.kind)
        ? console.error
        : warningKinds.includes(event.kind)
          ? console.warn
          : part || routineKinds.has(event.kind)
            ? null
            : console.log;
      log?.(`${event.kind}: ${event.message} (${event.reason})`);
      const data = part ? { ...event.data, bulk_part: true } : event.data;
      try {
        // Without its Title, such an entry is in nobody's history.
        if (!part || event.titleId)
          db.query(
            `INSERT INTO events (at, kind, routine, title_id, version_id, episode_id, grab_id, request_id, album_id, trigger_kind, trigger_actor, trigger_via, reason, message, data)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            now(),
            event.kind,
            routineKinds.has(event.kind),
            event.titleId ?? null,
            event.versionId ?? null,
            event.episodeId ?? null,
            event.grabId ?? null,
            event.requestId ?? null,
            event.albumId ?? null,
            trigger.kind,
            trigger.actor,
            trigger.via,
            event.reason ?? "",
            event.message,
            data ? JSON.stringify(data) : null,
          );
      } catch (error) {
        console.error(`recording a ${event.kind} event failed:`, error);
        return;
      }
      for (const listener of listeners) listener(event);
    },

    /** Newest first. */
    list(filter: Filter = {}): Event[] {
      const where: string[] = [];
      const args: SQLQueryBindings[] = [];
      // A list filter matches any of its values, passed as one JSON array.
      const list = (
        values: (string | number)[] | undefined,
        clause: string,
      ) => {
        if (!values?.length) return;
        where.push(clause.replace("?", "(SELECT value FROM json_each(?))"));
        args.push(JSON.stringify(values));
      };
      // An entry about several Titles names no Version, but its data has the resolution.
      const resolutionOf =
        "coalesce((SELECT resolution FROM versions WHERE versions.id = events.version_id), CASE WHEN title_id IS NULL THEN json_extract(data, '$.resolution') END)";
      list(filter.kinds, "kind IN ?");
      list(filter.excludeKinds, "kind NOT IN ?");
      list(filter.titleIds, "title_id IN ?");
      list(filter.excludeTitleIds, "coalesce(title_id, '') NOT IN ?");
      list(filter.resolutions, `${resolutionOf} IN ?`);
      list(filter.excludeResolutions, `coalesce(${resolutionOf}, '') NOT IN ?`);
      list(filter.triggers, "trigger_kind IN ?");
      list(filter.excludeTriggers, "trigger_kind NOT IN ?");
      if (!filter.titleIds?.length) where.push(notBulkPart);
      if (!filter.routine) where.push("routine = 0");
      if (filter.before !== undefined) {
        where.push("id < ?");
        args.push(filter.before);
      }
      const sql = `SELECT * FROM events ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC LIMIT ?`;
      return db
        .query<Row, SQLQueryBindings[]>(sql)
        .all(...args, filter.limit ?? 200)
        .map((row) => ({
          id: row.id,
          at: row.at,
          kind: row.kind,
          routine: row.routine === 1,
          titleId: row.title_id,
          versionId: row.version_id,
          episodeId: row.episode_id,
          grabId: row.grab_id,
          requestId: row.request_id,
          message: row.message,
          trigger: {
            kind: row.trigger_kind,
            actor: row.trigger_actor,
            via: row.trigger_via,
          },
          reason: row.reason ?? "",
          data: row.data ? JSON.parse(row.data) : null,
        }));
    },

    /** Events per kind, routine ones included, and when the oldest happened. */
    summary() {
      const counts = db
        .query<{ kind: string; count: number }, []>(
          `SELECT kind, count(*) AS count FROM events WHERE ${notBulkPart} GROUP BY kind ORDER BY kind`,
        )
        .all();
      const { oldest } = db
        .query<{ oldest: number | null }, []>(
          "SELECT min(at) AS oldest FROM events",
        )
        .get()!;
      return {
        counts: counts.map((c) => ({
          ...c,
          routine: routineKinds.has(c.kind),
        })),
        oldest,
      };
    },

    /** The last `days` days in buckets of `bucketMs`, oldest first, empty ones included, counted from the epoch. */
    histogram(bucketMs: number, days: number) {
      const first = Math.floor((now() - days * day) / bucketMs);
      const last = Math.floor(now() / bucketMs);
      const buckets = Array.from({ length: last - first + 1 }, (_, i) => ({
        at: (first + i) * bucketMs,
        events: 0,
        warnings: 0,
        errors: 0,
      }));
      const rows = db
        .query<{ bucket: number; kind: string; n: number }, [number, number]>(
          `SELECT at / ? AS bucket, kind, count(*) AS n FROM events WHERE at >= ? AND ${notBulkPart} GROUP BY 1, 2`,
        )
        .all(bucketMs, first * bucketMs);
      for (const row of rows) {
        const bucket = buckets[row.bucket - first];
        if (!bucket) continue;
        bucket[
          errorKinds.includes(row.kind)
            ? "errors"
            : warningKinds.includes(row.kind)
              ? "warnings"
              : "events"
        ] += row.n;
      }
      return buckets;
    },

    /** Deletes routine events older than 30 days and says how many. */
    prune(): number {
      return db
        .query("DELETE FROM events WHERE routine = 1 AND at < ?")
        .run(now() - routineDays * day).changes;
    },
  };
}

export type History = ReturnType<typeof createHistory>;
