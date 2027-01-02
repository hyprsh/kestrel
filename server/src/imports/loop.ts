// Imports every Grab that is due, a few at a time, and records each outcome. Grabs are acquire's to write.
import type { Acquire } from "../acquire/acquire.ts";
import type {
  AlbumJob,
  ImportJob,
  ImportOutcome,
} from "../acquire/importing.ts";
import type { Loop, Pass } from "../jobs/runner.ts";
import type { AlbumFiles } from "../music/import.ts";
import type { createImporter, Run } from "./import.ts";

const workers = 2;

interface Due {
  job: ImportJob | AlbumJob;
  start: (run: Run) => Promise<ImportOutcome>;
}

export function importLoop(
  acquire: Pick<
    Acquire,
    "dueAlbums" | "dueImports" | "dueOwn" | "noteChecking" | "recordImport"
  >,
  importer: ReturnType<typeof createImporter>,
  albums: Pick<AlbumFiles, "import" | "tidy">,
): Loop {
  let tidied = false;
  async function run(pass: Pass): Promise<void> {
    const { signal } = pass;
    // What a run left that died.
    tidied ||= albums.tidy();
    const album = (job: AlbumJob) => ({
      job,
      start: (run: Run) => albums.import(job, run),
    });
    // First, as a download client that is down or slow must not hold them up.
    await all((await acquire.dueOwn()).map(album), pass);
    await all(
      [
        ...(await acquire.dueImports(signal)).map((job) => ({
          job,
          start: (run: Run) => importer.import(job, run),
        })),
        ...(await acquire.dueAlbums(signal)).map(album),
      ],
      pass,
    );
  }

  async function all(due: Due[], { signal, progress }: Pass): Promise<void> {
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
