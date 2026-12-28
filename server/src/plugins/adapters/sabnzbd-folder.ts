import { lstat, realpath, rm, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

/** Whether `path` is absolute and has no ".." element. */
const cleanAbsolute = (path: string): boolean =>
  isAbsolute(path) && !path.split(sep).includes("..");

/** Whether `path` lies strictly below `dir`. */
function inside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return (
    rel !== "" &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Deletes a completed job's storage folder when that is provably safe, and says why it did not otherwise. SABnzbd
 * reports paths as it sees them; Kestrel has no path mapping, so it reaches the same paths unchanged. The folder is
 * removed only when all of these hold:
 *
 * - `storage` and `completeDir` are absolute and carry no "..", so nothing is resolved lexically to somewhere the OS
 *   would not go;
 * - `storage` is not a symlink and, with every symlink resolved, lies strictly inside `completeDir` (also resolved);
 * - it neither lies inside nor contains any keep path (the Library's Root folders), and `completeDir` is not one of
 *   them or inside one, so a download directory placed in the Library is left.
 *
 * null means the folder is gone, deleted now or before.
 */
export async function removeFolder(
  storage: string,
  completeDir: string,
  keep: string[] = [],
): Promise<string | null> {
  if (!storage) return "SABnzbd reported no folder";
  if (!completeDir) return "SABnzbd's complete directory is unknown";
  if (!cleanAbsolute(storage) || !cleanAbsolute(completeDir))
    return "its path is not an absolute path SABnzbd and Kestrel agree on";
  const folder = resolve(storage);
  const complete = resolve(completeDir);
  if (!inside(complete, folder))
    return "it is outside SABnzbd's complete directory";
  const unreachable = "Kestrel cannot reach SABnzbd's complete directory";
  let info;
  try {
    info = await lstat(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      return `Kestrel cannot reach it: ${message(error)}`;
    return stat(complete).then(
      () => null, // already gone
      () => unreachable,
    );
  }
  if (info.isSymbolicLink()) return "it is a symbolic link";
  let realFolder: string;
  let realComplete: string;
  try {
    realFolder = await realpath(folder);
  } catch (error) {
    return `Kestrel cannot reach it: ${message(error)}`;
  }
  try {
    realComplete = await realpath(complete);
  } catch {
    return unreachable;
  }
  if (!inside(realComplete, realFolder))
    return "it resolves outside SABnzbd's complete directory";
  for (const path of keep) {
    if (!path) continue;
    const kept = await realpath(path).catch(() => resolve(path));
    if (
      realComplete === kept ||
      realFolder === kept ||
      inside(kept, realComplete) ||
      inside(kept, realFolder) ||
      inside(realFolder, kept)
    ) {
      return "it is in or above the Library";
    }
  }
  try {
    await rm(realFolder, { recursive: true, force: true });
  } catch (error) {
    return `deleting it failed: ${message(error)}`;
  }
  return null;
}
