// What a scan makes of each entry of a Root folder: which Movie or Series it is, what each of its videos becomes and
// what is left where it is. It only reads.
import { readdirSync, statSync, existsSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { Store } from "../db/store.ts";
import type { Context } from "../imports/context.ts";
import {
  exists,
  extension,
  extraDirs,
  isExtra,
  isInside,
  multiPart,
  sampleRx,
  stemOf,
  subtitleOf,
  videoExts,
  videoOf,
  type RecordedPaths,
  fileOf,
  recordedPaths,
} from "../imports/files.ts";
import { fitOf, originalCode, score, takesClass } from "../imports/fit.ts";
import {
  episodeFileName,
  type FileFacts,
  movieFileName,
  movieFolder,
  type NamedTitle,
  NamingError,
  seasonFolder,
  seriesFolder,
  subtitleFileName,
} from "../imports/naming.ts";
import type { TitleRecord, VersionRecord } from "../library/records.ts";
import { oncePerPlace } from "../library/rules.ts";
import { tvdbIdOf } from "../metadata/bridge.ts";
import { MetadataError } from "../metadata/error.ts";
import type { TmdbProvider } from "../metadata/tmdb.ts";
import type { TvdbProvider } from "../metadata/tvdb.ts";
import type { Kind, SearchResult } from "../metadata/types.ts";
import {
  classOf,
  durationPlausible,
  episodePlausible,
  type Info,
  NotInstalled,
} from "../probe/probe.ts";
import type { Profile, Profiles, Resolution } from "../profiles/service.ts";
import {
  parse,
  parseFolder,
  parsePath,
  parseQuality,
} from "../release/index.ts";
import type { ParsedRelease } from "../release/types.ts";
import { classOfHeight } from "../scoring/resolution.ts";
import { normalise, rank, runtimeSlack, unknownRuntime } from "./rank.ts";
import type {
  Match,
  Place,
  PlanFile,
  Probed,
  Row,
  SkipReason,
  Source,
  Step,
} from "./types.ts";

/** Every sidecar subtitle format that moves with its video. */
const subtitleExts = new Set([
  ".srt",
  ".ass",
  ".ssa",
  ".vtt",
  ".smi",
  ".sub",
  ".idx",
  ".sup",
]);

// ID tags in folder and file names: Plex `{tmdb-N}`, Jellyfin and the *arrs `[tmdbid-N]`. A tag is taken as certain.
const tmdbTag = /(?:\{tmdb-(\d+)\}|\[tmdbid[-=](\d+)\])/i;
const tvdbTag = /(?:\{tvdb-(\d+)\}|\[tvdbid[-=](\d+)\])/i;
const imdbTag = /(?:\{imdb-(tt\d+)\}|\[imdbid[-=](tt\d+)\])/i;
const tagOf = (rx: RegExp, name: string) => {
  const found = rx.exec(name);
  return found ? (found[1] ?? found[2])! : null;
};

/** One top-level item of a Root folder: a Title candidate. */
export interface Entry {
  kind: Kind;
  root: string;
  path: string;
  /** The folder name, or the file name without its extension. */
  name: string;
  isDir: boolean;
  /** The probes a needs-choice row kept of its files. */
  probed: Probed[];
}

export type Planned = Omit<Row, "id">;

/** The entry cannot be matched to the Title asked for. */
export class NotSettleable extends Error {
  override name = "NotSettleable";
}

export function entryOf(
  kind: Kind,
  root: string,
  path: string,
  isDir: boolean,
  probed: Probed[] = [],
): Entry {
  return {
    kind,
    root,
    path,
    name: isDir ? basename(path) : stemOf(basename(path)),
    isDir,
    probed,
  };
}

/** The Title candidates of the Root folders. */
export function entriesOf(roots: {
  movies: string[];
  series: string[];
}): Entry[] {
  return (["movie", "series"] as const).flatMap((kind) =>
    roots[kind === "movie" ? "movies" : "series"].flatMap((root) =>
      readdirSync(root, { withFileTypes: true })
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .flatMap((d) => {
          if (/^[.@#]/.test(d.name) || d.name === "lost+found") return [];
          if (!d.isDirectory() && !videoExts.has(extension(d.name))) return [];
          return [entryOf(kind, root, join(root, d.name), d.isDirectory())];
        }),
    ),
  );
}

/** The entry's videos no Version holds, without samples, extras and partial files; `anyHeld` when a Version holds one. */
function findVideos(
  entry: Entry,
  held: RecordedPaths,
): { videos: string[]; anyHeld: boolean } {
  if (!entry.isDir)
    return held.has(entry.path)
      ? { videos: [], anyHeld: true }
      : { videos: [entry.path], anyHeld: false };
  const videos: string[] = [];
  let anyHeld = false;
  const walk = (dir: string) => {
    for (const found of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, found.name);
      if (found.name.startsWith(".")) continue;
      if (found.isDirectory()) {
        if (
          !sampleRx.test(found.name) &&
          !extraDirs.has(found.name.toLowerCase())
        )
          walk(path);
        continue;
      }
      const stem = stemOf(found.name);
      if (
        !videoExts.has(extension(found.name)) ||
        sampleRx.test(stem) ||
        isExtra(stem)
      )
        continue;
      if (held.has(path)) anyHeld = true;
      else videos.push(path);
    }
  };
  walk(entry.path);
  return { videos: videos.sort(), anyHeld };
}

/**
 * The folders and loose files of the Root folders that hold videos and are no Series', Movie's or channel's: what
 * nothing manages yet. Null while a Root folder cannot be read (the Root folder check reports it): what is under it
 * is unknown, not gone.
 */
export function unmanagedEntries(
  roots: { movies: string[]; series: string[] },
  folders: RecordedPaths,
  held: RecordedPaths,
): string[] | null {
  const all = [...roots.movies, ...roots.series];
  const opened = recordedPaths(all);
  let listed: Entry[];
  try {
    listed = entriesOf(roots);
  } catch {
    return null;
  }
  return [
    ...new Set(
      listed.flatMap((entry) => {
        if (
          folders.has(entry.path) ||
          opened.has(entry.path) ||
          all.some((r) => isInside(r, entry.path))
        )
          return [];
        try {
          // A dead link is listed and is no video.
          return findVideos(entry, held).videos.some((v) => existsSync(v))
            ? [entry.path]
            : [];
        } catch {
          return [];
        }
      }),
    ),
  ];
}

/** A folder name with its tags removed and dots read as spaces. */
const plainTitle = (name: string) =>
  name
    .replace(/[[{][^\]}]*[\]}]/g, " ")
    .replace(/[._]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");

/** Keeps the quality a name states when it agrees with the file; otherwise the name is read again with the probed one. */
function withProbedResolution(
  parsed: ParsedRelease,
  info: Info,
  name: string,
): ParsedRelease {
  const probed = classOf(info);
  if (
    parsed.quality.resolutionDetection === "name" &&
    classOfHeight(parsed.quality.quality.resolution) === probed
  )
    return parsed;
  const height =
    probed === "uhd"
      ? 2160
      : probed === "hd"
        ? info.height < 900
          ? 720
          : 1080
        : 480;
  return {
    ...parsed,
    quality: parseQuality(parsed.kind, `${name} ${height}p`),
  };
}

const unparsed = (kind: Kind, name: string): ParsedRelease => ({
  kind,
  titles: [],
  quality: parseQuality(kind, name),
  languages: [],
  originalTitle: name,
  releaseTitle: name,
  simpleReleaseTitle: name,
});

/** What planning needs to know of a Movie or Series: from the Library when it is tracked, else from the providers. */
interface Facts {
  titleId: number | null;
  tmdbId: number;
  tvdbId: number | null;
  /** The English title, else the original one. */
  name: string;
  year: number | null;
  runtime: number | null;
  originalLanguage: string | null;
  folder: string | null;
  root: string | null;
  /** A Series' episodes by `season:number`; null when TheTVDB does not have it. */
  /** `id` is set for a tracked Series. */
  episodes: Map<
    string,
    {
      season: number;
      number: number;
      air: string | null;
      name: string;
      id?: number;
    }
  > | null;
  versions: VersionRecord[];
}

export interface PlannerDeps {
  store: Store;
  context: Context;
  profiles: Profiles;
  tmdb: Pick<
    TmdbProvider,
    | "search"
    | "movie"
    | "series"
    | "findMovieByImdb"
    | "findSeriesByImdb"
    | "findSeriesByTvdb"
  >;
  tvdb: TvdbProvider;
}

export interface Planning {
  signal: AbortSignal;
  /** Told what the run works on. */
  working: (entry: string, step: Step, files: number | null) => void;
}

/** Reads once what one scan or edit plans against, and returns what plans an entry. */
export function createPlanner(
  { store: { db }, context, profiles, tmdb, tvdb }: PlannerDeps,
  run: Planning,
) {
  const { records } = context;
  const held = records.heldPaths();
  const tracked = db.query<TitleRecord, []>("SELECT * FROM titles").all();
  const byFolder = new Map(
    tracked.flatMap((t) =>
      t.folder ? [[join(t.root_folder, t.folder), t] as const] : [],
    ),
  );
  // A disk that ignores case can list a Title's folder under another spelling than the recorded one.
  const byFile = new Map(
    [...byFolder].flatMap(([path, t]) => {
      const file = fileOf(path);
      return file ? [[file, t] as const] : [];
    }),
  );
  const list = profiles.list();
  const defaults = profiles.defaults();

  /** The Profile a new Version gets for a file: the default, else the first of the resolution; Any takes SD for HD. */
  function profileFor(
    kind: Kind,
    resolution: Resolution,
    info: Info,
  ): Profile | null {
    const usable = (p: Profile) =>
      p.enabled &&
      p.resolution === resolution &&
      !!context.profile(p.key)?.sets[kind];
    const takes = (p: Profile) => takesClass(context.profile(p.key)!, info);
    const base =
      list.find((p) => p.key === defaults[kind][resolution] && usable(p)) ??
      list.find(usable);
    if (!base || takes(base) || resolution === "uhd") return base ?? null;
    return (
      list.find(
        (p) =>
          p.any &&
          p.languageRule === base.languageRule &&
          usable(p) &&
          takes(p),
      ) ?? base
    );
  }

  /** The probes of the videos; an unreadable one or one without a video stream is left out. Throws for the environment. */
  async function probeAll(
    videos: string[],
    reuse: Probed[],
  ): Promise<Probed[]> {
    const kept = new Map(reuse.map((r) => [r.path, r]));
    const out: Probed[] = [];
    for (const path of videos) {
      // A dead link, or a file gone since it was listed, is left out like an unreadable one.
      try {
        const { size, mtimeMs } = statSync(path);
        const known = kept.get(path);
        if (known && known.size === size && known.modified === mtimeMs) {
          out.push(known);
          continue;
        }
        const info = await context.prober(path, run.signal);
        if (info.hasVideo)
          out.push({
            path,
            info: { ...info, size: info.size || size },
            size,
            modified: mtimeMs,
          });
      } catch (error) {
        run.signal.throwIfAborted();
        if (error instanceof NotInstalled) throw error;
      }
    }
    return out;
  }

  /** `find` answering null for an id the provider does not know. */
  const known = async (find: () => Promise<number | null>) => {
    try {
      return await find();
    } catch (error) {
      if (error instanceof MetadataError && error.code === "not_found")
        return null;
      throw error;
    }
  };

  /** The TMDB id an ID tag in the entry's name names. */
  async function byTag(entry: Entry): Promise<number | null> {
    const tvdbId = entry.kind === "series" ? tagOf(tvdbTag, entry.name) : null;
    if (tvdbId) {
      const id = await known(() =>
        tmdb.findSeriesByTvdb(Number(tvdbId), run.signal),
      );
      if (id) return id;
    }
    const tmdbId = Number(tagOf(tmdbTag, entry.name));
    if (tmdbId) return tmdbId;
    const imdbId = tagOf(imdbTag, entry.name);
    if (!imdbId) return null;
    return known(() =>
      entry.kind === "movie"
        ? tmdb.findMovieByImdb(imdbId, run.signal)
        : tmdb.findSeriesByImdb(imdbId, run.signal),
    );
  }

  /** How a Movie's runtime fits the files; null when it cannot be looked up. */
  const runtimeFit = (files: Probed[]) => async (tmdbId: number) => {
    try {
      const runtime = (await tmdb.movie(tmdbId, run.signal)).runtime;
      const longest = Math.max(...files.map((f) => f.info.durationMs));
      const close = runtime
        ? Math.max(
            0,
            1 - Math.abs(longest / (runtime * 60_000) - 1) / runtimeSlack,
          )
        : unknownRuntime;
      return {
        close,
        plausible: files.every((f) =>
          durationPlausible(f.info.durationMs, runtime),
        ),
      };
    } catch {
      run.signal.throwIfAborted();
      return null;
    }
  };

  // The only result with the parsed title and year is taken: a Movie's year exactly, a Series' first air year within one.
  async function searched(
    kind: Kind,
    query: string,
    titles: string[],
    year: number | null,
    files: Probed[],
  ) {
    const results = (await tmdb.search(query, run.signal)).filter(
      (r) => r.kind === kind,
    );
    const wanted = new Set(titles.map(normalise));
    const fits = (r: SearchResult) =>
      !!year &&
      !!r.year &&
      Math.abs(r.year - year) <= (kind === "movie" ? 0 : 1);
    const exact = results.filter(
      (r) =>
        (wanted.has(normalise(r.title)) ||
          wanted.has(normalise(r.originalTitle))) &&
        fits(r),
    );
    if (exact.length === 1) return { tmdbId: exact[0]!.tmdbId, candidates: [] };
    return {
      tmdbId: null,
      candidates: await rank(
        titles,
        year,
        results,
        kind === "movie" ? runtimeFit(files) : undefined,
      ),
    };
  }

  // The folder name, else (a name that does not read as a title) the largest video's, else the folder's as it is.
  async function byNameMovie(entry: Entry, files: Probed[]) {
    const biggest = files.reduce((a, b) => (b.info.size > a.info.size ? b : a));
    let parsed = parseFolder(entry.name, "movie");
    if (!parsed?.titles[0])
      parsed = parse(stemOf(basename(biggest.path)), "movie");
    const plain = plainTitle(entry.name);
    const titles = parsed?.titles[0] ? parsed.titles : plain ? [plain] : [];
    return titles.length
      ? searched("movie", titles[0]!, titles, parsed?.year ?? null, files)
      : { tmdbId: null, candidates: [] };
  }

  // A folder "Title (Year)" or a release-style name, else the name of the first video.
  async function byNameSeries(entry: Entry, files: Probed[]) {
    const from = (title: string, year: number | null) =>
      searched("series", title, [title], year, files);
    const plain = plainTitle(entry.name);
    if (entry.isDir) {
      const folder = parseFolder(entry.name, "series");
      if (folder?.series?.titleWithoutYear)
        return from(folder.series.titleWithoutYear, folder.year ?? null);
      const dated = /^(.*\S)\s*\(?((?:19|20)\d{2})\)?$/.exec(plain);
      if (dated) return from(dated[1]!, Number(dated[2]));
      if (plain && !/^(season|series|s)\s*\d+$|^specials$/i.test(plain))
        return from(plain, null);
    }
    const video = parse(stemOf(basename(files[0]!.path)), "series");
    if (video?.series?.titleWithoutYear)
      return from(video.series.titleWithoutYear, video.year ?? null);
    return plain ? from(plain, null) : { tmdbId: null, candidates: [] };
  }

  async function factsOf(kind: Kind, tmdbId: number): Promise<Facts> {
    const title = tracked.find((t) => t.kind === kind && t.tmdb_id === tmdbId);
    if (title) {
      const episodes = records.episodesOf(title.id).map(
        (e) =>
          [
            `${e.season}:${e.number}`,
            {
              season: e.season,
              number: e.number,
              air: e.airDate,
              name: e.name,
              id: e.id,
            },
          ] as const,
      );
      return {
        titleId: title.id,
        tmdbId,
        tvdbId: title.tvdb_id,
        name: title.title || title.original_title,
        year: title.year,
        runtime: title.runtime_minutes,
        originalLanguage: title.original_language,
        folder: title.folder,
        root: title.root_folder,
        episodes: new Map(episodes),
        versions: records.versionsOf(title.id),
      };
    }
    const d =
      kind === "movie"
        ? await tmdb.movie(tmdbId, run.signal)
        : await tmdb.series(tmdbId, run.signal);
    const facts: Facts = {
      titleId: null,
      tmdbId,
      tvdbId: null,
      name: d.title || d.originalTitle,
      year: d.year,
      runtime: d.runtime,
      originalLanguage: d.originalLanguage,
      folder: null,
      root: null,
      episodes: null,
      versions: [],
    };
    if (!("ratings" in d)) return facts;
    facts.tvdbId = await tvdbIdOf(tvdb, d, run.signal);
    if (!facts.tvdbId) return facts;
    try {
      const { episodes } = await tvdb.series(facts.tvdbId, run.signal);
      facts.episodes = new Map(
        oncePerPlace(episodes).map((e) => [
          `${e.season}:${e.number}`,
          { season: e.season, number: e.number, air: e.aired, name: e.name },
        ]),
      );
    } catch (error) {
      if (!(error instanceof MetadataError && error.code === "not_found"))
        throw error;
    }
    return facts;
  }

  /** The episodes TheTVDB lists that a parsed file name names, by number or air date. */
  function placesOf(facts: Facts, parsed: ParsedRelease): Place[] {
    const series = parsed.series;
    if (!series) return [];
    if (series.airDate) {
      const aired = [...facts.episodes!.values()].filter(
        (e) => e.air === series.airDate,
      );
      return aired.length === 1
        ? [{ season: aired[0]!.season, number: aired[0]!.number }]
        : [];
    }
    if (series.fullSeason) return [];
    return [...(series.episodes ?? [])]
      .sort((a, b) => a - b)
      .flatMap((number) =>
        facts.episodes!.has(`${series.season}:${number}`)
          ? [{ season: series.season, number }]
          : [],
      );
  }

  /** Every sidecar of a video, named after the video's new name. */
  function planSubtitles(
    video: string,
    newStem: string,
  ): PlanFile["subtitles"] {
    const dir = dirname(video);
    const prefix = `${stemOf(basename(video))}.`;
    const used = new Set<string>();
    let found;
    try {
      found = readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    // It comes first: of `film.mkv` and `film.mp4` each has the subtitles.
    const videos = [
      video,
      ...found
        .filter((d) => !d.isDirectory() && videoExts.has(extension(d.name)))
        .map((d) => join(dir, d.name)),
    ];
    return found
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .flatMap((d) => {
        const from = join(dir, d.name);
        const ext = extension(d.name);
        if (
          d.isDirectory() ||
          !subtitleExts.has(ext) ||
          videoOf(from, videos) !== video
        )
          return [];
        const { lang, forced, sdh } = subtitleOf(
          `${stemOf(d.name).slice(prefix.length) || "_"}${ext}`,
        );
        const target = dirname(newStem);
        try {
          const name = subtitleFileName(
            basename(newStem),
            lang,
            forced,
            sdh,
            ext,
            (n) =>
              used.has(n) ||
              (join(target, n) !== from && exists(join(target, n))),
          );
          used.add(name);
          return [{ from, to: join(target, name) }];
        } catch (error) {
          if (error instanceof NamingError) return [];
          throw error;
        }
      });
  }

  /** One video of a matched entry, or why the whole entry is skipped. `fixed` is the Profile a new Version has to have. */
  function planFile(
    kind: Kind,
    facts: Facts,
    named: NamedTitle,
    entry: Entry,
    probed: Probed,
    dir: string,
    fixed?: string,
  ): PlanFile | SkipReason {
    const { path, info } = probed;
    const releaseName = stemOf(basename(path));
    const rel = relative(entry.root, path);
    const resolution: Resolution = classOf(info) === "uhd" ? "uhd" : "hd";
    const read =
      parsePath(rel, kind) ??
      parse(releaseName, kind) ??
      unparsed(kind, releaseName);
    const places = kind === "series" ? placesOf(facts, read) : [];
    const file: PlanFile = {
      path,
      to: path,
      size: info.size,
      resolution,
      profileKey: null,
      score: 0,
      action: "create",
      heldScore: null,
      heldFiles: [],
      ticked: true,
      left: "unmatched",
      subtitles: [],
      episodes: places,
      releaseName,
      parsed: null,
      probe: null,
      misfit: false,
    };
    if (kind === "series" && !places.length) return file;

    let parsed = withProbedResolution(read, info, stemOf(rel));
    let episodeTitles: string[] | undefined;
    if (kind === "series") {
      parsed = {
        ...parsed,
        series: {
          ...parsed.series!,
          season: places[0]!.season,
          episodes: places.map((p) => p.number),
          fullSeason: false,
        },
      };
      episodeTitles = places.flatMap(
        (p) => facts.episodes!.get(`${p.season}:${p.number}`)!.name || [],
      );
    }

    // The Profile is the Version's own, else one is picked for the file.
    const version = facts.versions.find((v) => v.resolution === resolution);
    const key =
      version?.profile_key ?? fixed ?? profileFor(kind, resolution, info)?.key;
    const profile = key ? context.profile(key) : null;
    // Left where it is, so that the other resolution's files are still adopted.
    if (!key || !profile) return { ...file, left: "no_enabled_profile" };

    const title = {
      title: facts.name,
      year: facts.year,
      original_language: facts.originalLanguage,
    };
    const { verdict, languages } = score(
      title,
      profile,
      parsed,
      info,
      basename(path),
      episodeTitles,
    );
    const nameFacts: FileFacts = {
      release: parsed,
      probe: info,
      languages,
      primary: context.primaryCode(),
    };
    let to: string;
    try {
      const ext = extension(path);
      to =
        kind === "movie"
          ? join(dir, movieFileName(named, nameFacts, ext))
          : join(
              dir,
              seasonFolder(places[0]!.season),
              episodeFileName(
                named,
                {
                  season: places[0]!.season,
                  first: places[0]!.number,
                  last: places.at(-1)!.number,
                },
                nameFacts,
                ext,
              ),
            );
    } catch (error) {
      if (error instanceof NamingError) return "invalid";
      throw error;
    }

    Object.assign(file, {
      to,
      profileKey: key,
      score: verdict.score,
      left: null,
      parsed,
      probe: info,
      misfit: fitOf(profile, info, verdict, false).misfit,
    });
    if (version) {
      const held =
        kind === "movie"
          ? records.filesOfVersion(version.id)
          : places.flatMap((p) => {
              const cell = records.cell(
                version.id,
                facts.episodes!.get(`${p.season}:${p.number}`)!.id!,
              );
              return cell ? [cell.file] : [];
            });
      file.action = held.length ? "replace" : "fill";
      if (held.length) {
        const scores = held.flatMap((f) => (f.score === null ? [] : [f.score]));
        Object.assign(file, {
          ticked: false,
          heldScore: scores.length ? Math.max(...scores) : null,
          heldFiles: [...new Set(held.map((f) => f.id))],
        });
      }
    }
    if (to !== path && exists(to)) file.left = "path_occupied";
    file.subtitles = planSubtitles(path, stemOf(to));
    return file;
  }

  /**
   * Plans one entry, `force` being the TMDB id the admin chose. null when there is nothing to adopt and nothing to say
   * about it. Throws what stops a whole run: the providers, or a missing ffprobe.
   */
  async function plan(entry: Entry, force?: number): Promise<Planned | null> {
    const row: Planned = {
      status: "matched",
      ticked: true,
      kind: entry.kind,
      skipReason: null,
      entry: entry.path,
      entryRoot: entry.root,
      root: entry.root,
      match: null,
      candidates: [],
      files: [],
      probed: [],
      outcome: null,
      error: null,
      monitor: null,
    };
    const skip = (skipReason: SkipReason): Planned => ({
      ...row,
      status: "skipped",
      skipReason,
      ticked: false,
      files: [],
    });
    const found =
      byFolder.get(entry.path) ?? byFile.get(fileOf(entry.path) ?? "");
    const own = found?.kind === entry.kind ? found : undefined;

    const { videos, anyHeld } = findVideos(entry, held);
    if (!videos.length) return own || anyHeld ? null : skip("no_video");
    // The discs or parts of one Movie cannot be one file.
    if (entry.kind === "movie" && multiPart(videos)) return skip("invalid");
    run.working(entry.path, "probing", videos.length);
    const files = await probeAll(videos, entry.probed);
    if (!files.length) return skip("invalid");
    run.working(entry.path, "matching", null);

    let tmdbId: number | null = force ?? own?.tmdb_id ?? null;
    let source: Source = force ? "chosen" : "tag";
    tmdbId ??= await byTag(entry);
    if (!tmdbId) {
      const match =
        entry.kind === "movie"
          ? await byNameMovie(entry, files)
          : await byNameSeries(entry, files);
      if (!match.tmdbId)
        return {
          ...row,
          status: "needs_choice",
          ticked: false,
          candidates: match.candidates,
          probed: files,
        };
      tmdbId = match.tmdbId;
      source = "name";
    }

    let facts: Facts;
    try {
      facts = await factsOf(entry.kind, tmdbId);
    } catch (error) {
      if (!(error instanceof MetadataError && error.code === "not_found"))
        throw error;
      if (force) throw new NotSettleable();
      // A stale ID tag must not stop the whole scan.
      return { ...row, status: "needs_choice", ticked: false, probed: files };
    }
    if (entry.kind === "series" && (!facts.tvdbId || !facts.episodes))
      return skip("not_on_tvdb");
    const named: NamedTitle = {
      name: facts.name,
      year: facts.year,
      tmdbId,
      tvdbId: facts.tvdbId,
      originalLanguage: originalCode({
        original_language: facts.originalLanguage,
      }),
    };
    let folder: string;
    try {
      folder =
        facts.folder ??
        (entry.kind === "movie" ? movieFolder(named) : seriesFolder(named));
    } catch (error) {
      if (error instanceof NamingError) return skip("invalid");
      throw error;
    }

    // A file far shorter than the runtime is likely a wrong match; what the admin chose stands.
    const plausible =
      entry.kind === "movie" ? durationPlausible : episodePlausible;
    if (
      !force &&
      !files.every((f) => plausible(f.info.durationMs, facts.runtime))
    ) {
      const suggestion = {
        tmdbId,
        title: facts.name,
        year: facts.year,
        suggested: true,
        confident: true,
      };
      return {
        ...row,
        status: "needs_choice",
        ticked: false,
        candidates: [suggestion],
        probed: files,
      };
    }

    const match: Match = {
      tmdbId,
      tvdbId: facts.tvdbId,
      title: facts.name,
      year: facts.year,
      titleId: facts.titleId,
      source,
      folder,
    };
    row.match = match;
    row.root = facts.root ?? row.root;
    const dir = join(row.root, folder);
    for (const probed of files) {
      const planned = planFile(entry.kind, facts, named, entry, probed, dir);
      if (typeof planned === "string") return skip(planned);
      row.files.push(planned);
    }
    if (
      row.files.some((f) => f.left === "no_enabled_profile") &&
      row.files.every(
        (f) => f.left === "no_enabled_profile" || f.left === "unmatched",
      )
    )
      return skip("no_enabled_profile");
    // A Version has one Profile: where one of its files needs Any, which takes the others too, they all go under it.
    const any = new Map(
      row.files.flatMap((f) =>
        list.find((p) => p.key === f.profileKey)?.any
          ? [[f.resolution, f.profileKey!] as const]
          : [],
      ),
    );
    for (const [i, file] of row.files.entries()) {
      const key = any.get(file.resolution);
      if (!key || !file.profileKey || file.profileKey === key) continue;
      const planned = planFile(
        entry.kind,
        facts,
        named,
        entry,
        files[i]!,
        dir,
        key,
      );
      if (typeof planned === "string") return skip(planned);
      row.files[i] = planned;
    }
    return row;
  }

  return plan;
}

/**
 * Files for one Version of a Movie, or of one episode, go to the higher Score, then the larger size; the others stay
 * where they are as duplicates.
 */
export function settle(rows: Planned[]): void {
  const contenders: { row: Planned; file: PlanFile }[] = [];
  for (const row of rows) {
    if (row.status !== "matched" || !row.match || row.outcome) continue;
    for (const file of row.files) {
      if (file.left === "duplicate") file.left = null;
      if (!file.left) contenders.push({ row, file });
    }
  }
  contenders.sort(
    (a, b) =>
      b.file.score - a.file.score ||
      b.file.size - a.file.size ||
      (a.file.path < b.file.path ? -1 : 1),
  );
  const claimed = new Set<string>();
  for (const { row, file } of contenders) {
    const base = `${row.kind}:${row.match!.tmdbId}:${file.resolution}`;
    const claims =
      row.kind === "series"
        ? file.episodes.map((e) => `${base}:${e.season}:${e.number}`)
        : [base];
    if (claims.some((c) => claimed.has(c))) file.left = "duplicate";
    else for (const c of claims) claimed.add(c);
  }
}
