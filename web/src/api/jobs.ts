// The background jobs: GET /jobs, kept live by the stream's `jobs` frames, and Run now.
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Reply } from "@contract/route.ts";
import { listJobs, runJob } from "@contract/system.ts";
import { call } from "./v2";

export type Job = Reply<typeof listJobs>["items"][number];

/** Kept live by the stream's `jobs` snapshots (live/stream.ts); this fetch is the first paint and the fallback. */
export function useJobs() {
  return useQuery({ queryKey: ["jobs"], queryFn: () => call(listJobs) });
}

/** Kicks a loop; the next `jobs` frame shows it running. */
export function useRunJob() {
  return useMutation({
    mutationFn: (name: string) => call(runJob, { params: { name } }),
  });
}
