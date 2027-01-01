// The Pause Grabs switch. While it is on nothing is grabbed automatically: searches still run and score, a Grab by hand
// still goes through.
import * as schema from "../api/contract/schema.ts";
import type { History } from "../history/history.ts";
import { configSection } from "../settings/config-file.ts";
import type { Documents } from "../settings/documents.ts";

export const pauseKey = "pause_grabs";

interface Stored {
  paused: boolean;
  /** When it was last switched on, Unix ms. */
  since: number;
}

export function createPause(
  documents: Documents,
  resumed: (since: number) => void,
  now: () => number = Date.now,
) {
  const stored = () =>
    documents.get<Stored>(pauseKey) ?? { paused: false, since: 0 };
  return {
    paused: () => stored().paused,
    /** Switching it off makes due again what was searched meanwhile, so that the next sweep can grab it. */
    set(paused: boolean): void {
      const before = stored();
      if (before.paused === paused) return;
      documents.put(pauseKey, { paused, since: paused ? now() : before.since });
      if (!paused) resumed(before.since);
    },
  };
}

export type Pause = ReturnType<typeof createPause>;

/** The switch's own Log entry, once it has moved. */
export const recordPause = (
  history: History,
  paused: boolean,
  reason = "switched by hand in Settings",
) =>
  history.record({
    kind: paused ? "grabs_paused" : "grabs_resumed",
    message: paused ? "Grabs paused" : "Grabs resumed",
    reason,
  });

/** The Config File's `pause_grabs`. */
export const pauseSection = (pause: Pause, history: History) =>
  configSection("pause_grabs", schema.boolean(), (declared: boolean) => {
    if (pause.paused() === declared) return;
    pause.set(declared);
    recordPause(history, declared, "declared in the Config File");
  });
