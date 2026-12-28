import { afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../../src/db/store.ts";
import { createHistory } from "../../src/history/history.ts";
import { withTrigger } from "../../src/history/trigger.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";

const made: (() => void)[] = [];
afterAll(() => made.splice(0).forEach((remove) => remove()));

export function tempStore() {
  const dir = mkdtempSync(join(tmpdir(), "kestrel-"));
  const store = openStore(dir);
  made.push(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return store;
}

export function setup() {
  const store = tempStore();
  const history = createHistory(store);
  const profiles = createProfiles({
    store,
    history,
    snapshot: embeddedSnapshot,
  });
  return { store, history, profiles };
}

/** Events need a trigger, which a request would give. */
export const asPerson = <T>(run: () => T): T =>
  withTrigger({ kind: "person", actor: "admin", via: "test" }, run);

/** A Title with a Version under the Profile. */
export function use(
  store: ReturnType<typeof tempStore>,
  key: string,
  kind: "movie" | "series" = "movie",
  resolution = "hd",
) {
  const { lastInsertRowid } = store.db
    .query(
      "INSERT INTO titles (kind, tmdb_id, title, original_title, primary_title, root_folder, added_at, refreshed_at) VALUES (?, abs(random()), 't', 't', 't', '/', 0, 0)",
    )
    .run(kind);
  store.db
    .query(
      "INSERT INTO versions (title_id, resolution, profile_key, added_at) VALUES (?, ?, ?, 0)",
    )
    .run(Number(lastInsertRowid), resolution, key);
}
