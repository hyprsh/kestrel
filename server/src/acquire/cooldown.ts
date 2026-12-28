// The cooldown between the retries that rejected Imports start, kept with the Version's search state so that a restart
// keeps it: the first rejection retries at once, each further one in a row waits twice as long, up to a day.
import type { Store } from "../db/store.ts";

const startMs = 15 * 60_000;
const maxMs = 24 * 60 * 60_000;

const cooldownMs = (nth: number) =>
  Math.min(startMs * 2 ** Math.min(Math.max(nth - 1, 0), 20), maxMs);

export function createCooldown({
  store: { db },
  now = Date.now,
}: {
  store: Store;
  now?: () => number;
}) {
  return {
    /** Records a rejection and says whether to retry now. One that waits is due when the cooldown ends. */
    note(versionId: number): boolean {
      const at = now();
      const held = db
        .query<{ count: number | null; until: number | null }, [number]>(
          "SELECT max(retry_count) AS count, max(retry_not_before) AS until FROM search_state WHERE version_id = ?",
        )
        .get(versionId)!;
      const count = Math.min((held.count ?? 0) + 1, 40);
      const ready = held.until === null || at >= held.until;
      const until = ready ? at + cooldownMs(count) : held.until!;
      db.query(
        "UPDATE search_state SET retry_count = ?, retry_not_before = ? WHERE version_id = ?",
      ).run(count, until, versionId);
      if (!ready)
        db.query(
          "UPDATE search_state SET next_missing_at = ?1 WHERE version_id = ?2 AND (next_missing_at IS NULL OR next_missing_at > ?1)",
        ).run(until, versionId);
      return ready;
    },
    clear(versionId: number): void {
      db.query(
        "UPDATE search_state SET retry_count = 0, retry_not_before = NULL WHERE version_id = ?",
      ).run(versionId);
    },
  };
}
