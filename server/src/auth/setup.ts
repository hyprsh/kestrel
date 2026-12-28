import type { setup } from "../api/contract/auth.ts";
import type { Infer } from "../api/contract/schema.ts";
import type { Store } from "../db/store.ts";
import type { Documents } from "../settings/documents.ts";
import { rootFoldersKey } from "../settings/root-folders.ts";

const completedKey = "setup_completed";

/** Where every section of the setup wizard stands, read from what the later pieces store. */
export function setupState(
  { db }: Store,
  documents: Documents,
): Infer<typeof setup> {
  const done = (yes: unknown) => (yes ? "done" : "todo");
  const found = (sql: string) => db.query(sql).get() !== null;
  const account = found("SELECT 1 FROM account");
  return {
    account_exists: account,
    completed: documents.get(completedKey) === true,
    sections: {
      account: done(account),
      language: done(documents.get("language_region")),
      download_client: done(
        found(
          "SELECT 1 FROM plugin_instances WHERE contract = 'download_client.v1' AND enabled = 1",
        ),
      ),
      indexer: done(
        found(
          "SELECT 1 FROM plugin_instances WHERE contract = 'indexer.v1' AND enabled = 1",
        ),
      ),
      root_folders: done(documents.get(rootFoldersKey)),
      // Movies and Series each get at least one Version when added.
      version_defaults: done(
        found(
          "SELECT 1 FROM version_defaults GROUP BY 1 = 1 HAVING count(DISTINCT kind) = 2",
        ),
      ),
    },
  };
}

export const setupCompleted = (documents: Documents) =>
  documents.get(completedKey) === true;
export const completeSetup = (documents: Documents) =>
  documents.put(completedKey, true);
