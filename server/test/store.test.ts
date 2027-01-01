import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrations } from "../src/db/migrations.ts";
import { openStore } from "../src/db/store.ts";

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), "kestrel-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const version = (db: Database) => db.query("PRAGMA user_version").get();
const backups = () => readdirSync(join(dir, "backups"));

describe("a new database", () => {
  test("has the schema, no Profiles and no defaults", () => {
    const { db, close } = openStore(dir);
    expect(version(db)).toEqual({ user_version: migrations.length });
    expect(db.query("SELECT key FROM profiles").all()).toEqual([]);
    expect(db.query("PRAGMA integrity_check").get()).toEqual({
      integrity_check: "ok",
    });
    expect(db.query("PRAGMA journal_mode").get()).toEqual({
      journal_mode: "wal",
    });
    expect(db.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    close();
  });

  test("keeps its data when opened again, without a backup", () => {
    const first = openStore(dir);
    first.db.run(
      `INSERT INTO settings (key, value) VALUES ('language', '"en"')`,
    );
    first.close();

    const { db, close } = openStore(dir);
    expect(db.query("SELECT value FROM settings").get()).toEqual({
      value: '"en"',
    });
    expect(readdirSync(dir)).not.toContain("backups");
    close();
  });

  // Every foreign key has to name a table and columns that exist, or the first write fails.
  test("accepts a row in every table that references another", () => {
    const { db, close } = openStore(dir);
    const tables = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_schema WHERE type = 'table'",
      )
      .all();
    for (const { name } of tables)
      expect(() => db.query(`DELETE FROM "${name}"`).run()).not.toThrow();
    close();
  });

  test("keeps a Title in HD and UHD, each with a Profile of its resolution", () => {
    const { db, close } = openStore(dir);
    db.run(`
      INSERT INTO profiles (key, name, resolution, position, language_rule, original_language)
        VALUES ('hd', 'HD', 'hd', 0, 'primary', 'offer'), ('4k', '4K', 'uhd', 1, 'primary', 'offer');
      INSERT INTO version_defaults (kind, resolution, profile_key) VALUES ('movie', 'hd', 'hd');
      INSERT INTO titles (id, kind, tmdb_id, title, original_title, primary_title, root_folder, added_at, refreshed_at)
        VALUES (1, 'movie', 1, 'T', 'T', 'T', '/data', 0, 0);
      INSERT INTO versions (id, title_id, resolution, profile_key, added_at) VALUES (1, 1, 'hd', 'hd', 0), (2, 1, 'uhd', '4k', 0);
      INSERT INTO files (version_id, path, size, release_name, imported_at) VALUES (1, 'a.mkv', 1, 'a', 0);
      INSERT INTO search_state (version_id) VALUES (1);
    `);
    const add = db.query(
      "INSERT INTO versions (title_id, resolution, profile_key, added_at) VALUES (1, ?, ?, 0)",
    );
    expect(() => add.run("hd", "hd")).toThrow("UNIQUE");
    db.run("DELETE FROM versions WHERE id = 2");
    expect(() => add.run("uhd", "hd")).toThrow("FOREIGN KEY");
    expect(() => db.run("DELETE FROM profiles WHERE key = 'hd'")).toThrow(
      "FOREIGN KEY",
    );

    db.run("DELETE FROM titles");
    for (const table of ["versions", "files", "search_state"]) {
      expect(db.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({
        n: 0,
      });
    }
    close();
  });

  test("removes the seasons and episodes of a Title with it", () => {
    const { db, close } = openStore(dir);
    db.run(`
      INSERT INTO titles (id, kind, tvdb_id, title, original_title, primary_title, root_folder, added_at, refreshed_at)
        VALUES (1, 'series', 1, 'T', 'T', 'T', '/data', 0, 0);
      INSERT INTO seasons (title_id, number) VALUES (1, 1);
      INSERT INTO episodes (title_id, season, number) VALUES (1, 1, 1);
      DELETE FROM titles;
    `);
    for (const table of ["seasons", "episodes"]) {
      expect(db.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({
        n: 0,
      });
    }
    close();
  });
});

describe("an upgrade", () => {
  test("keeps the YouTube downloads from before their show and end were kept", () => {
    const before = migrations.slice(
      0,
      migrations.findIndex((m) =>
        /youtube_downloads ADD COLUMN channel_id/.test(m),
      ),
    );
    const old = openStore(dir, before);
    old.db.run(`
      INSERT INTO youtube_channels (id, youtube_id, title, root_folder, folder, added_at) VALUES (1, 'UCx', 'T', '/tv', 'T', 0);
      INSERT INTO youtube_downloads (id, url, root_folder, status, title, total, done, error, created_at)
        VALUES (1, 'a', '/tv', 'done', 'T', 2, 2, '', 5), (2, 'b', '/tv', 'failed', 'T', 2, 1, 'no', 6), (3, 'c', '/tv', 'queued', '', 0, 0, '', 7);
    `);
    old.close();
    const { db, close } = openStore(dir);
    expect(
      db
        .query(
          "SELECT id, status, done, error, created_at, channel_id, finished_at FROM youtube_downloads",
        )
        .all(),
    ).toEqual(
      [
        { id: 1, status: "done", done: 2, error: "", created_at: 5 },
        { id: 2, status: "failed", done: 1, error: "no", created_at: 6 },
        { id: 3, status: "queued", done: 0, error: "", created_at: 7 },
      ].map((d) => ({ ...d, channel_id: null, finished_at: null })),
    );
    close();
  });

  test("keeps the Blocklist from before its Albums were kept", () => {
    const old = openStore(
      dir,
      migrations.slice(
        0,
        migrations.findIndex((m) => /blocklist ADD COLUMN album_id/.test(m)),
      ),
    );
    old.db.run(`
      INSERT INTO titles (id, kind, tmdb_id, title, original_title, primary_title, root_folder, added_at, refreshed_at)
        VALUES (1, 'movie', 1, 'T', 'T', 'T', '/data', 0, 0);
      INSERT INTO blocklist (id, release_name, guid, published_at, size, reason, title_id, created_at)
        VALUES (1, 'a', 'ga', 2, 3, 'bad', 1, 5), (2, 'b', 'gb', 2, 3, 'canceled', NULL, 6);
    `);
    const entries = "SELECT * FROM blocklist ORDER BY id";
    const before = old.db.query<object, []>(entries).all();
    old.close();
    const { db, close } = openStore(dir);
    expect(db.query(entries).all()).toEqual(
      before.map((b) => ({ ...b, album_id: null })),
    );
    close();
  });

  test("monitors the Albums from before the search for them", () => {
    const old = openStore(
      dir,
      migrations.slice(
        0,
        migrations.findIndex((m) => /albums ADD COLUMN monitored/.test(m)),
      ),
    );
    old.db.run(
      "INSERT INTO albums (id, mbid, release_mbid, artist, title, type, year, added_at) VALUES (1, 'a', 'b', 'A', 'B', 'Album', 2004, 5)",
    );
    old.close();
    const { db, close } = openStore(dir);
    expect(
      db
        .query(
          "SELECT added_at, monitored, last_search_at, next_search_at, search_failures, tries FROM albums",
        )
        .get(),
    ).toEqual({
      added_at: 5,
      monitored: 1,
      last_search_at: null,
      next_search_at: null,
      search_failures: 0,
      tries: 0,
    });
    close();
  });

  const first = "CREATE TABLE a (x INTEGER) STRICT; INSERT INTO a VALUES (1);";

  test("runs what is new, after copying the database", () => {
    openStore(dir, [first]).close();
    const { db, close } = openStore(dir, [
      first,
      "ALTER TABLE a ADD COLUMN y INTEGER",
    ]);
    expect(db.query("SELECT x, y FROM a").all()).toEqual([{ x: 1, y: null }]);
    close();

    const copy = new Database(join(dir, "backups", backups()[0]!));
    expect(version(copy)).toEqual({ user_version: 1 });
    copy.close();
  });

  test("keeps the newest five copies", () => {
    const all = [first];
    for (let i = 0; i < 8; i++) {
      openStore(dir, all).close();
      all.push(`ALTER TABLE a ADD COLUMN c${i} INTEGER`);
    }
    expect(
      backups()
        .map((name) => name.split("-")[1])
        .sort(),
    ).toEqual(["3", "4", "5", "6", "7"]);
  });

  test.each([
    [
      "a statement fails",
      "ALTER TABLE a ADD COLUMN y INTEGER; INSERT INTO missing VALUES (1)",
    ],
    [
      "a foreign key breaks",
      "CREATE TABLE b (a INTEGER REFERENCES a (rowid)); INSERT INTO b VALUES (99)",
    ],
  ])("leaves nothing behind when %s", (_, broken) => {
    openStore(dir, [first]).close();
    expect(() => openStore(dir, [first, broken])).toThrow();

    const { db, close } = openStore(dir, [first]);
    expect(version(db)).toEqual({ user_version: 1 });
    expect(db.query("SELECT * FROM a").all()).toEqual([{ x: 1 }]);
    expect(db.query("SELECT count(*) AS n FROM sqlite_schema").get()).toEqual({
      n: 1,
    });
    close();
  });
});

describe("a database it must not touch", () => {
  test("is refused when a newer Kestrel wrote it", () => {
    openStore(dir, ["CREATE TABLE a (x)", "CREATE TABLE b (x)"]).close();
    expect(() => openStore(dir, ["CREATE TABLE a (x)"])).toThrow(
      "newer release",
    );
  });

  test("is refused and left unchanged when the Go server created it", async () => {
    const path = join(dir, "kestrel.db");
    const go = new Database(path);
    go.run("CREATE TABLE goose_db_version (version_id INTEGER)");
    go.close();
    const before = await Bun.file(path).bytes();

    expect(() => openStore(dir)).toThrow("start fresh");
    expect(await Bun.file(path).bytes()).toEqual(before);
  });
});
