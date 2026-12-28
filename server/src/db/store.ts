import { Database } from 'bun:sqlite'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { migrations as shipped } from './migrations.ts'

const dbFile = 'kestrel.db'
const backupDir = 'backups'
const keepBackups = 5

export interface Store {
  /** The one connection. bun:sqlite is synchronous, so a second one would not run anything in parallel. */
  db: Database
  close(): void
}

/**
 * Opens <dir>/kestrel.db, creating it if needed, and brings its schema up to date. A database that already holds a
 * schema is copied to backups/ before an upgrade. Refuses a database from a newer Kestrel, or one this server did not
 * create.
 */
export function openStore(dir: string, migrations: readonly string[] = shipped): Store {
  mkdirSync(dir, { recursive: true })
  const db = new Database(join(dir, dbFile), { create: true, strict: true })
  try {
    db.run('PRAGMA busy_timeout = 5000')
    // Look before changing anything: a refused database is left as it was.
    const current = schemaVersion(db)
    if (current > migrations.length) {
      throw new Error(`database is at schema ${current}, this Kestrel knows ${migrations.length}: run the newer release, ` + `or restore a copy from ${join(dir, backupDir)}`)
    }
    if (current === 0 && db.query('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
      throw new Error(`${join(dir, dbFile)} was not created by this server (the Go version's database cannot be carried over): ` + `move it away and start fresh`)
    }
    db.run('PRAGMA journal_mode = WAL')
    db.run('PRAGMA synchronous = NORMAL')
    if (current < migrations.length) {
      if (current > 0) backup(db, dir, current)
      migrate(db, migrations)
    }
    db.run('PRAGMA foreign_keys = ON')
  } catch (error) {
    db.close()
    throw error
  }
  return { db, close: () => db.close() }
}

function schemaVersion(db: Database): number {
  return db.query<{ user_version: number }, []>('PRAGMA user_version').get()!.user_version
}

// Each migration and its version number commit together. Foreign keys are off while one runs, so it can rebuild a table
// without cascading deletes, and are checked before the commit.
function migrate(db: Database, migrations: readonly string[]): void {
  db.run('PRAGMA foreign_keys = OFF')
  for (const [index, sql] of migrations.entries()) {
    db.transaction(() => {
      // Read under the write lock: another process may have migrated since openStore looked.
      if (schemaVersion(db) > index) return
      db.run(sql)
      if (db.query('PRAGMA foreign_key_check').get()) {
        throw new Error(`migration ${index + 1} left broken foreign keys`)
      }
      db.run(`PRAGMA user_version = ${index + 1}`)
    }).immediate()
  }
}

// Copies the database to backups/kestrel-<schema>-<time>.db and keeps the newest five.
function backup(db: Database, dir: string, schema: number): void {
  const backups = join(dir, backupDir)
  mkdirSync(backups, { recursive: true })
  const stamp = new Date().toISOString().replaceAll(/[-:]/g, '')
  db.query('VACUUM INTO ?').run(join(backups, `kestrel-${schema}-${stamp}.db`))
  const time = (name: string) => name.slice(name.lastIndexOf('-') + 1)
  const newestFirst = readdirSync(backups)
    .filter((name) => /^kestrel-\d+-.+\.db$/.test(name))
    .sort((a, b) => time(b).localeCompare(time(a)))
  for (const name of newestFirst.slice(keepBackups)) rmSync(join(backups, name))
}
