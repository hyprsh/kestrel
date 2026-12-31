// Imports every Grab that is due, a few at a time, and records each outcome. Grabs are acquire's to write.
import type { Acquire } from "../acquire/acquire.ts";
import type { Loop, Pass } from "../jobs/runner.ts";
import type { createImporter } from "./import.ts";

const workers = 2;

export function importLoop(
  acquire: Pick<Acquire, "dueImports" | "noteChecking" | "recordImport">,
  importer: ReturnType<typeof createImporter>,
): Loop {
  async function run({ signal, progress }: Pass): Promise<void> {
    const due = await acquire.dueImports(signal);
    let done = 0;
    const queue = [...due];
    await Promise.all(
      Array.from({ length: workers }, async () => {
        for (
          let job = queue.shift();
          job && !signal.aborted;
          job = queue.shift()
        ) {
          const id = job.id;
          try {
            const outcome = await importer.import(job, {
              signal,
              checking: (files) => acquire.noteChecking(id, files),
            });
            // Shutting down: the Grab stays importing and is done again.
            if (signal.aborted) return;
            await acquire.recordImport(id, job.canRemove, outcome);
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
