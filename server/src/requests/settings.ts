// The Silo settings: whether its Series Requests ask a season at a time by default, and whose play history counts.
import * as schema from "../api/contract/schema.ts";
import { invalidFields } from "../api/problem.ts";
import type { History } from "../history/history.ts";
import type { createInstances } from "../plugins/instances.ts";
import { changedKeys, recordChange } from "../settings/changes.ts";
import { configSection } from "../settings/config-file.ts";
import type { Documents } from "../settings/documents.ts";

export interface SiloSettings {
  watch_ahead: boolean;
  instance: string | null;
}

const key = "silo";

export function createSiloSettings(
  documents: Documents,
  instances: ReturnType<typeof createInstances>,
  history: History,
) {
  const get = () =>
    documents.get<SiloSettings>(key) ?? { watch_ahead: false, instance: null };

  function save(next: SiloSettings, reason?: string): void {
    const bad = (message: string) =>
      invalidFields([{ field: "instance", code: "invalid", message }]);
    const before = get();
    if (next.instance === null) {
      if (next.watch_ahead)
        throw bad(
          "Name the Silo instance whose playback history Watch-ahead reads",
        );
      // One renamed or removed since does not stop Watch-ahead from being switched off.
    } else if (
      next.instance !== before.instance ||
      (next.watch_ahead && !before.watch_ahead)
    ) {
      const found = instances.list().find((i) => i.name === next.instance);
      if (!found) throw bad("There is no plugin instance of that name");
      if (found.pluginId !== "silo")
        throw bad("That plugin instance is not a Silo media server");
    }
    const changed = changedKeys(key, before, next);
    if (!changed.length) return;
    documents.put(key, next);
    recordChange(history, changed, reason);
  }

  return {
    get,
    patch(change: Partial<SiloSettings>): void {
      const before = get();
      save({
        watch_ahead: change.watch_ahead ?? before.watch_ahead,
        instance:
          change.instance === undefined
            ? before.instance
            : change.instance?.trim() || null,
      });
    },
    /** The Config File's `silo`. */
    section: configSection(
      "silo",
      schema.object({
        watch_ahead: schema.boolean(),
        instance: schema.optional(schema.string()),
      }),
      (declared) =>
        save(
          {
            watch_ahead: declared.watch_ahead,
            instance: declared.instance?.trim() || null,
          },
          "declared in the Config File",
        ),
    ),
  };
}

export type SiloSettingsStore = ReturnType<typeof createSiloSettings>;
