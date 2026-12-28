import type { Store } from "../db/store.ts";
import { type Trigger, withTrigger } from "../history/trigger.ts";

/** How many finished passes are kept per loop, for the Health screen's run bars. */
const keptRuns = 10;

export interface Pass {
  /** Aborts at shutdown. */
  signal: AbortSignal;
  progress(done: number, total: number): void;
  outcome(kind: string, text: string): void;
}

export interface Loop {
  name: string;
  /** One pass. It must be idempotent: a restart resumes from the domain rows, not from a queue. */
  run(pass: Pass): unknown;
  /** The wait between passes. */
  everyMs: number;
  /** The shorter wait while `busy` says there is work. */
  busyEveryMs?: number;
  busy?: () => boolean;
  /** For a loop that only checks whether its work is due: how often it does it. */
  runsEveryMs?: number;
  /** Whether "Run now" may kick it. */
  runnable?: boolean;
  /** The setting that turns its work off, if one does now. */
  disabledBy?: () => "github_check" | "trash_auto_update" | null;
  /** What its events name. Default: the job, by the loop's name. */
  trigger?: Trigger;
}

export interface Run {
  startedAt: number;
  finishedAt: number;
  error: string | null;
}

interface State {
  loop: Loop;
  startedAt: number | null;
  nextAt: number | null;
  recent: Run[];
  progress: { done: number; total: number } | null;
  outcome: { kind: string; text: string; at: number } | null;
  pass: Promise<void> | null;
  again: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** The background loops: each passes once at start, then again after its wait or when kicked. */
export function createRunner({ db }: Store, now: () => number = Date.now) {
  const states = new Map<string, State>();
  const stopping = new AbortController();
  let started = false;

  function state(name: string): State {
    const found = states.get(name);
    if (!found) throw new Error(`no loop ${name}`);
    return found;
  }

  // One pass at a time: a call during a pass joins it.
  function pass(name: string): Promise<void> {
    const s = state(name);
    s.pass ??= runPass(s);
    return s.pass;
  }

  async function runPass(s: State): Promise<void> {
    clearTimeout(s.timer);
    const startedAt = now();
    Object.assign(s, { startedAt, nextAt: null, progress: null, again: false });
    let error: string | null = null;
    const handle: Pass = {
      signal: stopping.signal,
      progress: (done, total) => (s.progress = { done, total }),
      outcome: (kind, text) => (s.outcome = { kind, text, at: now() }),
    };
    try {
      // A microtask later, so that a synchronous pass cannot finish before `s.pass` is set.
      await Promise.resolve();
      await withTrigger(
        s.loop.trigger ?? { kind: "job", actor: null, via: s.loop.name },
        async () => s.loop.run(handle),
      );
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.message : String(thrown);
      if (!stopping.signal.aborted)
        console.error(`job ${s.loop.name} failed:`, thrown);
    }
    const run = { startedAt, finishedAt: now(), error };
    Object.assign(s, { startedAt: null, progress: null });
    s.recent = [...s.recent, run].slice(-keptRuns);
    try {
      db.query(
        "INSERT INTO job_runs (name, started_at, finished_at, error) VALUES (?, ?, ?, ?)",
      ).run(s.loop.name, run.startedAt, run.finishedAt, error);
      db.query(
        "DELETE FROM job_runs WHERE name = ?1 AND id NOT IN (SELECT id FROM job_runs WHERE name = ?1 ORDER BY id DESC LIMIT ?2)",
      ).run(s.loop.name, keptRuns);
    } catch (thrown) {
      console.warn(`saving job ${s.loop.name}'s run failed:`, thrown);
    }
    // Cleared in the same step as the next pass is scheduled, so no kick falls between them.
    s.pass = null;
    if (!started || stopping.signal.aborted) return;
    let busy = false;
    try {
      busy = s.loop.busy?.() ?? false;
    } catch (thrown) {
      console.error(
        `job ${s.loop.name}: asking whether it is busy failed:`,
        thrown,
      );
    }
    const wait = s.again
      ? 0
      : busy
        ? (s.loop.busyEveryMs ?? s.loop.everyMs)
        : s.loop.everyMs;
    s.nextAt = now() + wait;
    s.timer = setTimeout(() => void pass(s.loop.name), wait);
  }

  return {
    add(loop: Loop): void {
      if (states.has(loop.name)) throw new Error(`duplicate loop ${loop.name}`);
      const recent = db
        .query<Run, [string, number]>(
          "SELECT started_at AS startedAt, finished_at AS finishedAt, error FROM job_runs WHERE name = ? ORDER BY id DESC LIMIT ?",
        )
        .all(loop.name, keptRuns)
        .reverse();
      states.set(loop.name, {
        loop,
        startedAt: null,
        nextAt: null,
        recent,
        progress: null,
        outcome: null,
        pass: null,
        again: false,
        timer: undefined,
      });
      if (started) void pass(loop.name);
    },
    pass,
    has: (name: string) => states.has(name),
    /** Wakes a loop now. A kick during a pass makes one more pass follow. */
    kick(name: string): void {
      const s = states.get(name);
      if (!s) return;
      if (s.pass) s.again = true;
      else if (started) void pass(name);
    },
    start(): void {
      started = true;
      for (const name of states.keys()) void pass(name);
    },
    /** Stops the timers, aborts the passes and waits for them. */
    async stop(): Promise<void> {
      started = false;
      stopping.abort();
      for (const s of states.values()) clearTimeout(s.timer);
      await Promise.all([...states.values()].map((s) => s.pass));
    },
    /** The loops in the order they were added. */
    list() {
      return [...states.values()].map(
        ({ loop, startedAt, nextAt, recent, progress, outcome }) => ({
          loop,
          startedAt,
          nextAt,
          recent,
          progress,
          outcome,
        }),
      );
    },
  };
}

export type Runner = ReturnType<typeof createRunner>;
