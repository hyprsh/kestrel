import type { Store } from "../db/store.ts";

/** The settings table: one JSON document per section. */
export function createDocuments({ db }: Store) {
  return {
    /** undefined for a section never saved. */
    get<T>(key: string): T | undefined {
      const row = db
        .query<{ value: string }, [string]>(
          "SELECT value FROM settings WHERE key = ?",
        )
        .get(key);
      return row ? (JSON.parse(row.value) as T) : undefined;
    },
    put(key: string, value: unknown): void {
      db.query(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
      ).run(key, JSON.stringify(value));
    },
  };
}

export type Documents = ReturnType<typeof createDocuments>;
