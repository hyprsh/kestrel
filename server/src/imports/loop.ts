// Imports every Grab that is due, a few at a time, and records each outcome. Grabs are acquire's to write.
import type { Acquire } from "../acquire/acquire.ts";
import type { Loop, Pass } from "../jobs/runner.ts";
import type { AlbumFiles } from "../music/import.ts";
import type { createImporter, Run } from "./import.ts";

const workers = 2;

export function importLoop(
  acquire: Pick<
    Acquire,
    "dueAlbums" | "dueImports" | "noteChecking" | "recordImport"
  >,
  importer: ReturnType<typeof createImporter>,
  albums: Pick<AlbumFiles, "import" | "tidy">,
): Loop {
  let tidied = false;
  async function run({ signal, progress }: Pass): Promise<void> {
    // What a run left that died.
    tidied ||= albums.tidy();
    const due = [
      ...(await acquire.dueImports(signal)).map((job) => ({
        job,
        start: (run: Run) => importer.import(job, run),
      })),
      ...(await acquire.dueAlbums(signal)).map((job) => ({
        job,
        start: (run: Run) => albums.import(job, run),
      })),
    ];
    let done = 0;
    const queue = [...due];
    await Promise.all(
      Array.from({ length: workers }, async () => {
        for (
          let next = queue.shift();
          next && !signal.aborted;
          next = queue.shift()
        ) {
          const { job, start } = next;
          const id = job.id;
          try {
            const outcome = await start({
              signal,
              checking: (files) => acquire.noteChecking(id, files),
            });
            // Shutting down: the Grab stays importing and is done again.
            if (signal.aborted) return;
            await acquire.recordImport(
              id,
              job.canRemove,
              outcome,
              job.clientJobId,
            );
          } catch (error) {
            console.warn(`recording the Import of Grab ${id} failed:`, error);
          } finally {
            acquire.noteChecking(id, null);
          }
          progress(++done, due.length);
        }
      }),
    );
  }
  return {
    name: "import",
    run,
    everyMs: 60_000,
    runnable: true,
    trigger: { kind: "import", actor: null, via: null },
  };
}
