import * as contract from "../api/contract/stats.ts";
import { handle, type Handler } from "../api/router.ts";
import type { Store } from "../db/store.ts";
import type { Library } from "../library/service.ts";
import type { Instances } from "../plugins/instances.ts";
import { fillTimes } from "./fill.ts";
import { compute, type Disk, median, ranges } from "./stats.ts";

export interface StatsRoutesDeps {
  store: Store;
  library: Library;
  instances: Instances;
  country: () => string;
  /** The Root folders' disks. */
  disks: () => Disk[];
  clientFailing: () => boolean;
  /** Files below their Profile's cutoff, and the speed of what downloads now; the pieces that own them set these. */
  belowCutoff?: () => number;
  activeSpeed?: () => number;
  now?: () => number;
}

const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const lastDay = (period: { to: number }) => day(period.to - 1);

export function statsHandlers({
  store,
  library,
  instances,
  country,
  disks,
  clientFailing,
  belowCutoff,
  activeSpeed,
  now = Date.now,
}: StatsRoutesDeps): Handler[] {
  return [
    handle(contract.getStats, ({ query }) => {
      const range = query.range ?? "30d";
      const result = compute(store, now(), ranges[range], disks());
      const { window, client, grabs } = result;

      let count = 0;
      let long = 0;
      for (const row of library.rows({ wanted: true })) {
        for (const v of [row.versions.hd, row.versions.uhd]) {
          if (v?.state !== "wanted") continue;
          count++;
          if (v.long_missing) long++;
        }
      }
      const fills = fillTimes(store, country(), window.from, window.to);
      const seconds = (times: number[]) => {
        const ms = median(times);
        return ms === null ? null : Math.round(ms / 1000);
      };
      const enabled = instances.enabled("download_client.v1")[0];
      const speed = activeSpeed?.() ?? 0;

      return {
        range,
        from: day(window.from),
        to: lastDay(window),
        library: result.library,
        wanted: { count, long_missing: long },
        grabs: {
          imported: grabs.imported,
          failed: grabs.failed,
          per_day: grabs.perDay.map((d) => ({ ...d, day: day(d.day) })),
          columns: grabs.columns.map((c) => ({
            ...c,
            from: day(c.from),
            to: lastDay(c),
          })),
        },
        time_to_fill: {
          median_seconds: seconds(fills),
          previous_median_seconds: seconds(
            fillTimes(store, country(), window.prevFrom, window.prevTo),
          ),
          fills: fills.length,
        },
        indexers: result.indexers.map((i) => ({
          id: i.id,
          name: i.name,
          imported: i.imported,
          failed: i.failed,
          searches: i.searches,
          hit_rate: i.hitRate,
          median_answer_ms: i.medianAnswerMs,
        })),
        best_indexer_id: result.best,
        download_client: {
          state: !enabled
            ? ("none" as const)
            : clientFailing()
              ? ("failing" as const)
              : ("ok" as const),
          name: enabled?.name ?? null,
          completed: client.completed,
          failed: client.failed,
          avg_bytes_per_second: client.avgBytesPerSecond,
          current_bytes_per_second: speed > 0 ? speed : null,
          median_download_seconds: client.medianDownloadSeconds,
          speed_per_day: client.speed.map((p) => ({
            day: day(p.from),
            to: lastDay(p),
            bytes_per_second: p.bytesPerSecond,
          })),
        },
        quality: result.quality,
        below_cutoff: belowCutoff?.() ?? 0,
        release_groups: result.releaseGroups,
        requests: result.requests,
        storage: result.storage,
      };
    }),
  ];
}
