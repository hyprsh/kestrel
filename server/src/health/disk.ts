import { statfsSync, statSync } from "node:fs";

export interface Space {
  free: number;
  total: number;
  /** Names the filesystem, so two paths on one disk share it; null when unknown. */
  filesystem: string | null;
}

/** Low disk space: under 5 % or under 50 GiB free, whichever is larger. */
export const lowDiskFloor = (total: number) =>
  Math.max(Math.floor(total * 0.05), 50 * 2 ** 30);

/** The space an unprivileged user has on the path's mount. */
export function diskSpace(path: string): Space {
  const { bsize, blocks, bavail } = statfsSync(path);
  return {
    free: bavail * bsize,
    total: blocks * bsize,
    filesystem: String(statSync(path).dev),
  };
}

export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const unit = Math.min(Math.floor(Math.log2(n) / 10), 6);
  return `${(n / 1024 ** unit).toFixed(1)} ${"KMGTPE"[unit - 1]}iB`;
}
