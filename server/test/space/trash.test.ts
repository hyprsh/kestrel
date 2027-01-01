import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
import { join } from "node:path";
import { entriesOf } from "../../src/adoption/planner.ts";
import { openStore } from "../../src/db/store.ts";
import { createCleanup } from "../../src/imports/cleanup.ts";
import { createTrash } from "../../src/space/trash.ts";
import { tempDir } from "../fakes.ts";
import {
  clip,
  files,
  harness,
  type HarnessOptions,
  write,
} from "../imports/harness.ts";

const day = 24 * 60 * 60 * 1000;
const start = Date.UTC(2030, 0, 1);

const closing: { close(): void }[] = [];
afterEach(() => {
  for (const store of closing.splice(0)) store.close();
});

function setup(options: HarnessOptions = {}) {
  const h = harness(options);
  closing.push(h.store);
  const clock = { now: start };
  let onStep = () => {};
  let onSync = (_: string) => {};
  const trash = createTrash({
    store: h.store,
    context: h.context,
    library: h.library,
    now: () => clock.now,
    step: () => onStep(),
    synced: (dir) => onSync(dir),
  });
  const grab = (id: number, titleId: number) =>
    h.db
      .query(
        `INSERT INTO grabs (id, title_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at)
         VALUES (?, ?, 'g', 'n', 'i', 1, 0, 0, '{}', '{}', ?, 'imported', 0, 0)`,
      )
      .run(id, titleId, `job ${id}`);
  /** A stored file with everything Kestrel can know about one. Its content is its path, to tell it by. */
  const file = (
    versionId: number,
    path: string,
    { episode, grabId }: { episode?: number; grabId?: number } = {},
  ) => {
    write(path, path);
    const { id } = h.one<{ id: number }>(
      `INSERT INTO files (version_id, grab_id, path, size, release_name, parsed_release, probe, score, replaced_score, misfit, original_only, imported_at)
       VALUES (?, ?, ?, ?, 'Some.Release', '{"a":1}', '{"b":2}', 1234, 99, 1, 1, 555) RETURNING id`,
      versionId,
      (grabId ?? null) as number,
      path,
      path.length,
    );
    if (episode)
      h.db
        .query(
          "INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (?, ?, ?)",
        )
        .run(id, versionId, episode);
    return path;
  };
  /** A Movie with an HD file, its subtitles and a 4K file of the same name in a folder of its own. */
  const movie = () => {
    const id = h.movie() as unknown as number;
    const folder = "Paddington (2014)";
    h.db.query("UPDATE titles SET folder = ? WHERE id = ?").run(folder, id);
    h.byHand(() => h.library.putVersion(id, "uhd", "4k-primary"));
    const [hd, uhd] = h.all<{ id: number }>(
      "SELECT id FROM versions WHERE title_id = ? ORDER BY resolution",
      id,
    );
    grab(7, id);
    const dir = join(h.root, folder);
    const path = file(hd!.id, join(dir, "film.mkv"), { grabId: 7 });
    write(join(dir, "film.en.srt"), "subtitle");
    write(join(dir, "film.de.sup"), "image subtitle");
    write(join(dir, "poster.jpg"), "poster");
    file(uhd!.id, join(dir, "4K", "film.mkv"));
    return { id, dir, path, hd: hd!.id, uhd: uhd!.id };
  };
  /** A season of three episodes, the last of them not monitored. */
  const season = async () => {
    const id = (await h.series(3)) as unknown as number;
    h.db.query("UPDATE titles SET folder = 'Dark' WHERE id = ?").run(id);
    const episodes = h.episodeIds(id);
    h.db
      .query("UPDATE episodes SET monitored = 0 WHERE id = ?")
      .run(episodes[2]!);
    const paths = episodes.map((episode, i) =>
      file(h.versionOf(id), join(h.tv, "Dark", "Season 01", `e${i + 1}.mkv`), {
        episode,
      }),
    );
    write(paths[0]!.replace(".mkv", ".de.srt"), "subtitle");
    return { id, paths, episodes };
  };
  /** All Kestrel knows of files and monitoring, but for the rows' own ids. */
  const known = () => ({
    files: h.all(
      `SELECT version_id, grab_id, path, size, release_name, parsed_release, probe, score, replaced_score, misfit, original_only, imported_at,
              (SELECT group_concat(episode_id) FROM file_episodes WHERE file_id = files.id) AS episodes
       FROM files ORDER BY path`,
    ),
    titles: h.all("SELECT id, monitored, series_monitor, dropped FROM titles"),
    seasons: h.all("SELECT * FROM seasons"),
    episodes: h.all(
      "SELECT id, monitored, uhd, dropped FROM episodes ORDER BY id",
    ),
  });
  const media = () => [...files(h.root), ...files(h.tv)];
  const trashed = () => media().filter((f) => f.startsWith(".kestrel-trash/"));
  const put = (
    id: number,
    season: number | null = null,
    copy: "hd" | "uhd" | null = null,
  ) => h.byHand(() => trash.put(id, season, copy));
  const undo = (id = trash.list().entries[0]!.id) =>
    h.byHand(() => trash.undo(id));
  const deleteNow = (ids = trash.list().entries.map((e) => e.id)) =>
    h.byHand(() => trash.deleteNow(ids));
  return {
    ...h,
    trash,
    clock,
    file,
    movie,
    season,
    known,
    media,
    trashed,
    put,
    undo,
    deleteNow,
    eachStep: (run: () => void) => (onStep = run),
    eachSync: (run: (dir: string) => void) => (onSync = run),
  };
}

describe("the trash", () => {
  test("a Movie goes to the trash with its subtitles and comes back as it was", async () => {
    const h = setup();
    const { id, dir } = h.movie();
    const [known, media] = [h.known(), h.media()];
    expect(await h.put(id)).toEqual({ moved: 2, left: [] });
    expect(files(dir)).toEqual(["poster.jpg"]);
    expect(h.trashed()).toHaveLength(4);
    expect(h.known()).toMatchObject({ files: [], titles: [{ monitored: 0 }] });
    expect(h.trash.list().entries).toMatchObject([
      { title: "Paddington", season: null, files: 2, reachable: true },
    ]);
    expect(h.trash.list().entries[0]!.expiresAt).toBe(start + 7 * day);
    h.changed.length = 0;
    expect(await h.undo()).toEqual({ missing: [], unlisted: [] });
    expect(h.known()).toEqual(known);
    expect(h.media()).toEqual(media);
    expect(readFileSync(join(dir, "film.mkv"), "utf8")).toBe(
      join(dir, "film.mkv"),
    );
    expect(h.trash.list().entries).toEqual([]);
    expect(h.changed).toEqual([dir]);
    expect(h.events().slice(-2)).toMatchObject([
      { kind: "file_trashed", message: "Moved 2 files to the trash" },
      {
        kind: "file_restored",
        message: "Put 2 files back from the trash",
      },
    ]);
  });

  test("a season comes back with its episodes and each one's monitoring", async () => {
    const h = setup();
    const { id, paths } = await h.season();
    const other = h.file(h.versionOf(id), join(h.tv, "Dark", "other.mkv"));
    const known = h.known();
    expect(await h.put(id, 1)).toEqual({ moved: 3, left: [] });
    expect([...paths, other].map((p) => existsSync(p))).toEqual([
      false,
      false,
      false,
      true,
    ]);
    expect(h.known().episodes).toMatchObject([
      { monitored: 0 },
      { monitored: 0 },
      { monitored: 0 },
    ]);
    await h.undo();
    expect(h.known()).toEqual(known);
  });

  test("an episode a refresh dropped or renumbered meanwhile still gets its file", async () => {
    const h = setup();
    const { id, episodes } = await h.season();
    h.db
      .query(
        "UPDATE episodes SET tvdb_id = NULL, placeholder_at = 1, uhd = 0 WHERE id = ?",
      )
      .run(episodes[2]!);
    await h.put(id, 1);
    h.db.query("DELETE FROM episodes WHERE id = ?").run(episodes[2]!);
    h.db.query("UPDATE episodes SET number = 9 WHERE id = ?").run(episodes[0]!);
    await h.undo();
    expect(
      h.all(
        "SELECT f.path, e.number, e.monitored, e.uhd FROM files f JOIN file_episodes fe ON fe.file_id = f.id JOIN episodes e ON e.id = fe.episode_id ORDER BY f.path",
      ),
    ).toMatchObject([
      { number: 9, monitored: 1 },
      { number: 2, monitored: 1 },
      { number: 3, monitored: 0, uhd: 0 },
    ]);
  });

  /** Trashes a season, lets TheTVDB list these episodes instead, and undoes it. */
  async function relisted(listed: [tvdbId: number, number: number][]) {
    const h = setup();
    const { id, paths } = await h.season();
    await h.put(id, 1);
    const tmdb = {
      title: "Dark",
      originalTitle: "Dark",
      translations: [],
      aliases: [],
      genres: [],
      overview: "",
      posterPath: null,
      imdbId: null,
      originalLanguage: "en",
      rating: { average: 0, votes: 0 },
      ratings: [],
      network: null,
      year: 2020,
      runtime: 45,
    } as unknown as Parameters<typeof h.library.refreshSeries>[1];
    const tvdb = {
      aliases: [],
      status: "ended",
      episodes: listed.map(([id, number]) => ({
        id,
        season: 1,
        number,
        name: `Now ${id}`,
        primaryName: null,
        overview: "",
        aired: "2020-01-01",
      })),
    } as unknown as Parameters<typeof h.library.refreshSeries>[2];
    h.byHand(() => h.library.refreshSeries(id, tmdb, tvdb));
    const result = await h.undo();
    expect(h.trashed()).toEqual([]);
    expect(paths.map((p) => existsSync(p))).toEqual([true, true, true]);
    return {
      result,
      rows: h
        .all<{ path: string; tvdb: number; number: number; monitored: number }>(
          "SELECT f.path, e.tvdb_id AS tvdb, e.number, e.monitored FROM files f JOIN file_episodes fe ON fe.file_id = f.id JOIN episodes e ON e.id = fe.episode_id ORDER BY f.path",
        )
        .map((r) => [r.path.slice(-6), r.tvdb, r.number, r.monitored]),
    };
  }

  test("a season TheTVDB renumbered comes back, but for the file whose episode is gone", async () => {
    // 1000, 1001 and 1002 were 1, 2 and 3; the last was not monitored.
    expect(
      await relisted([
        [1001, 1],
        [1002, 2],
      ]),
    ).toEqual({
      result: { missing: [], unlisted: ["e1.mkv"] },
      rows: [
        ["e2.mkv", 1001, 1, 1],
        ["e3.mkv", 1002, 2, 0],
      ],
    });
  });

  test("a season whose episodes moved on or got new ids comes back whole", async () => {
    expect(
      await relisted([
        [2000, 1],
        [1001, 3],
        [1002, 4],
      ]),
    ).toEqual({
      result: { missing: [], unlisted: [] },
      rows: [
        ["e1.mkv", 2000, 1, 1],
        ["e2.mkv", 1001, 3, 1],
        ["e3.mkv", 1002, 4, 0],
      ],
    });
  });

  test("a power cut brings back no name that nothing lists", async () => {
    for (const end of ["undo", "deleteNow", "expiry"] as const) {
      const h = setup();
      const { id } = h.movie();
      await h.put(id);
      const folder = join(
        h.root,
        ".kestrel-trash",
        h.trash.list().entries[0]!.id,
      );
      // What the disk is sure to hold: the names there at the last sync.
      let onDisk = files(folder);
      h.eachSync((dir) => {
        if (dir === folder) onDisk = files(folder);
      });
      let steps = 0;
      h.eachStep(() => {
        steps++;
        const listed = h
          .all<{ name: string }>("SELECT name FROM trash_files")
          .map((f) => f.name);
        expect(onDisk.filter((name) => !listed.includes(name))).toEqual([]);
      });
      h.clock.now += end === "expiry" ? 30 * day : 0;
      if (end === "expiry") await h.byHand(() => h.trash.run());
      else await h[end]();
      expect(steps).toBeGreaterThan(4);
      expect(h.all("SELECT * FROM trash_entries")).toEqual([]);
      expect(onDisk).toEqual([]);
    }
  });

  test("an open Report still means the file that came back", async () => {
    const h = setup();
    const { id, hd, path } = h.movie();
    const { id: fileId } = h.one<{ id: number }>(
      "SELECT id FROM files WHERE path = ?",
      path,
    );
    h.db.run(
      `INSERT INTO reports (id, source, source_ref, version_id, target, category, reporter, message, status, note, created_at, updated_at)
       VALUES (1, 's', 'r', ${hd}, 'movie', 'c', 'p', 'm', 'open', '', 0, 0);
       INSERT INTO report_units (report_id, episode_id, file_id) VALUES (1, NULL, ${fileId})`,
    );
    await h.put(id);
    await h.undo();
    expect(h.all("SELECT file_id FROM report_units")).toEqual(
      h.all("SELECT id AS file_id FROM files WHERE path = ?", path),
    );
  });

  test("Undo overwrites nothing and stays possible", async () => {
    const h = setup();
    const { id, path, hd, dir } = h.movie();
    await h.put(id);
    const refused = async (why: string) => {
      const before = h.trashed();
      await expect(h.undo()).rejects.toThrow(why);
      expect(h.trashed()).toEqual(before);
      expect(h.trash.list().entries).toHaveLength(1);
      expect(h.known().titles).toMatchObject([{ monitored: 0 }]);
    };
    write(path, "somebody else's");
    await refused("Another file is at");
    expect(readFileSync(path, "utf8")).toBe("somebody else's");
    rmSync(path);
    h.file(hd, join(dir, "new.mkv"));
    await refused("The HD Version already has another file");
    h.db.run("DELETE FROM files");
    renameSync(h.root, `${h.root}-away`);
    await expect(h.undo()).rejects.toThrow("cannot be reached");
    renameSync(`${h.root}-away`, h.root);
    h.byHand(() => h.library.removeVersion(id, "uhd"));
    await refused("The Title has no 4K Version any more");
    h.byHand(() => h.library.removeTitle(id));
    await expect(h.undo()).rejects.toThrow("no longer in the Library");
    // Removing the Title does not touch what waits in the trash.
    expect(h.trashed()).toHaveLength(4);
    expect(h.deleteNow()).toMatchObject({ deleted: 1, failed: [] });
    expect(h.events().at(-1)!.message).toBe(
      "Deleted 2 files of Paddington for good",
    );
  });

  test("a season with one episode downloaded again is refused whole", async () => {
    const h = setup();
    const { id, episodes } = await h.season();
    await h.put(id, 1);
    h.file(h.versionOf(id), join(h.tv, "Dark", "new.mkv"), {
      episode: episodes[1],
    });
    await expect(h.undo()).rejects.toThrow("already has another file");
    expect(h.trashed()).toHaveLength(4);
    expect(h.known().files).toHaveLength(1);
  });

  test("a file that cannot be moved back leaves everything in the trash", async () => {
    let fail = "";
    const h = setup({
      rename: (from, to) => {
        if (fail && to.endsWith(fail))
          throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
        renameSync(from, to);
      },
    });
    const { id, paths } = await h.season();
    await h.put(id, 1);
    fail = "Season 01/e3.mkv";
    await expect(h.undo()).rejects.toThrow("on another disk now");
    expect(paths.some((p) => existsSync(p))).toBe(false);
    expect(h.trashed()).toHaveLength(4);
    expect(h.trash.list().entries).toHaveLength(1);
    fail = "";
    await h.undo();
    expect(paths.every((p) => existsSync(p))).toBe(true);
  });

  test("Undo follows a Title that was renamed or moved to another Root folder", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    const other = join(h.dir, "movies-2");
    mkdirSync(other);
    await h.byHand(() => h.organiser.move(id, other));
    h.db
      .query("UPDATE titles SET folder = 'Paddington Bear' WHERE id = ?")
      .run(id);
    await h.undo();
    expect(files(join(other, "Paddington Bear"))).toEqual([
      "4K/film.mkv",
      "film.de.sup",
      "film.en.srt",
      "film.mkv",
    ]);
    expect(h.trashed()).toEqual([]);
  });

  test("what cannot be renamed stays where it is and stays the Library's", async () => {
    let failing = "film.mkv";
    const h = setup({
      rename: (from, to) => {
        if (from.endsWith(failing))
          throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
        renameSync(from, to);
      },
    });
    const { id } = h.movie();
    const [known, media] = [h.known(), h.media()];
    const { moved, left } = await h.put(id);
    expect(moved).toBe(0);
    expect(left).toEqual([
      "film.mkv: it is on another disk than the Root folder's trash",
      "film.mkv: it is on another disk than the Root folder's trash",
    ]);
    expect(h.known()).toEqual(known);
    expect(h.media()).toEqual(media);
    expect(h.trash.list().entries).toEqual([]);
    // One of the two goes: the other keeps its row and its subtitles are its own.
    failing = "4K/film.mkv";
    expect(await h.put(id)).toMatchObject({ moved: 1 });
    expect(h.known().files).toMatchObject([
      { path: expect.stringContaining("4K/film.mkv") },
    ]);
    expect(h.trash.list().entries).toMatchObject([{ files: 1 }]);
  });

  test("a week later it is deleted for good, and nothing else", async () => {
    const h = setup();
    const { id, dir } = h.movie();
    await h.put(id);
    const { id: entry } = h.trash.list().entries[0]!;
    h.clock.now += 7 * day - 1;
    await h.byHand(() => h.trash.run());
    expect(h.trashed()).toHaveLength(4);
    h.clock.now += 1;
    await h.byHand(() => h.trash.run());
    expect(h.trashed()).toEqual([]);
    expect(existsSync(join(h.root, ".kestrel-trash", entry))).toBe(false);
    expect(files(dir)).toEqual(["poster.jpg"]);
    expect(h.trash.list().entries).toEqual([]);
    expect(h.events().at(-1)).toMatchObject({
      kind: "delete",
      message: "Deleted 2 files for good",
      reason: "its 7 days in the trash were over",
    });
  });

  test("a disk that is away makes nothing count as gone", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    h.clock.now += 30 * day;
    renameSync(h.root, `${h.root}-away`);
    mkdirSync(h.root); // The bare mount point
    await h.byHand(() => h.trash.run());
    expect(h.trash.list().entries).toMatchObject([
      { files: 2, reachable: false },
    ]);
    expect(h.deleteNow()).toMatchObject({
      deleted: 0,
      failed: [{ title: "Paddington" }],
    });
    // Not even with a trash of its own there, nor when a person says so.
    mkdirSync(join(h.root, ".kestrel-trash"));
    await h.byHand(() => h.trash.run());
    expect(h.deleteNow()).toMatchObject({ deleted: 0 });
    expect(h.trash.list().entries).toHaveLength(1);
    rmSync(h.root, { recursive: true });
    renameSync(`${h.root}-away`, h.root);
    expect(h.trash.list().entries).toMatchObject([{ reachable: true }]);
    await h.undo();
    expect(h.known().files).toHaveLength(2);
  });

  test("deleting for good follows no link out of the trash", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    const { id: entry } = h.trash.list().entries[0]!;
    const real = join(h.root, ".kestrel-trash", entry);
    const elsewhere = join(h.dir, "elsewhere");
    renameSync(real, elsewhere);
    symlinkSync(elsewhere, real);
    h.clock.now += 30 * day;
    await h.byHand(() => h.trash.run());
    expect(h.deleteNow()).toMatchObject({ deleted: 0 });
    expect(files(elsewhere)).toHaveLength(4);
    // A trashed file that is itself a link goes, what it points to stays.
    rmSync(real);
    renameSync(elsewhere, real);
    const precious = write(join(h.dir, "precious.mkv"));
    rmSync(join(real, "film.mkv"));
    symlinkSync(precious, join(real, "film.mkv"));
    await h.byHand(() => h.trash.run());
    expect(h.trashed()).toEqual([]);
    expect(existsSync(precious)).toBe(true);
  });

  test("a trash that is a link elsewhere is not used", async () => {
    const h = setup();
    const { id } = h.movie();
    const known = h.known();
    mkdirSync(join(h.dir, "elsewhere"));
    symlinkSync(join(h.dir, "elsewhere"), join(h.root, ".kestrel-trash"));
    expect(await h.put(id)).toMatchObject({ moved: 0 });
    expect(files(join(h.dir, "elsewhere"))).toEqual([]);
    expect(h.known()).toEqual(known);
  });

  test("only a file with no other link counts as freed", async () => {
    const h = setup();
    const { id, path } = h.movie();
    linkSync(path, join(h.dir, "elsewhere.mkv"));
    const uhd = join(h.root, "Paddington (2014)", "4K", "film.mkv").length;
    await h.put(id);
    expect(h.trash.list().entries).toMatchObject([
      { size: uhd + "subtitleimage subtitle".length },
    ]);
    expect(h.deleteNow()).toEqual({
      deleted: 1,
      bytes: uhd + "subtitleimage subtitle".length,
      failed: [],
    });
    expect(existsSync(join(h.dir, "elsewhere.mkv"))).toBe(true);
  });

  test("a symlinked file frees nothing", async () => {
    const h = setup();
    const { id, path } = h.movie();
    const target = join(h.dir, "elsewhere.mkv");
    renameSync(path, target);
    symlinkSync(target, path);
    const bytes =
      join(h.root, "Paddington (2014)", "4K", "film.mkv").length +
      "subtitleimage subtitle".length;
    await h.put(id);
    expect(h.trash.list()).toMatchObject({
      entries: [{ size: bytes }],
      size: bytes,
    });
    expect(h.deleteNow()).toEqual({ deleted: 1, bytes, failed: [] });
    expect(existsSync(target)).toBe(true);
  });

  test("a file somebody took out of the trash is not made up, and its old place is left alone", async () => {
    const h = setup();
    const { id, path } = h.movie();
    await h.put(id);
    const { id: entry } = h.trash.list().entries[0]!;
    renameSync(join(h.root, ".kestrel-trash", entry, "film.mkv"), path);
    expect(h.trash.list().entries).toMatchObject([{ files: 1 }]);
    expect(await h.undo()).toMatchObject({ missing: ["film.mkv"] });
    expect(h.known().files).toMatchObject([
      { path: expect.stringContaining("4K/film.mkv") },
    ]);
    expect(existsSync(path)).toBe(true);
  });

  test("a folder that became a link does not make one file overwrite another", async () => {
    const h = setup();
    const { id, dir } = h.movie();
    await h.put(id);
    rmSync(join(dir, "4K"), { recursive: true });
    symlinkSync(".", join(dir, "4K"));
    await expect(h.undo()).rejects.toThrow("Another file is at");
    rmSync(join(dir, "4K")); // The listing would follow it
    expect(h.trashed()).toHaveLength(4);
    expect(h.trash.list().entries).toMatchObject([{ files: 2 }]);
  });

  test("files that cannot be looked at do not count as gone", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    const folder = join(
      h.root,
      ".kestrel-trash",
      h.trash.list().entries[0]!.id,
    );
    h.clock.now += 30 * day;
    chmodSync(folder, 0o600);
    try {
      await h.byHand(() => h.trash.run());
      expect(h.deleteNow()).toMatchObject({ deleted: 0 });
      expect(h.trash.list().entries).toMatchObject([
        { files: 2, reachable: false },
      ]);
      await expect(h.undo()).rejects.toThrow("EACCES");
    } finally {
      chmodSync(folder, 0o700);
    }
    await h.undo();
    expect(h.known().files).toHaveLength(2);
  });

  test("a file that appears while Undo runs is not overwritten", async () => {
    const h = setup();
    const { id, path } = h.movie();
    await h.put(id);
    let steps = 0;
    h.eachStep(() => {
      if (!steps++) write(path, "somebody else's"); // After every check, before the first move
    });
    await expect(h.undo()).rejects.toThrow("Another file is at");
    expect(readFileSync(path, "utf8")).toBe("somebody else's");
    expect(h.trashed()).toHaveLength(4);
    expect(h.trash.list().entries).toMatchObject([{ files: 2 }]);
  });

  test("a file that loses its old name while it moves keeps the new one", async () => {
    const h = setup();
    const { id, path } = h.movie();
    const content = readFileSync(path, "utf8");
    // The folder, the plan, then between the two names of the first file.
    let steps = 0;
    h.eachStep(() => {
      if (steps++ === 2) rmSync(path);
    });
    await h.put(id);
    const [entry] = h.trash.list().entries;
    expect(
      readFileSync(
        join(h.root, ".kestrel-trash", entry!.id, "film.mkv"),
        "utf8",
      ),
    ).toBe(content);
    expect(entry).toMatchObject({ files: 2 });
  });

  test("a file put in the old place while one moves is left alone", async () => {
    const h = setup();
    const { id, path } = h.movie();
    let steps = 0;
    h.eachStep(() => {
      if (steps++ !== 2) return;
      rmSync(path);
      write(path, "somebody else's");
    });
    await h.put(id);
    expect(readFileSync(path, "utf8")).toBe("somebody else's");
    expect(h.trashed()).toHaveLength(4);
  });

  test("a file whose new name goes away while it moves keeps the old one", async () => {
    const h = setup();
    const { id, path } = h.movie();
    await h.put(id);
    let steps = 0;
    h.eachStep(() => {
      if (steps++ === 1) rmSync(path); // The plan, then between the two names
    });
    await expect(h.undo()).rejects.toThrow("changed while it was put back");
    expect(h.trashed()).toHaveLength(4);
    expect(h.trash.list().entries).toMatchObject([{ files: 2 }]);
  });

  test("a link somebody made to a trashed file is theirs", async () => {
    const h = setup();
    const { id, path, dir } = h.movie();
    await h.put(id);
    const { id: entry } = h.trash.list().entries[0]!;
    linkSync(join(h.root, ".kestrel-trash", entry, "film.mkv"), path);
    // A refused Undo leaves it, and so does deleting for good.
    const other = write(join(dir, "4K", "film.mkv"), "other");
    await expect(h.undo()).rejects.toThrow("Another file is at");
    rmSync(other);
    let steps = 0;
    h.eachStep(() => {
      if (steps++ === 1) write(other, "other"); // After every check
    });
    await expect(h.undo()).rejects.toThrow("Another file is at");
    h.eachStep(() => {});
    expect(existsSync(path)).toBe(true);
    expect(h.trashed()).toHaveLength(4);
    h.clock.now += 30 * day;
    await h.byHand(() => h.trash.run());
    expect(h.trashed()).toEqual([]);
    expect(existsSync(path)).toBe(true);
  });

  test("Undo fails when another file takes the new name while it runs", async () => {
    const h = setup();
    const { id, path } = h.movie();
    await h.put(id);
    let steps = 0;
    h.eachStep(() => {
      if (steps++ !== 1) return; // The plan, then right after the new name
      rmSync(path);
      write(path, "somebody else's");
    });
    await expect(h.undo()).rejects.toThrow("changed while it was put back");
    expect(readFileSync(path, "utf8")).toBe("somebody else's");
    expect(h.trashed()).toHaveLength(4);
    expect(h.trash.list().entries).toMatchObject([{ files: 2 }]);
    expect(h.known().files).toEqual([]);
  });

  test("the subtitles of another cut stay with it", async () => {
    const h = setup();
    const { id, paths } = await h.season();
    const cut = paths[0]!.replace(".mkv", ".extended.mkv");
    const others = [cut, cut.replace(".mkv", ".en.sup")];
    for (const path of others) write(path);
    await h.put(id, 1);
    expect(others.map((p) => existsSync(p))).toEqual([true, true]);
    expect(h.trashed()).toHaveLength(4);
  });

  test("a file that is replaced before it moves stays", async () => {
    const h = setup();
    const { id, path } = h.movie();
    let steps = 0;
    h.eachStep(() => {
      if (steps++ === 1) write(path, "somebody else's"); // The folder, then the plan
    });
    expect(await h.put(id)).toEqual({
      moved: 1,
      left: ["film.mkv: it is not the file it was"],
    });
    expect(readFileSync(path, "utf8")).toBe("somebody else's");
    expect(h.rows().map((r) => r.path)).toEqual([path]);
  });

  test("a subtitle that never went to the trash does not hold up the Title", async () => {
    let failing = "film.en.srt";
    const h = setup({
      rename: (from, to) => {
        if (from.endsWith("film.en.srt") || to.endsWith(failing))
          throw Object.assign(new Error("EACCES"), { code: "EACCES" });
        renameSync(from, to);
      },
    });
    const { id } = h.movie();
    await h.put(id);
    failing = "4K/film.mkv";
    await expect(h.undo()).rejects.toThrow("could not be moved back");
    expect(h.trash.list().entries).toMatchObject([
      { files: 2, reachable: true },
    ]);
    expect(await h.context.locked(id, () => "free")).toBe("free");
  });

  test("a folder that becomes a link while files are deleted is not followed", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    const { id: entry } = h.trash.list().entries[0]!;
    const folder = join(h.root, ".kestrel-trash", entry);
    const elsewhere = join(h.dir, "elsewhere");
    let steps = 0;
    h.eachStep(() => {
      if (steps++) return;
      renameSync(folder, elsewhere);
      symlinkSync(elsewhere, folder);
    });
    expect(h.deleteNow()).toMatchObject({ deleted: 0 });
    expect(files(elsewhere)).toHaveLength(3);
  });

  test("another file in the trash is neither deleted nor put back, and what else went is counted", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    const { id: entry, size } = h.trash.list().entries[0]!;
    const path = join(h.root, ".kestrel-trash", entry, "film.mkv");
    const was = statSync(path).size;
    rmSync(path);
    write(path, "somebody else's");
    await expect(h.undo()).rejects.toThrow("not the file that was put there");
    h.clock.now += 30 * day;
    await h.byHand(() => h.trash.run());
    expect(readFileSync(path, "utf8")).toBe("somebody else's");
    expect(h.trash.list().entries).toMatchObject([{ files: 1 }]);
    expect(size).toBeGreaterThan(was);
  });

  test("what a part deleted for good frees is said", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    const { id: entry, size } = h.trash.list().entries[0]!;
    const sub = join(h.root, ".kestrel-trash", entry, "film.en.srt");
    rmSync(sub);
    mkdirSync(sub); // Cannot be deleted as a file
    expect(h.deleteNow()).toMatchObject({
      deleted: 0,
      bytes: size - "subtitle".length,
      failed: [{ title: "Paddington" }],
    });
  });

  test("a choice of 4K made while a season is in the trash stands", async () => {
    const h = setup();
    const { id, episodes } = await h.season();
    const uhd = () => h.known().episodes;
    await h.put(id, 1);
    h.db
      .query("UPDATE episodes SET uhd = 1 - uhd WHERE id = ?")
      .run(episodes[0]!);
    const chosen = uhd() as { id: number; uhd: number }[];
    await h.undo();
    expect(uhd()).toMatchObject(chosen.map(({ id, uhd }) => ({ id, uhd })));
  });

  for (const step of [1, 2, 3, 4])
    test(`an Undo whose disk goes away at step ${step} is finished once it is back`, async () => {
      const h = setup();
      const { id } = h.movie();
      const [known, media] = [h.known(), h.media()];
      await h.put(id);
      let steps = 0;
      h.eachStep(() => {
        if (steps++ === step) renameSync(h.root, `${h.root}-away`);
      });
      await expect(h.undo()).rejects.toThrow();
      h.eachStep(() => {});
      expect(h.known().files).toEqual([]);
      expect(h.trash.list().entries).toHaveLength(1);
      rmSync(h.root, { recursive: true, force: true });
      renameSync(`${h.root}-away`, h.root);
      await h.byHand(() => h.trash.run());
      if (h.trash.list().entries.length) await h.undo();
      expect(h.known()).toEqual(known);
      expect(h.media()).toEqual(media);
    });

  test("a disk that goes away while files are deleted leaves the rest listed", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    let steps = 0;
    h.eachStep(() => {
      if (!steps++) renameSync(h.root, `${h.root}-away`);
    });
    expect(h.deleteNow()).toMatchObject({
      deleted: 0,
      failed: [{ reason: expect.stringContaining("cannot be reached") }],
    });
    renameSync(`${h.root}-away`, h.root);
    expect(h.trashed()).toHaveLength(3);
    expect(h.trash.list().entries).toMatchObject([
      { files: 1, reachable: true },
    ]);
    expect(h.deleteNow()).toMatchObject({ deleted: 1, failed: [] });
    expect(h.trashed()).toEqual([]);
  });

  test("a subtitle that cannot follow its video is said, left by Clean up and there after Undo", async () => {
    const h = setup({
      rename: (from, to) => {
        if (from.endsWith("film.en.srt"))
          throw Object.assign(new Error("EACCES"), { code: "EACCES" });
        renameSync(from, to);
      },
    });
    const { id } = h.movie();
    const [known, media] = [h.known(), h.media()];
    expect(await h.put(id)).toEqual({
      moved: 2,
      left: ["film.en.srt: EACCES"],
    });
    const orphans = () =>
      createCleanup(h.context)
        .preview()
        .categories.find((c) => c.key === "orphaned_subtitles")!.files;
    expect(orphans()).toEqual([]);
    h.db.query("UPDATE titles SET folder = 'Bear' WHERE id = ?").run(id);
    renameSync(join(h.root, "Paddington (2014)"), join(h.root, "Bear"));
    expect(orphans()).toEqual([]);
    renameSync(join(h.root, "Bear"), join(h.root, "Paddington (2014)"));
    h.db
      .query("UPDATE titles SET folder = 'Paddington (2014)' WHERE id = ?")
      .run(id);
    expect(await h.undo()).toEqual({ missing: [], unlisted: [] });
    expect(h.known()).toEqual(known);
    expect(h.media()).toEqual(media);
  });

  test("a Movie that went in two parts is monitored again after Undo, in any order", async () => {
    let failing = "4K/film.mkv";
    const h = setup({
      rename: (from, to) => {
        if (failing && from.endsWith(failing))
          throw Object.assign(new Error("EACCES"), { code: "EACCES" });
        renameSync(from, to);
      },
    });
    const { id, path, dir } = h.movie();
    // One file under both names: only deleting both frees it.
    rmSync(join(dir, "4K", "film.mkv"));
    linkSync(path, join(dir, "4K", "film.mkv"));
    const known = h.known();
    await h.put(id);
    // What cannot go a second time either does not turn the monitoring on.
    expect(await h.put(id)).toMatchObject({ moved: 0 });
    expect(h.known().titles).toMatchObject([{ monitored: 0 }]);
    failing = "";
    h.clock.now += 1;
    await h.put(id);
    const { entries, size } = h.trash.list();
    expect(entries).toHaveLength(2);
    expect(size).toBe(entries[0]!.size + entries[1]!.size + path.length);
    for (const e of entries) await h.undo(e.id);
    expect(h.known()).toEqual(known);
  });

  test("an entry that cannot be deleted stays, with the reason", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    const folder = join(
      h.root,
      ".kestrel-trash",
      h.trash.list().entries[0]!.id,
    );
    chmodSync(folder, 0o500);
    try {
      expect(h.deleteNow()).toMatchObject({
        deleted: 0,
        bytes: 0,
        failed: [{ reason: expect.stringContaining("EACCES") }],
      });
      expect(h.trash.list().entries).toMatchObject([{ files: 2 }]);
    } finally {
      chmodSync(folder, 0o700);
    }
  });

  test("Adoption and Clean up do not see it", async () => {
    const h = setup();
    const { id } = h.movie();
    await h.put(id);
    expect(
      entriesOf({ movies: [h.root], series: [] }).map((e) => e.name),
    ).toEqual(["Paddington (2014)"]);
    // Even where a Root folder lies in a Title's folder.
    mkdirSync(join(h.root, "Paddington (2014)", "nested"));
    renameSync(
      join(h.root, ".kestrel-trash"),
      join(h.root, "Paddington (2014)", "nested", ".kestrel-trash"),
    );
    const found = createCleanup(h.context)
      .preview()
      .categories.flatMap((c) => c.files.map((f) => f.path));
    expect(found.filter((f) => f.includes(".kestrel-trash"))).toEqual([]);
  });
});

describe("one Version", () => {
  /** The Movie and the season of above, with every file in its place and the first two episodes in 4K too. */
  async function both(options: HarnessOptions = {}) {
    const h = setup(options);
    const movie = h.movie();
    write(join(movie.dir, "4K", "film.en.srt"), "4K subtitle");
    const { id, paths, episodes } = await h.season();
    h.byHand(() => h.library.putVersion(id, "uhd", "4k-primary"));
    const { id: version } = h.one<{ id: number }>(
      "SELECT id FROM versions WHERE title_id = ? AND resolution = 'uhd'",
      id,
    );
    const in4k = [0, 1].map((i) =>
      h.file(version, paths[i]!.replace(".mkv", ".2160p.mkv"), {
        episode: episodes[i]!,
      }),
    );
    write(in4k[0]!.replace(".mkv", ".de.srt"), "4K subtitle");
    h.db.run("UPDATE files SET misfit = 0");
    const dropped = () =>
      h
        .all<{ dropped: string | null }>(
          "SELECT dropped FROM episodes ORDER BY number",
        )
        .map((e) => e.dropped);
    const seasonDropped = () =>
      h.one<{ dropped: string | null }>(
        "SELECT dropped FROM seasons WHERE number = 1",
      ).dropped;
    const entry = (copy: string | null) =>
      h.trash.list().entries.find((e) => e.copy === copy)!.id;
    return {
      ...h,
      film: movie,
      series: { id, paths, episodes, in4k },
      dropped,
      seasonDropped,
      entry,
    };
  }

  test("goes with its own subtitles, and comes back wanted", async () => {
    const h = await both();
    const [known, media] = [h.known(), h.media()];
    expect(await h.put(h.film.id, null, "uhd")).toEqual({ moved: 1, left: [] });
    expect(files(h.film.dir)).toEqual([
      "film.de.sup",
      "film.en.srt",
      "film.mkv",
      "poster.jpg",
    ]);
    expect(h.known().titles).toContainEqual({
      id: h.film.id,
      monitored: 1,
      series_monitor: null,
      dropped: "uhd",
    });
    expect(await h.put(h.series.id, 1, "uhd")).toEqual({ moved: 2, left: [] });
    expect(
      [...h.series.paths, ...h.series.in4k].map((p) => existsSync(p)),
    ).toEqual([true, true, true, false, false]);
    expect(existsSync(h.series.paths[0]!.replace(".mkv", ".de.srt"))).toBe(
      true,
    );
    expect([h.dropped(), h.seasonDropped()]).toEqual([
      ["uhd", "uhd", "uhd"],
      "uhd",
    ]);
    expect(h.trash.list().entries).toMatchObject([
      { copy: "uhd", season: null, files: 1 },
      { copy: "uhd", season: 1, files: 2 },
    ]);
    for (const e of h.trash.list().entries) await h.undo(e.id);
    expect(h.known()).toEqual(known);
    expect(h.media()).toEqual(media);
  });

  test("leaves the subtitles that both files go by", async () => {
    const h = await both();
    const other = join(h.film.dir, "film.mp4");
    renameSync(join(h.film.dir, "4K", "film.mkv"), other);
    h.db
      .query("UPDATE files SET path = ? WHERE version_id = ?")
      .run(other, h.film.uhd);
    await h.put(h.film.id, null, "hd");
    expect(files(h.film.dir)).toEqual([
      "4K/film.en.srt",
      "film.de.sup",
      "film.en.srt",
      "film.mp4",
      "poster.jpg",
    ]);
  });

  test("and then all of it can be undone in any order", async () => {
    for (const order of [
      ["uhd", null],
      [null, "uhd"],
    ]) {
      const h = await both();
      const known = h.known();
      for (const copy of ["uhd", null] as const) {
        await h.put(h.film.id, null, copy);
        await h.put(h.series.id, 1, copy);
      }
      expect(h.known().files).toEqual([]);
      for (const copy of order) {
        const entries = h.trash.list().entries.filter((e) => e.copy === copy);
        expect(entries).toHaveLength(2);
        for (const e of entries) await h.undo(e.id);
        if (copy === null && order[0] === null) {
          // All of what was there then: 4K stays dropped.
          expect(h.one("SELECT monitored, dropped FROM titles")).toEqual({
            monitored: 1,
            dropped: "uhd",
          });
          expect(h.dropped()).toEqual(["uhd", "uhd", "uhd"]);
        }
        if (copy === "uhd" && order[0] === "uhd")
          expect(h.one("SELECT monitored, dropped FROM titles")).toEqual({
            monitored: 0,
            dropped: null,
          });
      }
      expect(h.known()).toEqual(known);
    }
  });

  test("that went in two parts is wanted again once both are back", async () => {
    for (const first of [0, 1]) {
      let failing = "e2.2160p.mkv";
      const h = await both({
        rename: (from, to) => {
          if (failing && from.endsWith(failing))
            throw Object.assign(new Error("EACCES"), { code: "EACCES" });
          renameSync(from, to);
        },
      });
      const known = h.known();
      expect(await h.put(h.series.id, 1, "uhd")).toMatchObject({ moved: 1 });
      // The second try moves nothing and changes nothing.
      expect(await h.put(h.series.id, 1, "uhd")).toMatchObject({ moved: 0 });
      expect(h.seasonDropped()).toBe("uhd");
      failing = "";
      h.clock.now += 1;
      expect(await h.put(h.series.id, 1, "uhd")).toMatchObject({ moved: 1 });
      const { entries } = h.trash.list();
      await h.undo(entries[first]!.id);
      expect(h.seasonDropped()).toBe("uhd");
      expect(h.dropped()[1 - first]).toBe("uhd"); // The one still in the trash
      expect(h.dropped()[first]).toBeNull();
      await h.undo(entries[1 - first]!.id);
      expect(h.known()).toEqual(known);
    }
  });

  test("coming back takes its new episodes along, and not one that moved in from another dropped season", async () => {
    const h = await both();
    const { id } = h.series;
    h.db.run(
      `INSERT INTO seasons (title_id, number, dropped) VALUES (${id}, 2, 'uhd'); INSERT INTO episodes (title_id, season, number, monitored, uhd, dropped) VALUES (${id}, 2, 1, 1, 1, 'uhd')`,
    );
    await h.put(id, 1, "uhd");
    h.db.run("UPDATE episodes SET season = 1, number = 4 WHERE season = 2");
    h.byHand(() => h.library.addPlaceholders(id, [{ season: 1, number: 5 }]));
    expect(h.dropped()).toEqual(["uhd", "uhd", "uhd", "uhd", "uhd"]);
    await h.undo();
    expect(h.dropped()).toEqual([null, null, null, "uhd", null]);
    expect(h.seasonDropped()).toBeNull();
  });

  test("coming back leaves one that came later and went with another season", async () => {
    const h = await both();
    const { id } = h.series;
    await h.put(id, 1, "uhd");
    h.db.run(
      `INSERT INTO seasons (title_id, number) VALUES (${id}, 2); INSERT INTO episodes (title_id, season, number, tvdb_id, monitored, uhd) VALUES (${id}, 2, 1, 2000, 1, 1)`,
    );
    const { id: late } = h.one<{ id: number }>(
      "SELECT id FROM episodes WHERE season = 2",
    );
    for (const { id: version } of h.all<{ id: number }>(
      "SELECT id FROM versions WHERE title_id = ?",
      id,
    ))
      h.file(version, join(h.tv, "Dark", `s2.${version}.mkv`), {
        episode: late,
      });
    h.db.run("UPDATE files SET misfit = 0");
    h.clock.now += 1;
    await h.put(id, 2, "uhd");
    h.db.run("UPDATE episodes SET season = 1, number = 4 WHERE season = 2");
    const [first, second] = h.trash.list().entries;
    await h.undo(first!.id);
    expect(h.dropped()).toEqual([null, null, null, "uhd"]);
    await h.undo(second!.id);
    expect(h.dropped()).toEqual([null, null, null, null]);
  });

  test("stays dropped once it is deleted for good", async () => {
    const h = await both();
    await h.put(h.film.id, null, "uhd");
    await h.put(h.series.id, 1, "uhd");
    h.clock.now += 8 * day;
    await h.byHand(() => h.trash.run());
    expect(h.trashed()).toEqual([]);
    expect(h.one("SELECT monitored, dropped FROM titles")).toEqual({
      monitored: 1,
      dropped: "uhd",
    });
    expect(h.dropped()).toEqual(["uhd", "uhd", "uhd"]);
  });

  test("is wanted as before when nothing could be moved", async () => {
    const h = await both({
      rename: () => {
        throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      },
    });
    const known = h.known();
    expect(await h.put(h.film.id, null, "uhd")).toMatchObject({ moved: 0 });
    expect(await h.put(h.series.id, 1, "uhd")).toMatchObject({ moved: 0 });
    expect(h.known()).toEqual(known);
  });

  test("never goes when the other one is not all on the disk", async () => {
    const h = await both();
    const known = h.known();
    const refused = async (...args: Parameters<typeof h.put>) =>
      expect(h.put(...args)).rejects.toThrow("not all on the disk");
    await refused(h.series.id, 1, "hd"); // 4K has no third episode
    rmSync(h.series.paths[1]!);
    await refused(h.series.id, 1, "uhd");
    rmSync(h.film.path);
    await refused(h.film.id, null, "uhd");
    symlinkSync(join(h.film.dir, "4K", "film.mkv"), h.film.path);
    await refused(h.film.id, null, "uhd");
    expect(h.trashed()).toEqual([]);
    expect(h.known()).toEqual(known);
  });
});

describe("a crash at any point", () => {
  /** Another tree of the same files: a restart finds them with the numbers the disk gave them. */
  const copyTree = (from: string, to: string) => {
    const { exitCode, stderr } = Bun.spawnSync(["cp", "-al", from, to]);
    if (exitCode) throw new Error(stderr.toString());
  };

  /** Runs `work`, keeping what the disk and the database held at each of its steps. */
  async function snapshots(
    h: ReturnType<typeof setup>,
    work: () => unknown,
  ): Promise<string[]> {
    const taken: string[] = [];
    h.eachStep(() => {
      const to = tempDir();
      h.db.query("VACUUM INTO ?").run(join(to, "kestrel.db"));
      copyTree(h.dir, join(to, "media"));
      taken.push(to);
    });
    await work();
    h.eachStep(() => {});
    return taken;
  }

  /** Kestrel started again on a snapshot, at the path it was taken at. */
  function restart(snapshot: string, dir: string) {
    rmSync(dir, { recursive: true });
    copyTree(join(snapshot, "media"), dir);
    const again = setup({ again: { store: openStore(snapshot), dir } });
    again.clock.now = start + 3 * day;
    return again;
  }

  /** The contents of every file, wherever it is: none may be missing or there twice. */
  const contents = (h: ReturnType<typeof setup>) =>
    h
      .media()
      .map((f) =>
        [h.root, h.tv]
          .map((root) => join(root, f))
          .filter((p) => existsSync(p))
          .map((p) => readFileSync(p, "utf8"))
          .join(),
      )
      .sort();

  /** What Kestrel says is in the Library and in the trash is there, and is all there is. */
  function consistent(h: ReturnType<typeof setup>) {
    for (const { path } of h.rows()) expect(existsSync(path)).toBe(true);
    expect(
      h.all("SELECT DISTINCT state FROM trash_entries WHERE state <> 'held'"),
    ).toEqual([]);
    const listed = h.trash.list().entries.reduce((n, e) => n + e.files, 0);
    const videos = (fs: string[]) =>
      fs.filter((f) => f.endsWith(".mkv")).length;
    expect(listed).toBe(videos(h.trashed()));
    expect(h.rows().length + listed).toBe(videos(h.media()));
  }

  const kinds = {
    Movie: async (h: ReturnType<typeof setup>) => [h.movie().id, null] as const,
    season: async (h: ReturnType<typeof setup>) =>
      [(await h.season()).id, 1] as const,
  };

  for (const [kind, make] of Object.entries(kinds)) {
    test(`moving a ${kind} to the trash loses nothing`, async () => {
      const h = setup();
      const [id, season] = await make(h);
      const [known, all] = [h.known(), contents(h)];
      const taken = await snapshots(h, () => h.put(id, season));
      expect(taken.length).toBeGreaterThan(4);
      const outcomes = new Set<string>();
      for (const snapshot of taken) {
        const again = restart(snapshot, h.dir);
        expect(again.trash.list().entries.every((e) => e.reachable)).toBe(true);
        await again.byHand(() => again.trash.run());
        consistent(again);
        expect(contents(again)).toEqual(all);
        const entry = again.trash.list().entries[0];
        outcomes.add(entry ? "held" : "as before");
        if (entry) {
          expect(entry.expiresAt).toBeGreaterThan(start + 6 * day);
          expect(
            again.all(
              season === null
                ? "SELECT 1 FROM titles WHERE monitored = 1"
                : "SELECT 1 FROM episodes WHERE monitored = 1",
            ),
          ).toEqual([]);
          await again.undo();
        }
        expect(again.known()).toEqual(known);
        expect(contents(again)).toEqual(all);
      }
      expect([...outcomes].sort()).toEqual(["as before", "held"]);
    });

    test(`putting a ${kind} back loses nothing`, async () => {
      const h = setup();
      const [id, season] = await make(h);
      const [known, all] = [h.known(), contents(h)];
      await h.put(id, season);
      const taken = await snapshots(h, () => h.undo());
      expect(taken.length).toBeGreaterThan(4);
      for (const snapshot of taken) {
        const again = restart(snapshot, h.dir);
        await again.byHand(() => again.trash.run());
        consistent(again);
        expect(again.trash.list().entries).toEqual([]);
        expect(again.known()).toEqual(known);
        expect(contents(again)).toEqual(all);
      }
    });

    test(`putting a ${kind} back that cannot go back any more ends in the trash`, async () => {
      const h = setup();
      const [id, season] = await make(h);
      const all = contents(h);
      await h.put(id, season);
      const outside = all.length - h.trashed().length;
      const taken = await snapshots(h, () => h.undo());
      for (const snapshot of taken.slice(0, -1)) {
        const again = restart(snapshot, h.dir);
        again.byHand(() => again.library.removeTitle(id));
        again.clock.now = start + 30 * day;
        await again.byHand(() => again.trash.run());
        expect(again.trash.list().entries).toHaveLength(1);
        // What a run that died gave its old name keeps it: somebody else may have.
        expect([...new Set(contents(again))]).toEqual(all);
        expect(again.trashed()).toHaveLength(all.length - outside);
        expect(again.trash.list().entries[0]!.expiresAt).toBe(start + 37 * day);
      }
    });

    test(`deleting a ${kind} for good lists only what is left`, async () => {
      const h = setup();
      const [id, season] = await make(h);
      await h.put(id, season);
      const taken = await snapshots(h, () => h.deleteNow());
      const outside = files(h.dir);
      for (const snapshot of taken) {
        const again = restart(snapshot, h.dir);
        await again.byHand(() => again.trash.run());
        consistent(again);
        again.clock.now = start + 7 * day;
        await again.byHand(() => again.trash.run());
        expect(again.all("SELECT * FROM trash_entries")).toEqual([]);
        expect(files(h.dir)).toEqual(outside);
      }
    });
  }

  test("a file that took the place of one put back is never taken into the trash", async () => {
    const h = setup();
    const { id, hd, path } = h.movie();
    await h.put(id);
    const taken = await snapshots(h, () => h.undo());
    // The plan, four new names and one old name less: only the HD file has left the trash.
    const again = restart(taken[5]!, h.dir);
    expect(again.trashed()).toHaveLength(3);
    // As large and as old as the one it replaced.
    const { size, mtime } = statSync(path);
    rmSync(path);
    write(
      join(h.dir, "held"),
      "keeps the number of the old file from being given again",
    );
    write(path, "a better copy".padEnd(size));
    utimesSync(path, mtime, mtime);
    again.db
      .query(
        "INSERT INTO files (version_id, path, size, release_name, imported_at) VALUES (?, ?, ?, 'n', 0)",
      )
      .run(hd, path, size);
    await again.byHand(() => again.trash.run());
    again.clock.now += 30 * day;
    await again.byHand(() => again.trash.run());
    expect(readFileSync(path, "utf8").trim()).toBe("a better copy");
    expect(again.rows().map((r) => r.path)).toContain(path);
  });

  test("a Title is moved only once what a run died on is finished", async () => {
    for (const undoing of [false, true]) {
      const h = setup();
      const { id } = h.movie();
      const [known, all] = [h.known(), contents(h)];
      if (undoing) await h.put(id);
      const taken = await snapshots(h, () => (undoing ? h.undo() : h.put(id)));
      for (const [i, snapshot] of taken.entries()) {
        const again = restart(snapshot, h.dir);
        const other = join(h.dir, "movies-2");
        mkdirSync(other);
        // Not while the disk is away, when nobody can tell where the files are.
        const unfinished = again.all(
          "SELECT 1 FROM trash_entries WHERE state <> 'held'",
        ).length;
        renameSync(h.root, `${h.root}-away`);
        const move = () => again.byHand(() => again.organiser.move(id, other));
        if (unfinished) await expect(move()).rejects.toThrow("half way");
        renameSync(`${h.root}-away`, h.root);
        if (unfinished || i < taken.length - 1) await move();
        await again.byHand(() => again.trash.run());
        if (again.trash.list().entries.length) await again.undo();
        expect(contents(again).length + files(other).length).toBe(all.length);
        expect(again.known().titles).toEqual(known.titles);
        expect(again.rows()).toHaveLength(2);
        for (const { path } of again.rows())
          expect(existsSync(path)).toBe(true);
      }
    }
  });

  test("an Import waits for what a run died on, and its file is not forgotten", async () => {
    const h = setup();
    const { id } = h.movie();
    const taken = await snapshots(h, () => h.put(id));
    // Both videos are in the trash, their rows not yet gone.
    const again = restart(taken.at(-2)!, h.dir);
    expect(again.rows()).toHaveLength(2);
    const job = () =>
      again.job(id, "Paddington.2014.1080p.BluRay.x264-GRP", {
        "m.mkv": clip(),
      });
    renameSync(h.root, `${h.root}-away`);
    mkdirSync(h.root);
    expect(await again.importer.import(job())).toMatchObject({
      status: "stalled",
    });
    expect(again.rows()).toHaveLength(2);
    rmSync(h.root, { recursive: true });
    renameSync(`${h.root}-away`, h.root);
    expect(await again.importer.import(job())).toMatchObject({
      status: "imported",
    });
    await again.byHand(() => again.trash.run());
    expect(again.rows()).toHaveLength(1);
    expect(existsSync(again.rows()[0]!.path)).toBe(true);
    expect(again.trash.list().entries).toMatchObject([{ files: 2 }]);
  });

  test("a file whose date changed before what a run died on is finished stays listed", async () => {
    const h = setup();
    const { id, path } = h.movie();
    const later = new Date(start);
    const putting = await snapshots(h, () => h.put(id));
    const undoing = await snapshots(h, () => h.undo());
    // The HD file is in the trash and its row not yet gone.
    let again = restart(putting[3]!, h.dir);
    const trashed = again.trashed()[0]!;
    utimesSync(join(h.root, trashed), later, later);
    await again.byHand(() => again.trash.run());
    consistent(again);
    expect(again.trash.list().entries).toMatchObject([{ files: 1 }]);
    // It is back, and the rest still has both names.
    again = restart(undoing[5]!, h.dir);
    utimesSync(path, later, later);
    await again.byHand(() => again.trash.run());
    consistent(again);
    expect(again.rows().map((r) => r.path)).toContain(path);
  });

  test("an Undo that can go neither on nor back stays listed, does not expire and does not hold up the Title", async () => {
    const h = setup();
    const { id, dir, path } = h.movie();
    await h.put(id);
    const taken = await snapshots(h, () => h.undo());
    rmSync(h.dir, { recursive: true });
    copyTree(join(taken[5]!, "media"), h.dir);
    // A disk without links: what is at the old name may be somebody else's, and cannot have both names.
    const again = setup({
      again: { store: openStore(taken[5]!), dir: h.dir },
      rename: renameSync,
    });
    const uhd = join(dir, "4K", "film.mkv");
    rmSync(uhd);
    write(uhd, "other");
    again.clock.now = start + 30 * day;
    await again.byHand(() => again.trash.run());
    again.clock.now += 30 * day;
    await again.byHand(() => again.trash.run());
    expect(existsSync(path)).toBe(true);
    expect(again.trash.list().entries).toMatchObject([
      { files: 2, reachable: false },
    ]);
    expect(again.deleteNow()).toMatchObject({ deleted: 0 });
    const other = join(h.dir, "movies-2");
    mkdirSync(other);
    await again.byHand(() => again.organiser.move(id, other));
    rmSync(uhd.replace(h.root, other));
    await again.undo();
    expect(again.rows().map((r) => r.path)).toContain(
      path.replace(h.root, other),
    );
    for (const { path } of again.rows()) expect(existsSync(path)).toBe(true);
    expect(again.trash.list().entries).toEqual([]);
  });

  test("an Undo cut short that cannot go on waits in the trash, and loses no name", async () => {
    const h = setup();
    const { id, dir, path } = h.movie();
    const all = contents(h);
    await h.put(id);
    const taken = await snapshots(h, () => h.undo());
    for (const snapshot of taken.slice(1, -1)) {
      const again = restart(snapshot, h.dir);
      const uhd = join(dir, "4K", "film.mkv");
      rmSync(uhd, { force: true });
      if (again.trashed().length < 4) continue; // That was its last name
      write(uhd, "other");
      await again.byHand(() => again.trash.run());
      expect(existsSync(path)).toBe(true);
      expect(again.trashed()).toHaveLength(4);
      expect(again.trash.list().entries).toMatchObject([
        { files: 2, reachable: true },
      ]);
      rmSync(uhd);
      await again.undo();
      consistent(again);
      expect(contents(again)).toEqual(all);
    }
  });

  test("a move cut short is not decided by another disk in its place", async () => {
    const h = setup();
    const { id, path, dir } = h.movie();
    const all = contents(h);
    const taken = await snapshots(h, () => h.put(id));
    const again = restart(taken[3]!, h.dir);
    expect(existsSync(path)).toBe(false);
    renameSync(h.root, `${h.root}-away`);
    write(join(dir, "4K", "film.mkv"), "x");
    mkdirSync(join(h.root, ".kestrel-trash"));
    await again.byHand(() => again.trash.run());
    rmSync(h.root, { recursive: true });
    renameSync(`${h.root}-away`, h.root);
    await again.byHand(() => again.trash.run());
    consistent(again);
    expect(contents(again)).toEqual(all);
  });

  test("a move cut short is not decided while the disk is away", async () => {
    const h = setup();
    const { id } = h.movie();
    const all = contents(h);
    const taken = await snapshots(h, () => h.put(id));
    const again = restart(taken[3]!, h.dir);
    renameSync(h.root, `${h.root}-away`);
    mkdirSync(h.root);
    await again.byHand(() => again.trash.run());
    expect(again.all("SELECT state FROM trash_entries")).toEqual([
      { state: "moving" },
    ]);
    expect(again.trash.list().entries).toEqual([]);
    rmSync(h.root, { recursive: true });
    renameSync(`${h.root}-away`, h.root);
    await again.byHand(() => again.trash.run());
    consistent(again);
    expect(contents(again)).toEqual(all);
  });
});
