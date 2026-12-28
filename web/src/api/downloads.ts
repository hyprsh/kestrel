// Settings' Downloads and Profiles pages: the download client's live status, the Grabs per indexer, a saved instance's Test
// and the Profiles' details.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listProfileDetails } from "@contract/profiles.ts";
import type { Reply } from "@contract/route.ts";
import {
  getDownloads,
  testPluginInstance,
  updatePluginInstance,
} from "@contract/plugins.ts";
import { call } from "./v2";

export type ProfileDetail = Reply<typeof listProfileDetails>["items"][number];
export type ProfileScoring = NonNullable<ProfileDetail["movies"]>;

/** The enabled download client, asked now (version, queue, free space), and the Grabs of each indexer in the last 30 days. */
export function useDownloadsStatus() {
  return useQuery({
    queryKey: ["downloads-status"],
    staleTime: 30_000,
    queryFn: () => call(getDownloads),
  });
}

/** What each Profile accepts and what uses it. */
export function useProfileDetails() {
  return useQuery({
    queryKey: ["profile-details"],
    queryFn: async () => (await call(listProfileDetails)).items,
  });
}

/** Tests a saved instance with its own settings, which counts as a check of it: its row, its latency and Health follow. */
export function useTestInstance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) =>
      call(testPluginInstance, { params: { id }, body: {} }),
    onSettled: () =>
      Promise.all(
        ["plugin-instances", "downloads-status", "status", "attention"].map(
          (k) => qc.invalidateQueries({ queryKey: [k] }),
        ),
      ),
  });
}

/** Gives the indexers `ids` the priorities 1, 2, 3 … in that order: the order Kestrel asks them in. */
export function useReorderInstances() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: number; priority: number }[]) => {
      for (const { id, priority } of v)
        await call(updatePluginInstance, {
          params: { id },
          body: { priority },
        });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["plugin-instances"] }),
  });
}
