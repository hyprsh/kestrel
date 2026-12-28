import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { migrations as shipped } from "./migrations.ts";

const dbFile = "kestrel.db";
const backupDir = "backups";
const keepBackups = 5;
const keepDailyBackups = 7;

export interface Store {
  /** The one connection. bun:sqlite is synchronous, so a second one would not run anything in parallel. */
  db: Database;
  /** Copies the database to backups/ if the newest daily copy is a day old, and keeps a week of them. */
  backupDaily(now?: number): void;
  /** The database file's size and its daily copies, for the Health screen. */
  info(): {
    sizeBytes: number;
    backups: number;
    lastBackup: { at: number; bytes: number } | null;
  };
  close(): void;
}

/**
 * Opens <dir>/kestrel.db, creating it if needed, and brings its schema up to date. A database that already holds a
 * schema is copied to backups/ before an upgrade. Refuses a database from a newer Kestrel, or one this server did not
 * create.
 */
export function openStore(
  dir: string,
  migrations: readonly string[] = shipped,
): Store {
  mkdirSync(dir, { recursive: true });
  const db = new Database(join(dir, dbFile), { create: true, strict: true });
  try {
    db.run("PRAGMA busy_timeout = 5000");
    // Look before changing anything: a refused database is left as it was.
    const current = schemaVersion(db);
    if (current > migrations.length) {
      throw new Error(
        `database is at schema ${current}, this Kestrel knows ${migrations.length}: run the newer release, ` +
          `or restore a copy from ${join(dir, backupDir)}`,
      );
    }
    if (
      current === 0 &&
      db.query("SELECT 1 FROM sqlite_schema LIMIT 1").get()
    ) {
      throw new Error(
        `${join(dir, dbFile)} was not created by this server (the Go version's database cannot be carried over): ` +
          `move it away and start fresh`,
      );
    }
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
    if (current < migrations.length) {
      if (current > 0) backup(db, dir, current);
      migrate(db, migrations);
    }
    db.run("PRAGMA foreign_keys = ON");
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    db,
    backupDaily: (now = Date.now()) => backupDaily(db, dir, now),
    info: () => info(db, dir),
    close: () => db.close(),
  };
}

function schemaVersion(db: Database): number {
  return db.query<{ user_version: number }, []>("PRAGMA user_version").get()!
    .user_version;
}

// Each migration and its version number commit together. Foreign keys are off while one runs, so it can rebuild a table
// without cascading deletes, and are checked before the commit.
function migrate(db: Database, migrations: readonly string[]): void {
  db.run("PRAGMA foreign_keys = OFF");
  for (const [index, sql] of migrations.entries()) {
    db.transaction(() => {
      // Read under the write lock: another process may have migrated since openStore looked.
      if (schemaVersion(db) > index) return;
      db.run(sql);
      if (db.query("PRAGMA foreign_key_check").get()) {
        throw new Error(`migration ${index + 1} left broken foreign keys`);
      }
      db.run(`PRAGMA user_version = ${index + 1}`);
    }).immediate();
  }
}

// Copies the database to backups/kestrel-<schema>-<time>.db and keeps the newest five.
function backup(db: Database, dir: string, schema: number): void {
  const backups = join(dir, backupDir);
  mkdirSync(backups, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(/[-:]/g, "");
  db.query("VACUUM INTO ?").run(join(backups, `kestrel-${schema}-${stamp}.db`));
  const time = (name: string) => name.slice(name.lastIndexOf("-") + 1);
  const newestFirst = readdirSync(backups)
    .filter((name) => /^kestrel-\d+-.+\.db$/.test(name))
    .sort((a, b) => time(b).localeCompare(time(a)));
  for (const name of newestFirst.slice(keepBackups))
    rmSync(join(backups, name));
}

function info(db: Database, dir: string): ReturnType<Store["info"]> {
  const backups = join(dir, backupDir);
  const names = existsSync(backups)
    ? readdirSync(backups).filter((name) => name.endsWith(".db"))
    : [];
  const newest = names
    .filter((name) => /^kestrel-daily-\d+\.db$/.test(name))
    .sort()
    .at(-1);
  const pages = db.query<{ page_count: number }, []>("PRAGMA page_count").get()!
    .page_count;
  const pageSize = db
    .query<{ page_size: number }, []>("PRAGMA page_size")
    .get()!.page_size;
  return {
    sizeBytes: pages * pageSize,
    backups: names.length,
    lastBackup: newest
      ? {
          at: Number(newest.slice("kestrel-daily-".length, -".db".length)),
          bytes: statSync(join(backups, newest)).size,
        }
      : null,
  };
}

// kestrel-daily-<time>.db, kept apart from the copies taken before an upgrade.
function backupDaily(db: Database, dir: string, now: number): void {
  const backups = join(dir, backupDir);
  mkdirSync(backups, { recursive: true });
  const daily = () =>
    readdirSync(backups)
      .filter((name) => /^kestrel-daily-\d+\.db$/.test(name))
      .sort()
      .reverse();
  const takenAt = (name: string) =>
    Number(name.slice("kestrel-daily-".length, -".db".length));
  const newest = daily()[0];
  // A little under a day, so the hourly check that lands just before the day is up takes it.
  if (newest && now - takenAt(newest) < 23 * 3_600_000 + 60_000) return;
  const target = join(backups, `kestrel-daily-${now}.db`);
  try {
    db.query("VACUUM INTO ?").run(target);
  } catch (error) {
    // What it left behind would count as a copy and put off the next try by a day.
    rmSync(target, { force: true });
    throw error;
  }
  for (const name of daily().slice(keepDailyBackups))
    rmSync(join(backups, name));
}
