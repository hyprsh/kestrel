// One Title's actions: POST /titles/{id}/refresh, and every PATCH /titles/{id}
// (monitoring, frozen metadata, the Root folder).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { patchTitle, refreshTitle } from "@contract/library.ts";
import type { Body } from "@contract/route.ts";
import type { SeriesMonitor } from "./queries";
import { call } from "./v2";

type TitlePatch = Body<typeof patchTitle>;

/** Starts a metadata refresh; the Title changes when it is done, which the live stream reports. */
export function useRefreshTitle(titleId: number) {
  return useMutation({
    mutationFn: async () => {
      await call(refreshTitle, { params: { id: titleId } });
    },
  });
}

/** PATCH /titles/{id} with the body `patch` makes of the value, then reloads the Title, a Series' episodes and the list. */
function usePatchTitle<V>(titleId: number, patch: (v: V) => TitlePatch) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) =>
      call(patchTitle, { params: { id: titleId }, body: patch(v) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["titles"] }),
  });
}

/** Monitors or unmonitors a Movie; a Series uses its monitoring mode instead. */
export const useSetMovieMonitored = (titleId: number) =>
  usePatchTitle(titleId, (monitored: boolean) => ({ monitored }));

/** Sets a Series' monitoring mode. */
export const useSetSeriesMonitor = (titleId: number) =>
  usePatchTitle(titleId, (mode: SeriesMonitor) => ({ series_monitor: mode }));

/** Sets one of a Series' two monitoring switches: whether new seasons are monitored, and whether Specials follow the mode. */
export const useSetSeriesMonitorOptions = (titleId: number) =>
  usePatchTitle(
    titleId,
    (v: { monitor_new_seasons: boolean } | { monitor_specials: boolean }) => v,
  );

/** Freezes or unfreezes a Title's metadata: a frozen Title is never refreshed. */
export const useSetFrozen = (titleId: number) =>
  usePatchTitle(titleId, (frozen: boolean) => ({ metadata_frozen: frozen }));

/** Moves a Title to another of its kind's Root folders. */
export const useMoveTitle = (titleId: number) =>
  usePatchTitle(titleId, (rootFolder: string) => ({ root_folder: rootFolder }));

/** Whether a new episode of a Series is wanted in 4K too. */
export const useSetUhdNewEpisodes = (titleId: number) =>
  usePatchTitle(titleId, (uhd: boolean) => ({ uhd_new_episodes: uhd }));
