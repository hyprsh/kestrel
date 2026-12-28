// Keeps Kestrel on TRaSH's latest Custom Formats and profiles. A daily
// check, or "Update from TRaSH", downloads the newest set and takes it whole or not at all.
//
// Stored files are re-scored under the new set before anything else decides on them, or the set is not taken.
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import type { RescoreSummary } from "../imports/rescore.ts";
import { type Trigger, triggerNow } from "../history/trigger.ts";
import type { Loop, Pass } from "../jobs/runner.ts";
import { recordChange } from "../settings/changes.ts";
import type { Kind } from "../release/types.ts";
import { diffSnapshots, type TrashDiff, type UsedProfile } from "./diff.ts";
import {
  compareUrl,
  type Commit,
  type Ref,
  type TrashFiles,
  type TrashSource,
} from "./github.ts";
import { resolveProfile } from "./profile.ts";
import { embeddedSnapshot, loadSnapshot, type Snapshot } from "./snapshot.ts";
import { trashFiles } from "./trash.gen.ts";

const CONFIG = "trash";
const KEPT = "trash_snapshot";
const hour = 3_600_000;

interface Config {
  auto_update?: boolean;
  checked_at?: number;
}

/** the set last in use, kept so a restart has it and the next one can say what changed */
interface Kept {
  commit: string;
  committed_at: string;
  files: TrashFiles;
}

export interface UpdatesDeps {
  store: Store;
  history: History;
  source: TrashSource;
  /** The Profiles in use, for the Log and for refusing a set that would leave one without its TRaSH profile. */
  used: () => (UsedProfile & { inUse: Kind[] })[];
  /** Re-scores the stored files under the active set. */
  rescore?: (why: string) => RescoreSummary;
  /** Wakes the loop. */
  kick: () => void;
  /** The set compiled into the binary. */
  bundled?: { snapshot: Snapshot; files: () => TrashFiles };
  now?: () => number;
  /** "Check GitHub for updates": off stops the daily check too. */
  githubAllowed?: () => boolean;
  /** A set was refused whole, or one was taken after that. */
  onRejected?: (message: string) => void;
  onUpdated?: () => void;
}

const short = (commit: string) => commit.slice(0, 7);
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function load(files: TrashFiles, { commit, committedAt }: Ref): Snapshot {
  const parsed = Object.entries(files).map(([path, text]) => {
    try {
      return [path, JSON.parse(text) as unknown];
    } catch (error) {
      throw new Error(`${path}: ${messageOf(error)}`, { cause: error });
    }
  });
  return loadSnapshot(Object.fromEntries(parsed), commit, committedAt);
}

const embeddedFiles = () =>
  Object.fromEntries(
    Object.entries(trashFiles).map(([path, json]) => [
      path,
      JSON.stringify(json),
    ]),
  );

/** What the re-score did, as the end of the Log's sentence. */
function rescored(sum: RescoreSummary | undefined): string {
  const count = (n: number, noun: string) =>
    `${n} ${noun}${n === 1 ? "" : "s"}`;
  const files = (sum?.up ?? 0) + (sum?.down ?? 0);
  const wanted = sum?.wanted.length ?? 0;
  return [
    files && `, ${count(files, "file")} re-scored`,
    wanted && `, ${count(wanted, "Title")} Wanted`,
  ]
    .filter(Boolean)
    .join("");
}

function summary(diff: TrashDiff | undefined): string {
  if (!diff) return "what changed isn't known";
  const formats = (op: string) =>
    diff.changes.filter((c) => c.what === "custom_format" && c.op === op)
      .length;
  const added = formats("added");
  const removed = formats("removed");
  const changed = diff.changes.length - added - removed;
  const count = (n: number) => `${n} Custom Format${n === 1 ? "" : "s"}`;
  const parts = [
    added && `${count(added)} added`,
    removed && `${count(removed)} removed`,
    changed && `${changed} changed`,
  ].filter(Boolean);
  return parts.join(", ") || "nothing you use changed";
}

export function createUpdates({
  store: { db },
  history,
  source,
  used,
  rescore,
  kick,
  bundled,
  now = Date.now,
  githubAllowed = () => true,
  onRejected,
  onUpdated,
}: UpdatesDeps) {
  const read = <T>(key: string): T | undefined => {
    const row = db
      .query<{ value: string }, [string]>(
        "SELECT value FROM settings WHERE key = ?",
      )
      .get(key);
    return row ? (JSON.parse(row.value) as T) : undefined;
  };
  const write = (key: string, value: unknown) =>
    db
      .query(
        "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2",
      )
      .run(key, JSON.stringify(value));
  const config = () => read<Config>(CONFIG) ?? {};
  const autoUpdate = () => config().auto_update ?? true;
  const keep = (ref: Ref, files: TrashFiles) =>
    write(KEPT, {
      commit: ref.commit,
      committed_at: ref.committedAt,
      files,
    } satisfies Kept);

  const embedded = bundled?.snapshot ?? embeddedSnapshot();
  let current = embedded;
  /** set when this binary brought a newer set than the one last in use; the first pass says so in the Log */
  let brought:
    { from: Ref; old?: Snapshot; library?: RescoreSummary } | undefined;

  const kept = read<Kept>(KEPT);
  let old: Snapshot | undefined;
  if (kept && kept.commit !== embedded.commit) {
    try {
      old = load(kept.files, {
        commit: kept.commit,
        committedAt: kept.committed_at,
      });
    } catch (error) {
      console.warn(
        `the kept TRaSH set does not load, so the bundled one is used: ${messageOf(error)}`,
      );
    }
  }
  const keepEmbedded = () =>
    keep(embedded, (bundled?.files ?? embeddedFiles)());
  if (old && Date.parse(old.committedAt) > Date.parse(embedded.committedAt))
    current = old;
  else if (!kept) keepEmbedded();
  // Kept only once start() has re-scored under it, so that a start that fails does it next time.
  else if (kept.commit !== embedded.commit)
    brought = {
      from: { commit: kept.commit, committedAt: kept.committed_at },
      old,
    };

  let requested: Trigger | undefined;
  let updating = false;

  async function recordUpdated(
    from: Ref,
    previous: Snapshot | undefined,
    library: RescoreSummary | undefined,
    trigger: Trigger,
    reason: string,
    signal: AbortSignal,
  ): Promise<void> {
    const to = current.commit;
    const diff = previous && diffSnapshots(previous, current, used());
    let commits: Commit[] | undefined;
    try {
      commits = await source.commits(from, to, signal);
    } catch (error) {
      console.warn(`asking TRaSH why it changed failed: ${messageOf(error)}`);
    }
    // the commits behind a change: the only one, or else those whose message names what changed
    for (const change of diff?.changes ?? []) {
      const behind = commits?.filter(
        (c) =>
          commits.length === 1 ||
          (change.subject &&
            c.message.toLowerCase().includes(change.subject.toLowerCase())),
      );
      if (behind?.length) change.commits = behind.map((c) => c.sha);
    }
    history.record({
      kind: "trash_updated",
      message: `TRaSH update ${short(from.commit)} → ${short(to)}: ${summary(diff)}${rescored(library)}`,
      reason,
      trigger,
      data: {
        from: from.commit,
        to,
        compare_url: compareUrl(from.commit, to),
        changes: diff?.changes ?? [],
        unused: diff?.unused ?? 0,
        ...(library && { library }),
        ...(!diff && { previous_unknown: true }),
        ...(commits ? { commits } : { reasons_unavailable: true }),
      },
    });
  }

  // Only what this set would take away: a Profile already without its TRaSH profile does not hold updates back.
  function check(next: Snapshot): void {
    for (const { name, spec, inUse } of used()) {
      if (
        inUse.length &&
        resolveProfile(current, spec) &&
        !resolveProfile(next, spec)
      )
        throw new Error(`the TRaSH profile behind ${name} is gone`);
    }
  }

  async function update(
    pass: Pass,
    trigger: Trigger,
    reason: string,
  ): Promise<void> {
    const before = current;
    let ref: Ref;
    let files: TrashFiles | undefined;
    try {
      ref = await source.latest(pass.signal);
      if (ref.commit !== before.commit)
        files = await source.download(ref, pass.signal);
      // only now, so that a failed download is tried again at the next pass
      write(CONFIG, { ...config(), checked_at: now() });
    } catch (error) {
      pass.outcome("unreachable", "Could not reach TRaSH. Try again later.");
      throw new Error(`TRaSH is unreachable: ${messageOf(error)}`, {
        cause: error,
      });
    }
    if (!files) {
      // What was refused before is no longer TRaSH's newest.
      onUpdated?.();
      return pass.outcome("up_to_date", "Already up to date with TRaSH");
    }
    let library: RescoreSummary | undefined;
    try {
      const next = load(files, ref);
      check(next);
      current = next;
      try {
        // With the set itself, so that no restart finds one without the other.
        db.transaction(() => {
          library = rescore?.(
            `the TRaSH Guides update ${short(next.commit)} changed the Custom Formats`,
          );
          keep(ref, files!);
        })();
      } catch (error) {
        current = before;
        throw error;
      }
    } catch (error) {
      pass.outcome(
        "rejected",
        "TRaSH’s newest set was rejected. The previous one stays in use.",
      );
      history.record({
        kind: "trash_rejected",
        message: `TRaSH update ${short(ref.commit)} rejected: ${messageOf(error)}`,
        reason: "the set could not be used, so the previous one stays",
        trigger,
        data: {
          commit: ref.commit,
          cause: messageOf(error),
          compare_url: compareUrl(before.commit, ref.commit),
        },
      });
      onRejected?.(
        `TRaSH update ${short(ref.commit)} was rejected and the previous Custom Formats stay in use: ${messageOf(error)}`,
      );
      throw error;
    }
    onUpdated?.();
    pass.outcome("updated", `Updated to TRaSH commit ${short(ref.commit)}`);
    await recordUpdated(before, before, library, trigger, reason, pass.signal);
  }

  async function run(pass: Pass): Promise<void> {
    const job: Trigger = { kind: "job", actor: null, via: "trash" };
    if (brought) {
      const { from, old, library } = brought;
      brought = undefined;
      onUpdated?.();
      await recordUpdated(
        from,
        old,
        library,
        { kind: "startup", actor: null, via: null },
        "this Kestrel version bundles a newer TRaSH set",
        pass.signal,
      );
    }
    const asked = requested;
    requested = undefined;
    const due =
      githubAllowed() &&
      autoUpdate() &&
      now() - (config().checked_at ?? 0) >= 24 * hour;
    if (!asked && !due) return;
    updating = true;
    try {
      await update(
        pass,
        asked ?? job,
        asked
          ? "Update from TRaSH found a newer set"
          : "the daily TRaSH check found a newer set",
      );
    } finally {
      updating = false;
    }
  }

  return {
    /** Re-scores under a set this binary brought, before anything decides on the files. Call it once, at startup. */
    start(): void {
      if (!brought) return;
      try {
        db.transaction(() => {
          brought!.library = rescore?.(
            "the active TRaSH snapshot had not scored the files yet",
          );
          keepEmbedded();
        })();
      } catch (error) {
        console.warn(
          `re-scoring under the bundled TRaSH set failed, and is tried again at the next start: ${messageOf(error)}`,
        );
        brought = undefined;
      }
    },
    /** The active set. Take it once for a whole decision: an update swaps it. */
    current: () => current,
    status: () => ({
      commit: current.commit,
      committedAt: current.committedAt,
      checkedAt: config().checked_at ?? null,
      autoUpdate: autoUpdate(),
    }),
    setAutoUpdate(on: boolean): void {
      if (on === autoUpdate()) return;
      write(CONFIG, { ...config(), auto_update: on });
      recordChange(history, ["trash.auto_update"]);
    },
    /** "Update from TRaSH": returns at once, whatever the daily check's switch says. */
    requestUpdate(): void {
      if (requested || updating) return;
      requested = triggerNow() ?? { kind: "job", actor: null, via: "trash" };
      kick();
    },
    loop: {
      name: "trash",
      run,
      everyMs: hour,
      runsEveryMs: 24 * hour,
      disabledBy: () =>
        !githubAllowed()
          ? ("github_check" as const)
          : autoUpdate()
            ? null
            : ("trash_auto_update" as const),
    } satisfies Loop,
  };
}

export type Updates = ReturnType<typeof createUpdates>;
