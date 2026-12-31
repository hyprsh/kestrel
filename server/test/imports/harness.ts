// Imports over a real database with a fake ffprobe: a video file's content says what the probe finds in it.
import { afterAll } from "bun:test";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import type { ImportJob } from "../../src/acquire/importing.ts";
import { createHistory } from "../../src/history/history.ts";
import { withTrigger } from "../../src/history/trigger.ts";
import {
  createContext,
  type Health,
  type ImportsDeps,
} from "../../src/imports/context.ts";
import { createImporter } from "../../src/imports/import.ts";
import { createOrganiser } from "../../src/imports/organise.ts";
import { createRescorer } from "../../src/imports/rescore.ts";
import { createLibrary } from "../../src/library/service.ts";
import type { Store } from "../../src/db/store.ts";
import type { MovieDetails, SeriesDetails } from "../../src/metadata/types.ts";
import type { Info, Prober } from "../../src/probe/probe.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { parse } from "../../src/release/index.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import { tempDir, testStore } from "../fakes.ts";

export interface Clip {
  width?: number;
  height?: number;
  minutes?: number;
  languages?: string[];
  video?: boolean;
  /** Tells files apart by size. */
  pad?: number;
}

/** A video file's content, as the fake probe reads it. */
export const clip = (c: Clip = {}) =>
  JSON.stringify(c) + " ".repeat(c.pad ?? 0);

export const prober: Prober = async (path) => {
  const c = JSON.parse(readFileSync(path, "utf8")) as Clip;
  const info: Info = {
    size: statSync(path).size,
    durationMs: (c.minutes ?? 95) * 60_000,
    hasVideo: c.video ?? true,
    width: c.width ?? 1920,
    height: c.height ?? 1080,
    videoCodec: "h264",
    hdr: "",
    audio: (c.languages ?? ["eng"]).map((language, i) => ({
      codec: "eac3",
      channels: 6,
      profile: "",
      language,
      default: i === 0,
    })),
  };
  return info;
};

export function write(path: string, content = "x"): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
}

/** Every file under a folder, relative to it, sorted. */
export const files = (root: string) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name)))
    .sort();

const details = {
  originalTitle: "",
  translations: [],
  aliases: [],
  overview: "",
  posterPath: null,
  genres: [],
  imdbId: null,
  originalLanguage: "en",
  rating: { average: 0, votes: 0 },
};
export const movieDetails = (
  tmdbId: number,
  title: string,
  year = 2014,
): MovieDetails =>
  ({
    ...details,
    tmdbId,
    title,
    originalTitle: title,
    year,
    runtime: 95,
    releaseDates: [],
  }) as unknown as MovieDetails;

const made: string[] = [];
afterAll(() => {
  for (const dir of made.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

export interface HarnessOptions extends Partial<
  Pick<ImportsDeps, "link" | "rename" | "remove" | "step" | "prober">
> {
  /** Opens this Library again, as a restart does, instead of a new one. */
  again?: { store: Store; dir: string };
}

export function harness({ again, ...options }: HarnessOptions = {}) {
  const store = again?.store ?? testStore();
  const db = store.db;
  const history = createHistory(store);
  const profiles = createProfiles({
    store,
    history,
    snapshot: () => embeddedSnapshot(),
  });
  const library = createLibrary({ store, history, profiles });
  const dir = again?.dir ?? tempDir();
  const root = join(dir, "movies");
  const tv = join(dir, "tv");
  const downloads = join(dir, "downloads");
  for (const path of [root, tv, downloads])
    mkdirSync(path, { recursive: true });

  const changed: string[] = [];
  const issues = new Map<string, string>();
  const health: Health = {
    raise: (issue) => void issues.set(issue.key, issue.message),
    clear: (key) => void issues.delete(key),
  };
  const deps: ImportsDeps = {
    store,
    history,
    profiles,
    prober,
    health,
    placeholders: library.addPlaceholders,
    folderChanged: (f) => changed.push(f),
    ...options,
  };
  const context = createContext(deps);
  const importer = createImporter(context);
  const blocked: number[] = [];
  const organiser = createOrganiser(context, (grabId) => blocked.push(grabId));
  const rescorer = createRescorer(context);

  const byHand = <T>(run: () => T) =>
    withTrigger({ kind: "person", actor: "admin", via: "test" }, run);
  const movie = (
    title = "Paddington",
    tmdbId = 116149,
    profile = "hd-primary",
  ) =>
    byHand(() =>
      library.addMovie({
        details: movieDetails(tmdbId, title),
        versions: { hd: profile },
        rootFolder: root,
      }),
    );

  /** A Series with this many episodes in season 1, aired a day apart from 2020-01-01. */
  function series(episodes = 3, title = "Dark") {
    const tmdb = {
      ...details,
      tmdbId: 70523,
      title,
      originalTitle: title,
      year: 2020,
      runtime: 45,
      tvdbId: 334824,
      ratings: [],
      network: null,
      country: null,
    } as unknown as SeriesDetails;
    const listed = Array.from({ length: episodes }, (_, i) => ({
      id: 1000 + i,
      season: 1,
      number: i + 1,
      name: `Part ${i + 1}`,
      primaryName: null,
      overview: "",
      aired: `2020-01-0${i + 1}`,
    }));
    const tvdb = {
      id: 334824,
      name: title,
      aliases: [],
      originalLanguage: "eng",
      status: "ended",
      network: null,
      airTime: null,
      airTimezone: null,
      episodes: listed,
    };
    return byHand(() =>
      library.addSeries({
        tmdb,
        tvdb: tvdb as never,
        monitor: "all",
        versions: { hd: "hd-primary" },
        rootFolder: tv,
      }),
    );
  }

  const one = <T>(sql: string, ...args: (string | number)[]) =>
    db.query<T, (string | number)[]>(sql).get(...args)!;
  const all = <T>(sql: string, ...args: (string | number)[]) =>
    db.query<T, (string | number)[]>(sql).all(...args);
  const versionOf = (titleId: number) =>
    one<{ id: number }>("SELECT id FROM versions WHERE title_id = ?", titleId)
      .id;
  const episodeIds = (titleId: number) =>
    all<{ id: number }>(
      "SELECT id FROM episodes WHERE title_id = ? ORDER BY season, number",
      titleId,
    ).map((e) => e.id);
  const rows = () =>
    all<{
      id: number;
      path: string;
      score: number | null;
      misfit: number;
      grab_id: number | null;
    }>("SELECT * FROM files ORDER BY id");
  const events = () =>
    all<{ kind: string; message: string; reason: string }>(
      "SELECT kind, message, reason FROM events ORDER BY id",
    );

  let grabs = 0;
  /** A finished download of `release`: `contents` are its files, by name. */
  function job(
    titleId: number,
    release: string,
    contents: Record<string, string>,
    more: Partial<ImportJob> = {},
  ): ImportJob {
    const id = ++grabs;
    const versionId = versionOf(titleId);
    const kind = one<{ kind: "movie" | "series" }>(
      "SELECT kind FROM titles WHERE id = ?",
      titleId,
    ).kind;
    const parsed = parse(release, kind)!;
    db.query(
      `INSERT INTO grabs (id, title_id, version_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'i', 1, 0, 0, ?, '{}', 'j', 'importing', 0, 0)`,
    ).run(
      id,
      titleId,
      versionId,
      `guid-${id}`,
      release,
      JSON.stringify(parsed),
    );
    const outputPath = join(downloads, `${id}`, release);
    mkdirSync(outputPath, { recursive: true });
    for (const [name, content] of Object.entries(contents))
      write(join(outputPath, name), content);
    return {
      id,
      titleId,
      versionId,
      versionIds: [versionId],
      releaseName: release,
      parsed,
      episodeIds: [],
      outputPath,
      canRemove: true,
      overridden: false,
      ...more,
    };
  }

  return {
    byHand,
    store,
    db,
    history,
    profiles,
    library,
    context,
    importer,
    organiser,
    rescorer,
    root,
    tv,
    dir,
    downloads,
    changed,
    issues,
    blocked,
    movie,
    series,
    job,
    one,
    all,
    rows,
    events,
    versionOf,
    episodeIds,
  };
}
