// What the parts of imports share: their dependencies and the lock that keeps one Title's files to one change at a time.
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import { type Trigger, triggerNow } from "../history/trigger.ts";
import type { Prober } from "../probe/probe.ts";
import type { PrimaryLanguage, Profiles } from "../profiles/service.ts";
import { checkRootFolders } from "../settings/root-folders.ts";
import { codeOfIso } from "./languages.ts";
import { createRecords } from "./records.ts";
import type { Link } from "./files.ts";

/** What imports needs of the health module. */
export interface Health {
  raise(issue: {
    key: string;
    kind: string;
    severity: "blocking" | "warning";
    message: string;
    subject?: { titleId?: number; pluginInstanceId?: number };
    dismissible?: boolean;
  }): void;
  clear(key: string): void;
  /** The problem with a Root folder, or null when it is usable. */
  checkRootFolder?(path: string): string | null;
}

export interface ImportsDeps {
  store: Store;
  history: History;
  profiles: Profiles;
  prober: Prober;
  health?: Health;
  /** The Library's `addPlaceholders`. */
  placeholders: (
    titleId: number,
    places: { season: number; number: number }[],
  ) => void;
  /** Told the path of every Title folder that changed, so the media servers hear of it. */
  folderChanged?: (folder: string) => void;
  now?: () => number;
  /** Seams for tests. */
  link?: Link;
  rename?: (from: string, to: string) => void;
  remove?: (path: string) => void;
  /** Called at "partial" (the staged file is in place) and "committed" (the row is written); a throw stops there. */
  step?: (step: "partial" | "committed") => void;
}

export function createContext(deps: ImportsDeps) {
  const now = deps.now ?? Date.now;
  const held = new Map<number, { tail: Promise<unknown>; imports: number }>();

  const context = {
    ...deps,
    now,
    /**
     * Finishes what a run that died left half way between a Title's folder and the trash of Free up space, or throws
     * while it cannot. The trash sets it.
     */
    finishTrash: undefined as ((titleId: number) => void) | undefined,
    records: createRecords(deps.store, now),

    primaryCode: (): string =>
      codeOfIso(deps.profiles.primaryLanguage() satisfies PrimaryLanguage),

    /** The Profile under a key, resolved against the active TRaSH snapshot. */
    profile(key: string) {
      return deps.profiles.resolve(deps.profiles.get(key));
    },

    rootUsable(root: string): boolean {
      if (deps.health?.checkRootFolder)
        return deps.health.checkRootFolder(root) === null;
      return !checkRootFolders({ movies: [root] }).length;
    },

    /** Runs `work` once every other change of the Title's files is done, one that a run died on too. */
    async locked<T>(
      titleId: number,
      work: () => Promise<T> | T,
      importing = false,
    ): Promise<T> {
      const lock = held.get(titleId) ?? { tail: Promise.resolve(), imports: 0 };
      held.set(titleId, lock);
      if (importing) lock.imports++;
      const run = lock.tail.then(() => {
        context.finishTrash?.(titleId);
        return work();
      });
      const tail = run.catch(() => {});
      lock.tail = tail;
      try {
        return await run;
      } finally {
        if (importing) lock.imports--;
        if (lock.tail === tail) held.delete(titleId);
      }
    },

    /** Whether an Import into the Title is running or waiting. */
    importing: (titleId: number) => (held.get(titleId)?.imports ?? 0) > 0,

    /** The trigger of the request or job under way, else this job. */
    trigger: (via: string): Trigger =>
      triggerNow() ?? { kind: "job", actor: null, via },
  };
  return context;
}

export type Context = ReturnType<typeof createContext>;
