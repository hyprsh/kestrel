import * as contract from "../api/contract/plugins.ts";
import type { Infer } from "../api/contract/schema.ts";
import { handle, type Handler } from "../api/router.ts";
import { iso } from "../api/system.ts";
import type { Store } from "../db/store.ts";
import {
  callTimeoutMs,
  type Instance,
  type Instances,
} from "../plugins/instances.ts";
import { asPluginError, PluginError } from "../plugins/plugin.ts";
import { isDownloadClient } from "../plugins/registry.ts";

const grabsWindowMs = 30 * 24 * 3_600_000;

type Live = NonNullable<
  Infer<typeof contract.downloadsStatus>["download_client"]
>;

export function downloadHandlers(
  instances: Instances,
  { db }: Store,
  now: () => number = Date.now,
): Handler[] {
  // Asks the client for its status now. A failure is a status, not an error, and either way it is a check of it.
  async function live(instance: Instance): Promise<Live> {
    const out: Live = {
      instance_id: instance.id,
      name: instance.name,
      state: "ok",
      message: null,
      version: null,
      checked_at: iso(now()),
      downloading: null,
      queued: null,
      free_bytes: null,
      bytes_per_second: null,
    };
    const failing = (error: unknown): Live => ({
      ...out,
      state: "failing",
      message: asPluginError(error).message,
    });
    let resolved;
    try {
      resolved = instances.resolve(
        instance.pluginId,
        instance.id,
        undefined,
        true,
      );
    } catch (error) {
      return failing(error);
    }
    const { plugin, connection } = resolved;
    if (!isDownloadClient(plugin))
      return failing(
        new PluginError("invalid", "its plugin is not a download client"),
      );
    const signal = AbortSignal.timeout(callTimeoutMs);
    try {
      // No live figures: its test gives the state and version, and records the check.
      if (!plugin.status)
        return {
          ...out,
          version:
            (await instances.test(plugin, connection, true)).version ?? null,
        };
      const status = await plugin.status(connection, signal);
      instances.observe(instance.id);
      return {
        ...out,
        version: status.version || null,
        downloading: status.downloading,
        queued: status.queued,
        free_bytes: status.freeBytes,
        bytes_per_second: status.bytesPerSecond || null,
      };
    } catch (error) {
      if (!plugin.status) return failing(error);
      const failure = signal.aborted
        ? new PluginError("unavailable", "the plugin did not answer in time")
        : error;
      instances.observe(instance.id, failure);
      return failing(failure);
    }
  }

  return [
    handle(contract.getDownloads, async () => {
      const client = instances.enabled("download_client.v1")[0];
      const grabs = new Map(
        db
          .query<{ id: number; grabs: number }, [number]>(
            "SELECT indexer_id AS id, count(*) AS grabs FROM grabs WHERE indexer_id IS NOT NULL AND created_at >= ? GROUP BY indexer_id",
          )
          .all(now() - grabsWindowMs)
          .map((row) => [row.id, row.grabs]),
      );
      return {
        download_client: client ? await live(client) : null,
        indexers: instances
          .list()
          .filter((i) => i.contract === "indexer.v1")
          .map((i) => ({ instance_id: i.id, grabs_30d: grabs.get(i.id) ?? 0 })),
      };
    }),
  ];
}
