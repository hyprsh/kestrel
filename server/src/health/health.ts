// Needs attention: the conditions Kestrel cannot fix itself. A row is raised when one is noticed and cleared when it
// goes. Whoever notices a problem calls `raise`, and `clear` where it ends; the key names the condition, so a repeat
// bumps one row instead of adding another. The Log hears of a row only when it appears and when it goes.
import type { Store } from "../db/store.ts";
import type { History, NewEvent } from "../history/history.ts";
import { type Trigger, triggerNow } from "../history/trigger.ts";

/** Blocking rows come first. */
export type Severity = "blocking" | "warning";

/** What a row is about, for the actions it offers. */
export interface Subject {
  titleId?: number;
  versionId?: number;
  grabId?: number;
  pluginInstanceId?: number;
}

export interface Issue {
  key: string;
  /** What sort of condition it is; the API picks a row's actions by it. */
  kind: string;
  severity: Severity;
  message: string;
  subject?: Subject;
  /** A one-off warning, which the admin may dismiss. The others stay until the condition goes. */
  dismissible?: boolean;
}

export interface IssueRow extends Required<Issue> {
  id: number;
  count: number;
  firstAt: number;
  lastAt: number;
}

/** When Kestrel tried a failing connection and failed, oldest first. */
export type Attempts = number[];

interface Stored {
  id: number;
  key: string;
  kind: string;
  severity: Severity;
  subject: string;
  message: string;
  dismissible: number;
  count: number;
  first_at: number;
  last_at: number;
}

const fromStored = (r: Stored): IssueRow => ({
  id: r.id,
  key: r.key,
  kind: r.kind,
  severity: r.severity,
  subject: JSON.parse(r.subject),
  message: r.message,
  dismissible: r.dismissible === 1,
  count: r.count,
  firstAt: r.first_at,
  lastAt: r.last_at,
});

const trigger = (): Trigger =>
  triggerNow() ?? { kind: "job", actor: null, via: "health" };

export function createIssues(
  { db }: Store,
  history: History,
  now: () => number = Date.now,
) {
  const stored = (key: string) =>
    db
      .query<Stored, [string]>("SELECT * FROM health_issues WHERE key = ?")
      .get(key);

  const record = (event: Omit<NewEvent, "trigger">) =>
    history.record({ ...event, trigger: trigger() });

  /**
   * The Grabs an outage of the download client or an indexer held up: those not yet imported (`waited`) and those the
   * client lost since it began (`lost`).
   */
  function heldUp(row: Stored, since: number) {
    if (
      row.kind !== "download_client_unreachable" &&
      row.kind !== "indexer_failing"
    )
      return null;
    const indexer =
      row.kind === "indexer_failing"
        ? ((JSON.parse(row.subject) as Subject).pluginInstanceId ?? 0)
        : 0;
    return db
      .query<{ waited: number; lost: number }, [number, number]>(
        `SELECT coalesce(sum(state NOT IN ('imported', 'failed')), 0) AS waited,
                coalesce(sum(state = 'failed' AND failure = 'lost' AND updated_at >= ?1), 0) AS lost
         FROM grabs WHERE ?2 = 0 OR indexer_id = ?2`,
      )
      .get(since, indexer)!;
  }

  /** Shows the Issue, or bumps the row of its key; a dismissed one shows again. */
  function raise(issue: Issue): void {
    const at = now();
    const existed = stored(issue.key) !== null;
    db.query(
      `INSERT INTO health_issues (key, kind, severity, subject, message, dismissible, first_at, last_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
       ON CONFLICT (key) DO UPDATE SET kind = ?2, severity = ?3, subject = ?4, message = ?5, dismissible = ?6, last_at = ?7, count = count + 1, dismissed_at = NULL`,
    ).run(
      issue.key,
      issue.kind,
      issue.severity,
      JSON.stringify(issue.subject ?? {}),
      issue.message,
      issue.dismissible ?? false,
      at,
    );
    if (existed) return;
    record({
      kind: "health_raised",
      message: issue.message,
      reason: `raised by the ${issue.kind} check`,
      titleId: issue.subject?.titleId,
      versionId: issue.subject?.versionId,
      grabId: issue.subject?.grabId,
      data: { key: issue.key, kind: issue.kind, severity: issue.severity },
    });
  }

  /** Removes the row, if there is one. `attempts` are a recovered connection's failed tries, for the Log. */
  function clear(key: string, attempts: Attempts = []): void {
    const row = stored(key);
    if (!row) return;
    db.query("DELETE FROM health_issues WHERE key = ?").run(key);
    const held = attempts.length ? heldUp(row, attempts[0]!) : null;
    record({
      kind: "health_cleared",
      message: `Cleared: ${row.message}`,
      reason: `the ${row.kind} check no longer finds the problem`,
      data: {
        key,
        kind: row.kind,
        severity: row.severity,
        ...(attempts.length && {
          attempts: attempts.map((t) => new Date(t).toISOString()),
          recovered_at: new Date(now()).toISOString(),
        }),
        ...held,
      },
    });
  }

  return {
    raise,
    clear,
    /** Whether there is a row of this key, dismissed or not. */
    has: (key: string): boolean => stored(key) !== null,

    /** Clears every row of a kind whose key is not in `keep`: how a check retires rows whose subject is gone. */
    clearExcept(kind: string, keep: string[] = []): void {
      const rows = db
        .query<{ key: string }, [string]>(
          "SELECT key FROM health_issues WHERE kind = ?",
        )
        .all(kind);
      for (const { key } of rows) if (!keep.includes(key)) clear(key);
    },

    /** The rows that show, Blocking first, then newest first. */
    list: (): IssueRow[] =>
      db
        .query<Stored, []>(
          "SELECT * FROM health_issues WHERE dismissed_at IS NULL ORDER BY severity = 'blocking' DESC, first_at DESC, id DESC",
        )
        .all()
        .map(fromStored),

    /** Hides a one-off warning until its condition recurs. */
    dismiss(id: number): "dismissed" | "not_dismissible" | "not_found" {
      if (
        db
          .query(
            "UPDATE health_issues SET dismissed_at = ? WHERE id = ? AND dismissible = 1",
          )
          .run(now(), id).changes
      )
        return "dismissed";
      return db.query("SELECT 1 FROM health_issues WHERE id = ?").get(id)
        ? "not_dismissible"
        : "not_found";
    },
  };
}

export type Issues = ReturnType<typeof createIssues>;
