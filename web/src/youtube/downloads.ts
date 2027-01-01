// What Activity and a channel's page say of a YouTube download, and what they do with it.
import { useRemoveDownload, type Download } from "../api/youtube";
import { percent, plural } from "../format";
import { phases } from "../grabs/phase";
import { sinceOf } from "../health/tiles";
import { useReport } from "../toasts";

/** The channel or playlist, and the link beside it; only the link until that has been looked up. */
export const downloadName = (d: Download) => d.title || d.url;
export const downloadLink = (d: Download) => (d.title ? d.url : "");

/** Whether it waits or runs; the others are done or failed. */
export const isActive = (d: Download) =>
  d.status === "queued" || d.status === "running";

export const downloadPercent = (d: Download) =>
  percent(d.total, d.total - d.done);

/** Where a waiting or running one is: "Downloading · 4 of 13 videos". */
export function downloadState(d: Download): string {
  const count = d.total > 0 && `${d.done} of ${plural(d.total, "video")}`;
  const state =
    d.status === "running"
      ? count
        ? phases.downloading.label
        : "Looking it up"
      : d.next_try_at
        ? `YouTube refuses · next try at ${sinceOf(d.next_try_at)}`
        : phases.queued.label;
  return [state, count].filter(Boolean).join(" · ");
}

/** Stops a waiting or running download, or takes an ended one off the list. Its videos stay. */
export function useStopDownload() {
  const remove = useRemoveDownload();
  const report = useReport();
  return {
    pending: remove.isPending,
    run: (d: Download) =>
      report(
        remove.mutateAsync(d.id),
        isActive(d)
          ? {
              done: "YouTube download stopped",
              failed: "Could not stop the YouTube download",
            }
          : {
              done: "YouTube download cleared",
              failed: "Could not clear the YouTube download",
            },
      ),
  };
}
