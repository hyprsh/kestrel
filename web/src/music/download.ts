// What becomes of an Album's download: where it is, and what a person has to do when its Import waits for them.
import { useStalledGrabs, type GrabEntry } from "../api/activity";
import { useQueue, type QueueItem } from "../api/queue";
import { percent } from "../format";
import { phases } from "../grabs/phase";

type AlbumGrab = { active?: QueueItem; waiting?: GrabEntry };

/** Albums by id: the Grab on its way, or the one whose Import waits. An Album has one at most. */
export function useAlbumGrabs(): {
  of: Map<number, AlbumGrab>;
  /** Until both lists are there an Album can look idle that is not. */
  state: "loading" | "failed" | "ready";
} {
  const queue = useQueue();
  const stalled = useStalledGrabs();
  const out = new Map<number, AlbumGrab>();
  for (const g of stalled.data ?? [])
    if (g.album) out.set(g.album.id, { waiting: g });
  for (const g of queue.data ?? [])
    if (g.album) out.set(g.album.id, { active: g });
  const state =
    queue.data && stalled.data
      ? "ready"
      : queue.isError || stalled.isError
        ? "failed"
        : "loading";
  return { of: out, state };
}

/** "Downloading · 40%". */
export function downloadText(i: QueueItem): string {
  const pct = i.phase === "downloading" && percent(i.bytes_total, i.bytes_left);
  return [phases[i.phase].label, pct !== false && pct !== null && `${pct}%`]
    .filter(Boolean)
    .join(" · ");
}

/** Any Release would stop at the folder that is there. */
export const folderThere = (reason: string) =>
  / is there already$/.test(reason);

/** What a person can do about a stalled Import of an Album. Most other reasons pass once the disk or SABnzbd is well again. */
export function whatToDo(reason: string): string {
  if (folderThere(reason))
    return "Kestrel never changes an album folder. To keep the one you have, discard the download. To use the download, move that folder away and retry.";
  if (/^not the tracks of this album|^no music files$/.test(reason))
    return "Grab another Release in its place, or discard the download.";
  if (reason === "download folder not found")
    return "Kestrel does not see SABnzbd's folder. Both must have it at the same path. Then retry.";
  if (reason === "root folder unavailable")
    return "The disk with the music folder is not there, or Kestrel may not write to it. Kestrel goes on by itself once it is back.";
  if (reason === "no music folder is set")
    return "Add a music folder in Settings > Library, then retry.";
  return "Kestrel tries again by itself. Retry once it is fixed, or discard the download.";
}
