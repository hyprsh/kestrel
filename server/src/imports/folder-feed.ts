// The durable feed of Title folder changes, read by other tools (the Silo plugin) through a marker. Pruning deletes a
// prefix of ids and never the newest row, so a marker m is answerable exactly when MIN(id)-1 <= m <= MAX(id).
import type { Store } from "../db/store.ts";

const retentionMs = 30 * 24 * 3_600_000;
const prefix = "fc1:";

export type ChangeKind = "created" | "modified" | "deleted";

export function createFolderFeed({ db }: Store, now: () => number = Date.now) {
  return {
    /** An existing folder is created when its last row is absent or deleted, else modified. */
    record(path: string, exists: boolean): void {
      const last = db
        .query<{ kind: ChangeKind }, [string]>(
          "SELECT kind FROM folder_changes WHERE path = ? ORDER BY id DESC LIMIT 1",
        )
        .get(path);
      const kind: ChangeKind = !exists
        ? "deleted"
        : last && last.kind !== "deleted"
          ? "modified"
          : "created";
      db.query(
        "INSERT INTO folder_changes (at, path, kind) VALUES (?, ?, ?)",
      ).run(now(), path, kind);
    },

    /** The changes after `marker`, oldest first. Without one: nothing, and where the feed stands now. */
    changes(marker = "", limit = 1000) {
      const { min, max } = db
        .query<{ min: number; max: number }, []>(
          "SELECT coalesce(min(id), 0) AS min, coalesce(max(id), 0) AS max FROM folder_changes",
        )
        .get()!;
      const at = (id: number) => `${prefix}${id}`;
      const nothing = { changes: [], next_marker: at(max), more: false };
      if (!marker) return { ...nothing, expired: false };
      const digits = marker.startsWith(prefix)
        ? marker.slice(prefix.length)
        : "";
      const from = /^\d+$/.test(digits) ? Number(digits) : -1;
      if (from < 0 || from > max || (max > 0 ? from < min - 1 : from !== 0))
        return { ...nothing, expired: true };
      const rows = db
        .query<
          { id: number; at: number; path: string; kind: ChangeKind },
          [number, number]
        >(
          "SELECT id, at, path, kind FROM folder_changes WHERE id > ? ORDER BY id LIMIT ?",
        )
        .all(from, limit + 1);
      const page = rows.slice(0, limit);
      return {
        changes: page.map((r) => ({
          path: r.path,
          kind: r.kind,
          at: new Date(r.at).toISOString(),
        })),
        next_marker: at(page.at(-1)?.id ?? from),
        expired: false,
        more: rows.length > limit,
      };
    },

    prune(): void {
      db.query(
        "DELETE FROM folder_changes WHERE id <= (SELECT max(id) FROM folder_changes WHERE at < ?) AND id < (SELECT max(id) FROM folder_changes)",
      ).run(now() - retentionMs);
    },
  };
}

export type FolderFeed = ReturnType<typeof createFolderFeed>;
