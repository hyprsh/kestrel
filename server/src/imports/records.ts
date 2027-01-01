// The rows Import reads and the file rows it writes.
import type { Resolution } from "../profiles/service.ts";
import { join, relative } from "node:path";
import { isInside, recordedPaths } from "./files.ts";
import type { Store } from "../db/store.ts";
import type { TitleRecord, VersionRecord } from "../library/records.ts";

export interface FileRecord {
  id: number;
  version_id: number;
  grab_id: number | null;
  path: string;
  size: number;
  release_name: string;
  parsed_release: string | null;
  probe: string | null;
  score: number | null;
  misfit: number;
  original_only: number;
  imported_at: number;
}

export interface EpisodeOf {
  id: number;
  season: number;
  number: number;
  name: string;
  airDate: string | null;
  monitored: number;
  uhd: number;
  dropped: Resolution | null;
  placeholder: number;
}

export interface NewFile {
  versionId: number;
  /** null for an adopted file. */
  grabId: number | null;
  path: string;
  size: number;
  releaseName: string;
  parsed: unknown;
  probe: unknown;
  score: number;
  original: boolean;
}

export interface Rescored {
  fileId: number;
  score: number;
  misfit: boolean;
  original: boolean;
}

export function createRecords({ db }: Store, now: () => number) {
  type Arg = string | number | null;
  const all = <T>(sql: string, ...args: Arg[]) =>
    db.query<T, Arg[]>(sql).all(...args);
  const one = <T>(sql: string, ...args: Arg[]) =>
    db.query<T, Arg[]>(sql).get(...args);
  const run = (sql: string, ...args: Arg[]) => db.query(sql).run(...args);

  const file = (id: number) =>
    one<FileRecord>("SELECT * FROM files WHERE id = ?", id);
  const filesOfVersion = (versionId: number) =>
    all<FileRecord>(
      "SELECT * FROM files WHERE version_id = ? ORDER BY id",
      versionId,
    );
  const fileOfEpisode = (versionId: number, episodeId: number) =>
    one<{ id: number }>(
      "SELECT file_id AS id FROM file_episodes WHERE version_id = ? AND episode_id = ?",
      versionId,
      episodeId,
    )?.id;
  const episodesHeld = (fileId: number) =>
    one<{ n: number }>(
      "SELECT count(*) AS n FROM file_episodes WHERE file_id = ?",
      fileId,
    )!.n;

  function insert(f: NewFile): number {
    return Number(
      run(
        `INSERT INTO files (version_id, grab_id, path, size, release_name, parsed_release, probe, score, original_only, imported_at)
         VALUES (?, (SELECT id FROM grabs WHERE id = ?), ?, ?, ?, ?, ?, ?, ?, ?)`,
        f.versionId,
        f.grabId,
        f.path,
        f.size,
        f.releaseName,
        JSON.stringify(f.parsed),
        JSON.stringify(f.probe),
        f.score,
        f.original ? 1 : 0,
        now(),
      ).lastInsertRowid,
    );
  }

  // The best Score among the replaced files, for the Upgrade's gain in "Recently added".
  function noteReplaced(fileId: number, replaced: FileRecord[]): void {
    const scores = replaced.flatMap((f) => (f.score === null ? [] : [f.score]));
    if (scores.length)
      run(
        "UPDATE files SET replaced_score = ? WHERE id = ?",
        Math.max(...scores),
        fileId,
      );
  }

  const setFolder = (titleId: number, folder: string) =>
    run(
      "UPDATE titles SET folder = ? WHERE id = ? AND folder IS NULL",
      folder,
      titleId,
    );

  return {
    title: (id: number) =>
      one<TitleRecord>("SELECT * FROM titles WHERE id = ?", id),
    titleIds: () =>
      all<{ id: number }>("SELECT id FROM titles ORDER BY id").map((t) => t.id),
    version: (id: number) =>
      one<VersionRecord>("SELECT * FROM versions WHERE id = ?", id),
    versionsOf: (titleId: number) =>
      all<VersionRecord>("SELECT * FROM versions WHERE title_id = ?", titleId),
    seasonsOf: (titleId: number) =>
      all<{ number: number; monitored: number }>(
        "SELECT number, monitored FROM seasons WHERE title_id = ?",
        titleId,
      ),
    episodesOf: (titleId: number) =>
      all<EpisodeOf>(
        "SELECT id, season, number, name, air_date AS airDate, monitored, uhd, dropped, placeholder_at IS NOT NULL AS placeholder FROM episodes WHERE title_id = ? ORDER BY season, number",
        titleId,
      ),
    file,
    filesOfVersion,
    filesOfTitle: (titleId: number) =>
      all<FileRecord>(
        "SELECT f.* FROM files f JOIN versions v ON v.id = f.version_id WHERE v.title_id = ? ORDER BY f.id",
        titleId,
      ),
    filesOfGrab: (grabId: number, versionId: number) =>
      all<FileRecord>(
        "SELECT * FROM files WHERE grab_id = ? AND version_id = ? ORDER BY id",
        grabId,
        versionId,
      ),
    /** Each file's episodes, in aired order. */
    episodesByFile(
      titleId: number,
    ): Map<number, { id: number; season: number; number: number }[]> {
      const out = new Map<
        number,
        { id: number; season: number; number: number }[]
      >();
      for (const { fileId, ...episode } of all<{
        fileId: number;
        id: number;
        season: number;
        number: number;
      }>(
        `SELECT fe.file_id AS fileId, e.id, e.season, e.number FROM file_episodes fe JOIN episodes e ON e.id = fe.episode_id
         WHERE e.title_id = ? ORDER BY e.season, e.number`,
        titleId,
      )) {
        (out.get(fileId) ?? out.set(fileId, []).get(fileId)!).push(episode);
      }
      return out;
    },
    /** The file a Version holds for an episode, and whether an open Report names it. */
    cell(
      versionId: number,
      episodeId: number,
    ): { file: FileRecord; reported: boolean } | null {
      const id = fileOfEpisode(versionId, episodeId);
      if (id === undefined) return null;
      const reported = one(
        "SELECT 1 FROM report_units u JOIN reports r ON r.id = u.report_id WHERE r.status = 'open' AND u.file_id = ? AND u.episode_id = ?",
        id,
        episodeId,
      );
      return { file: file(id)!, reported: !!reported };
    },
    /** Whether an open Report names a Movie's file. */
    reported: (fileId: number) =>
      !!one(
        "SELECT 1 FROM report_units u JOIN reports r ON r.id = u.report_id WHERE r.status = 'open' AND u.file_id = ?",
        fileId,
      ),

    /** Makes `f` the one file of its Movie Version and returns what it replaced. */
    replaceFile(titleId: number, folder: string, f: NewFile): FileRecord[] {
      return db.transaction(() => {
        setFolder(titleId, folder);
        const replaced = filesOfVersion(f.versionId);
        run("DELETE FROM files WHERE version_id = ?", f.versionId);
        noteReplaced(insert(f), replaced);
        return replaced;
      })();
    },

    /**
     * Records `f` as the file of these episodes of its Series Version. A file left holding no episode is deleted and
     * returned.
     */
    replaceEpisodeFile(
      titleId: number,
      folder: string,
      f: NewFile,
      episodeIds: number[],
    ): FileRecord[] {
      return db.transaction(() => {
        setFolder(titleId, folder);
        const touched = new Set<number>();
        for (const episodeId of episodeIds) {
          const old = fileOfEpisode(f.versionId, episodeId);
          if (old === undefined) continue;
          run(
            "DELETE FROM file_episodes WHERE version_id = ? AND episode_id = ?",
            f.versionId,
            episodeId,
          );
          touched.add(old);
        }
        const id = insert(f);
        for (const episodeId of episodeIds)
          run(
            "INSERT INTO file_episodes (file_id, version_id, episode_id) VALUES (?, ?, ?)",
            id,
            f.versionId,
            episodeId,
          );
        // A file at the same path is overwritten, so the new one holds its other episodes too: one row to a path.
        for (const same of all<{ id: number }>(
          "SELECT id FROM files WHERE version_id = ? AND path = ? AND id <> ?",
          f.versionId,
          f.path,
          id,
        )) {
          run(
            "UPDATE file_episodes SET file_id = ? WHERE file_id = ?",
            id,
            same.id,
          );
          touched.add(same.id);
        }
        const replaced: FileRecord[] = [];
        for (const old of touched) {
          if (episodesHeld(old)) continue;
          replaced.push(file(old)!);
          run("DELETE FROM files WHERE id = ?", old);
        }
        noteReplaced(id, replaced);
        return replaced;
      })();
    },

    /** The files a new file for these episodes would leave holding none, so an Import can name them before it commits. */
    filesReplacedBy(versionId: number, episodeIds: number[]): FileRecord[] {
      const taken = new Map<number, number>();
      for (const episodeId of episodeIds) {
        const id = fileOfEpisode(versionId, episodeId);
        if (id !== undefined) taken.set(id, (taken.get(id) ?? 0) + 1);
      }
      return [...taken].flatMap(([id, n]) =>
        episodesHeld(id) > n ? [] : [file(id)!],
      );
    },

    removeFiles(ids: number[]): void {
      run(
        "DELETE FROM files WHERE id IN (SELECT value FROM json_each(?))",
        JSON.stringify(ids),
      );
    },

    applyRescore(rescored: Rescored[]): void {
      db.transaction(() => {
        for (const r of rescored)
          run(
            "UPDATE files SET score = ?, misfit = ?, original_only = ? WHERE id = ?",
            r.score,
            r.misfit ? 1 : 0,
            r.original ? 1 : 0,
            r.fileId,
          );
      })();
    },

    applyRename(
      titleId: number,
      folder: string,
      moves: { id: number; path: string }[],
    ): void {
      db.transaction(() => {
        run("UPDATE titles SET folder = ? WHERE id = ?", folder, titleId);
        for (const m of moves)
          run("UPDATE files SET path = ? WHERE id = ?", m.path, m.id);
      })();
    },

    applyMove(
      titleId: number,
      root: string,
      moves: { id: number; path: string }[],
    ): void {
      db.transaction(() => {
        run("UPDATE titles SET root_folder = ? WHERE id = ?", root, titleId);
        for (const m of moves)
          run("UPDATE files SET path = ? WHERE id = ?", m.path, m.id);
      })();
    },

    /** Every tracked Title's folder, and the paths any Version holds. */
    tracked: () =>
      all<{
        id: number;
        root: string;
        folder: string;
        originalLanguage: string | null;
      }>(
        "SELECT id, root_folder AS root, folder, original_language AS originalLanguage FROM titles WHERE folder IS NOT NULL ORDER BY id",
      ),
    /**
     * What the trash of Free up space still counts on outside it: subtitles that could not follow their video, and
     * whatever a run that died left half way. A Title's folder may have moved since.
     */
    trashPaths: () =>
      recordedPaths(
        all<{
          path: string;
          old: string | null;
          folder: string | null;
        }>(
          `SELECT f.path, e.root_folder || '/' || e.folder AS old, t.root_folder || '/' || t.folder AS folder
           FROM trash_files f JOIN trash_entries e ON e.id = f.entry_id LEFT JOIN titles t ON t.id = e.title_id
           WHERE f.record IS NULL OR e.state <> 'held'`,
        ).flatMap((f) => [
          f.path,
          ...(f.old && f.folder && isInside(f.path, f.old)
            ? [join(f.folder, relative(f.old, f.path))]
            : []),
        ]),
      ),
    heldPaths: () =>
      recordedPaths(
        all<{ path: string }>("SELECT path FROM files").map((f) => f.path),
      ),
  };
}

export type Records = ReturnType<typeof createRecords>;
