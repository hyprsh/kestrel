// Verifies a completed Grab with ffprobe and puts its files into the Title's folder under the fixed naming scheme. It
// never throws for what goes wrong with a download: that is either the Release's fault (rejected) or the environment's
// (stalled), and importing again is always safe.
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import type {
  EpisodeOutcome,
  ImportJob,
  ImportOutcome,
} from "../acquire/importing.ts";
import type { RejectionCode } from "../api/contract/imports.ts";
import { unlistedOf, wants } from "../library/rules.ts";
import type { TitleRecord, VersionRecord } from "../library/records.ts";
import {
  durationPlausible,
  episodePlausible,
  type Info,
  NotInstalled,
} from "../probe/probe.ts";
import { parse } from "../release/index.ts";
import type { ParsedRelease } from "../release/types.ts";
import { atCutoff, type Profile } from "../scoring/profile.ts";
import type { Context } from "./context.ts";
import {
  codeOfError,
  copySubtitles,
  exists,
  extension,
  place,
  removeWithSidecars,
  type Selection,
  selectFiles,
  stemOf,
} from "./files.ts";
import {
  fitOf,
  originalCode,
  replacesOriginal,
  score,
  takesClass,
} from "./fit.ts";
import { createRescorer } from "./rescore.ts";
import {
  episodeFileName,
  type FileFacts,
  movieFileName,
  movieFolder,
  type NamedTitle,
  seasonFolder,
  seriesFolder,
} from "./naming.ts";
import type { EpisodeOf, FileRecord, NewFile } from "./records.ts";

export type RejectReason = Exclude<
  RejectionCode,
  "unmonitored" | "unknown_episode"
>;
type Status = ImportOutcome["status"];

/** An ImportOutcome while it is put together. */
interface Result {
  status: Status;
  /** The rejection code or the stall's reason. */
  reason: string;
  paths: string[];
  inconclusive: boolean;
  episodes: EpisodeOutcome[];
  /** How many files in the library the Import replaced. */
  replaced: number;
}

export const stallReasons = {
  pathOccupied: "path occupied",
  noVideo: "no video file",
  noFfprobe: "ffprobe not installed",
  rootFolder: "root folder unavailable",
};

const result = (status: Status, fields: Partial<Result> = {}): Result => ({
  status,
  reason: "",
  paths: [],
  inconclusive: false,
  episodes: [],
  replaced: 0,
  ...fields,
});
const rejected = (reason: RejectReason) => result("rejected", { reason });
const stalled = (reason: string) => result("stalled", { reason });

/** An environment error as a reason a person can act on. */
export function stallReason(error: unknown): string {
  if (error instanceof NotInstalled) return stallReasons.noFfprobe;
  const code = codeOfError(error);
  if (code === "ENOSPC") return "disk full";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS")
    return "permission denied";
  if (code === "ENOENT") return "folder not found";
  return error instanceof Error ? error.message : String(error);
}

// Where the paths an Import replaces are written before the rows are swapped, so a rerun after a crash still deletes them.
const markerOf = (partial: string) => `${partial}.replaces`;

function writeReplaces(partial: string, paths: string[]): void {
  if (paths.length) writeFileSync(markerOf(partial), JSON.stringify(paths));
}

function settleReplaces(partial: string, keep: string): void {
  let paths: string[];
  try {
    paths = JSON.parse(readFileSync(markerOf(partial), "utf8")) as string[];
  } catch {
    return;
  }
  for (const path of paths) if (path !== keep) removeWithSidecars(path);
  rmSync(markerOf(partial), { force: true });
}

const drop = (partial: string) => {
  rmSync(partial, { force: true });
  rmSync(markerOf(partial), { force: true });
};

// It depends on the target only, so a rerun finds the staged file of a run that died.
const episodePartial = (grabId: number, target: string) =>
  join(
    dirname(target),
    `.kestrel-${grabId}-${createHash("sha1").update(target).digest("hex").slice(0, 12)}.partial`,
  );

export interface Run {
  /** Aborts at shutdown. */
  signal?: AbortSignal;
  /** Told how many downloaded files the Import is about to check. */
  checking?: (files: number) => void;
}

interface Target {
  job: ImportJob;
  run: Run;
  title: TitleRecord;
  version: VersionRecord;
  profile: Profile;
  named: NamedTitle;
  folder: string;
  /** The Primary and Original Language, whose subtitles are kept. */
  wanted: string[];
  cross: boolean;
}

/** Whether an episode's file needs no upgrade under the Profile. */
function reachedCutoff(profile: Profile, file: FileRecord): boolean {
  if (!file.parsed_release) return false;
  const { quality } = JSON.parse(file.parsed_release) as ParsedRelease;
  return atCutoff(profile, "series", quality.quality.name, file.score!);
}

export function createImporter(context: Context) {
  const { records, history } = context;
  const rescorer = createRescorer(context);
  const step = (name: "partial" | "committed") => context.step?.(name);

  async function stage(
    target: Target,
    video: string,
    to: string,
  ): Promise<void> {
    target.cross ||= (await place(video, to, context.link)).cross;
  }

  /** Warns that Imports into `root` are copied, not moved, and clears it at the next one that was not. */
  function noteCrossDevice(root: string, cross: boolean): void {
    const key = `exdev:${root}`;
    if (!cross) return context.health?.clear(key);
    context.health?.raise({
      key,
      kind: "exdev",
      severity: "warning",
      dismissible: true,
      message: `Imports into ${root} are copied, not moved: the download folder is on another filesystem. Put downloads and library under one mount to move or hardlink instead.`,
    });
  }

  const newFile = (
    target: Target,
    path: string,
    info: Info,
    parsed: ParsedRelease,
    points: number,
    original: boolean,
  ): NewFile => ({
    versionId: target.version.id,
    grabId: target.job.id,
    path,
    size: info.size,
    releaseName: target.job.releaseName,
    parsed,
    probe: info,
    score: points,
    original,
  });

  /** Completes an Import whose row an earlier run already wrote: the rename, the subtitles and the move's cleanup. */
  function finish(
    target: Target,
    file: FileRecord,
    partial: string,
    selection: Selection | null,
  ): Result {
    if (exists(partial)) renameSync(partial, file.path);
    settleReplaces(partial, file.path);
    if (selection) {
      copySubtitles(selection.subs, file.path, target.wanted);
      if (target.job.canRemove && selection.videos[0])
        rmSync(selection.videos[0], { force: true });
    }
    return result("imported", { paths: [file.path] });
  }

  async function probe(
    target: Target,
    video: string,
  ): Promise<Info | { stall: string } | null> {
    try {
      return await context.prober(video, target.run.signal);
    } catch (error) {
      if (error instanceof NotInstalled)
        return { stall: stallReasons.noFfprobe };
      if (target.run.signal?.aborted) return { stall: "interrupted" };
      return null;
    }
  }

  async function importMovie(target: Target): Promise<Result> {
    const { job, title, version, profile, folder } = target;
    const dir = join(title.root_folder, folder);
    const partial = join(dir, `.kestrel-${job.id}.partial`);
    const recorded = records.filesOfGrab(job.id, version.id)[0];

    let selection: Selection;
    try {
      selection = selectFiles(job.outputPath);
    } catch (error) {
      if (codeOfError(error) !== "ENOENT") throw error;
      // The job is gone. If an earlier run recorded the file, only the rename may be left.
      return recorded
        ? finish(target, recorded, partial, null)
        : stalled("download folder not found");
    }
    const video = selection.videos[0];
    target.run.checking?.(Math.max(selection.videos.length, 1));
    if (recorded && (exists(partial) || exists(recorded.path)))
      return finish(target, recorded, partial, selection);
    rmSync(partial, { force: true }); // a stale one from a run that died before the row

    if (selection.multiPart || (job.parsed.part ?? 0) > 0)
      return rejected("invalid");
    if (!video)
      return selection.archives
        ? rejected("incomplete_archive")
        : stalled(stallReasons.noVideo);

    const info = await probe(target, video);
    if (!info) return rejected("invalid");
    if ("stall" in info) return stalled(info.stall);
    if (!info.hasVideo) return rejected("invalid");
    if (!takesClass(profile, info)) return rejected("resolution");

    const { verdict, languages, inconclusive } = score(
      title,
      profile,
      job.parsed,
      info,
      basename(video),
    );
    // The resolution class passed above, so a misfit is in the wrong language.
    const fit = fitOf(profile, info, verdict, job.overridden);
    if (fit.misfit) return rejected("language");
    if (!durationPlausible(info.durationMs, title.runtime_minutes))
      return rejected("invalid");
    // A misfit or a reported file is replaced by any fitting Release, whatever its Score, and so is an Original by any
    // that is not one.
    const held = records.filesOfVersion(version.id).at(-1);
    if (
      held &&
      !held.misfit &&
      !records.reported(held.id) &&
      !replacesOriginal(!!held.original_only, verdict) &&
      held.score !== null &&
      verdict.score <= held.score
    ) {
      return rejected("not_upgrade");
    }

    const facts: FileFacts = {
      release: job.parsed,
      probe: info,
      languages,
      primary: context.primaryCode(),
    };
    const path = join(
      dir,
      movieFileName(target.named, facts, extension(video)),
    );
    if (exists(path) && held?.path !== path)
      return stalled(stallReasons.pathOccupied);

    mkdirSync(dir, { recursive: true });
    try {
      await stage(target, video, partial);
    } catch (error) {
      rmSync(partial, { force: true });
      throw error;
    }
    noteCrossDevice(title.root_folder, target.cross);
    step("partial");

    if (held && held.path !== path) writeReplaces(partial, [held.path]);
    let replaced: FileRecord[];
    try {
      replaced = records.replaceFile(
        title.id,
        folder,
        newFile(target, path, info, job.parsed, verdict.score, fit.original),
      );
    } catch (error) {
      drop(partial);
      throw error;
    }
    step("committed");
    renameSync(partial, path);
    for (const old of replaced)
      if (old.path !== path) removeWithSidecars(old.path);
    settleReplaces(partial, path);
    copySubtitles(selection.subs, path, target.wanted);
    if (job.canRemove) rmSync(video, { force: true });
    return result("imported", {
      paths: [path],
      inconclusive,
      replaced: replaced.length,
    });
  }

  // Series --------------------------------------------------------------------------------------------------------------

  interface Pack {
    target: Target;
    episodes: EpisodeOf[];
    selection: Selection;
    root: string;
    held: Set<string>;
    done: Map<string, FileRecord>;
    out: Result;
  }

  /** The season and numbers a downloaded file holds: what its own name says, else (for a lone video) the Release's. */
  function placesOf(
    pack: Pack,
    video: string,
  ): { season: number; numbers: number[] } | null {
    const read = (p: ParsedRelease | null) => {
      const series = p?.series;
      if (!series) return null;
      if (series.airDate) {
        const aired = pack.episodes.filter((e) => e.airDate === series.airDate);
        return aired.length === 1
          ? { season: aired[0]!.season, numbers: [aired[0]!.number] }
          : null;
      }
      if (series.fullSeason || !series.episodes?.length) return null;
      return {
        season: series.season,
        numbers: [...series.episodes].sort((a, b) => a - b),
      };
    };
    return (
      read(parse(stemOf(basename(video)), "series")) ??
      (pack.selection.videos.length === 1 ? read(pack.target.job.parsed) : null)
    );
  }

  /** The subtitles of a video: named after it, or in a folder named after it, or all of them when it is the only one. */
  function subtitlesOf({ selection }: Pack, video: string): Selection["subs"] {
    const stem = stemOf(basename(video)).toLowerCase();
    return selection.subs.filter(
      (sub) =>
        selection.videos.length === 1 ||
        basename(sub.path).toLowerCase().startsWith(stem) ||
        basename(dirname(sub.path)).toLowerCase() === stem,
    );
  }

  /** Adds a Placeholder Episode for each episode a file names that the Series has none for, when every one qualifies. */
  function addPlaceholders(
    pack: Pack,
    season: number,
    numbers: number[],
    file: string,
  ): void {
    const { title } = pack.target;
    const { numbers: missing, why } = unlistedOf(
      {
        mode: title.series_monitor!,
        specials: title.monitor_specials === 1,
        seasons: records
          .seasonsOf(title.id)
          .map((s) => ({ number: s.number, monitored: s.monitored === 1 })),
      },
      pack.episodes.map((e) => ({ ...e, placeholder: e.placeholder === 1 })),
      season,
      numbers,
      context.now(),
    );
    if (!missing.length || why !== "qualifies") return;
    const places = missing.map((number) => ({ season, number }));
    context.placeholders(title.id, places);
    pack.episodes = records.episodesOf(title.id);
    for (const { number } of places) {
      const code = `S${String(season).padStart(2, "0")}E${String(number).padStart(2, "0")}`;
      history.record({
        kind: "placeholder",
        titleId: title.id,
        episodeId: pack.episodes.find(
          (e) => e.season === season && e.number === number,
        )!.id,
        message: `Added a Placeholder Episode for ${code}`,
        reason: `${file} names ${code}, which TheTVDB does not list yet`,
        trigger: context.trigger("import"),
      });
    }
  }

  async function importEpisodeFile(pack: Pack, video: string): Promise<void> {
    const { target, out } = pack;
    const { job, title, version, profile } = target;
    const file = basename(video);
    const add = (
      episode: { id: number | null; season: number; number: number },
      status: Status,
      reason?: string,
      path?: string,
    ) =>
      out.episodes.push({
        episodeId: episode.id,
        season: episode.season,
        number: episode.number,
        status,
        reason,
        file,
        path,
      });

    const places = placesOf(pack, video);
    if (!places)
      return void add(
        { id: null, season: 0, number: 0 },
        "rejected",
        "unknown_episode" satisfies RejectionCode,
      );
    const { season, numbers } = places;
    addPlaceholders(pack, season, numbers, file);
    const named: EpisodeOf[] = [];
    for (const number of numbers) {
      const episode = pack.episodes.find(
        (e) => e.season === season && e.number === number,
      );
      if (episode) named.push(episode);
      else
        add(
          { id: null, season, number },
          "rejected",
          "unknown_episode" satisfies RejectionCode,
        );
    }
    const wanted = named.filter((e) => wants(e, version.resolution));
    for (const e of named)
      if (!wants(e, version.resolution))
        add(e, "rejected", "unmonitored" satisfies RejectionCode);
    if (!wanted.length) return;
    const rejectAll = (reason: RejectReason) =>
      wanted.forEach((e) => add(e, "rejected", reason));
    if ((job.parsed.part ?? 0) > 0) return rejectAll("invalid");

    const info = await probe(target, video);
    if (!info) return rejectAll("invalid");
    if ("stall" in info)
      return wanted.forEach((e) => add(e, "stalled", info.stall));
    if (!info.hasVideo) return rejectAll("invalid");
    if (!takesClass(profile, info)) return rejectAll("resolution");

    const series = {
      ...(job.parsed.series ?? {}),
      season,
      episodes: numbers,
      fullSeason: false,
      airDate: undefined,
    };
    const parsed: ParsedRelease = { ...job.parsed, series };
    const titles = named.flatMap((e) => (e.name ? [e.name] : []));
    const { verdict, languages, inconclusive } = score(
      title,
      profile,
      parsed,
      info,
      file,
      titles,
    );
    const fit = fitOf(profile, info, verdict, job.overridden);
    if (fit.misfit) return rejectAll("language");
    if (!episodePlausible(info.durationMs, title.runtime_minutes))
      return rejectAll("invalid");

    const facts: FileFacts = {
      release: parsed,
      probe: info,
      languages,
      primary: context.primaryCode(),
    };
    const name = episodeFileName(
      target.named,
      { season, first: numbers[0]!, last: numbers.at(-1)! },
      facts,
      extension(video),
    );
    const dir = join(pack.root, seasonFolder(season));
    const path = join(dir, name);
    const done = pack.done.get(path);
    if (done) return wanted.forEach((e) => add(e, "imported", undefined, path));
    // Only episodes with no file yet, a reported one, or one this beats, take the file. A file at its Cutoff is only
    // replaced by a Grab made for its episode, not by whatever else a pack brings.
    const take = wanted.filter((episode) => {
      const cell = records.cell(version.id, episode.id);
      const keeps =
        cell &&
        !cell.file.misfit &&
        !cell.reported &&
        !replacesOriginal(!!cell.file.original_only, verdict) &&
        cell.file.score !== null &&
        (verdict.score <= cell.file.score ||
          (!job.episodeIds.includes(episode.id) &&
            reachedCutoff(profile, cell.file)));
      if (keeps) add(episode, "rejected", "not_upgrade");
      return !keeps;
    });
    if (!take.length) return;
    if (exists(path) && !pack.held.has(path))
      return take.forEach((e) => add(e, "stalled", stallReasons.pathOccupied));

    const partial = episodePartial(job.id, path);
    const replaced: FileRecord[] = [];
    try {
      mkdirSync(dir, { recursive: true });
      rmSync(partial, { force: true });
      await stage(target, video, partial);
      step("partial");
      const ids = take.map((e) => e.id);
      // Named before the rows swap them, so a crash after the commit still deletes them.
      writeReplaces(
        partial,
        records
          .filesReplacedBy(version.id, ids)
          .flatMap((f) => (f.path === path ? [] : [f.path])),
      );
      try {
        replaced.push(
          ...records.replaceEpisodeFile(
            title.id,
            target.folder,
            newFile(target, path, info, parsed, verdict.score, fit.original),
            ids,
          ),
        );
      } catch (error) {
        drop(partial);
        throw error;
      }
      step("committed");
      renameSync(partial, path);
    } catch (error) {
      if (!records.filesOfGrab(job.id, version.id).some((f) => f.path === path))
        rmSync(partial, { force: true });
      return take.forEach((e) => add(e, "stalled", stallReason(error)));
    }
    for (const old of replaced)
      if (old.path !== path) removeWithSidecars(old.path);
    out.replaced += replaced.length;
    settleReplaces(partial, path);
    pack.held.add(path);
    copySubtitles(subtitlesOf(pack, video), path, target.wanted);
    if (job.canRemove) rmSync(video, { force: true });
    out.inconclusive ||= inconclusive;
    take.forEach((e) => add(e, "imported", undefined, path));
  }

  /** A single episode or a pack: each video is matched to its episodes and imported for those that want it. */
  async function importSeries(target: Target): Promise<Result> {
    const { job, title, version, folder } = target;
    // Files an earlier run committed: finish their rename.
    const recorded = records.filesOfGrab(job.id, version.id);
    for (const file of recorded) {
      const partial = episodePartial(job.id, file.path);
      if (exists(partial)) renameSync(partial, file.path);
      settleReplaces(partial, file.path);
    }
    let selection: Selection;
    try {
      selection = selectFiles(job.outputPath);
    } catch (error) {
      if (codeOfError(error) !== "ENOENT") throw error;
      return recorded[0]
        ? result("imported", { paths: recorded.map((f) => f.path) })
        : stalled("download folder not found");
    }
    // An earlier run may have taken every video away before its outcome was recorded.
    const earlier = recorded.map((f) => f.path);
    if (!selection.videos.length)
      return earlier.length
        ? result("imported", { paths: earlier })
        : selection.archives
          ? rejected("incomplete_archive")
          : stalled(stallReasons.noVideo);
    target.run.checking?.(selection.videos.length);

    const pack: Pack = {
      target,
      episodes: records.episodesOf(title.id),
      selection,
      root: join(title.root_folder, folder),
      held: new Set(records.filesOfVersion(version.id).map((f) => f.path)),
      done: new Map(recorded.map((f) => [f.path, f])),
      out: result("imported"),
    };
    for (const video of selection.videos) await importEpisodeFile(pack, video);
    noteCrossDevice(title.root_folder, target.cross);
    const out = summarize(pack.out);
    // What is left of a download an earlier run took files from is not why the Release should be rejected.
    return out.status === "rejected" && earlier.length
      ? { ...out, status: "imported", reason: "", paths: earlier }
      : out;
  }

  // Both ----------------------------------------------------------------------------------------------------------------

  async function importOne(job: ImportJob, run: Run): Promise<Result> {
    try {
      const title = records.title(job.titleId);
      const version = records.version(job.versionId);
      if (!title || !version) return stalled("the Version no longer exists");
      const profile = context.profile(version.profile_key);
      if (!profile)
        return stalled("the Version's Profile has no TRaSH profile");
      const named: NamedTitle = {
        name: title.title || title.original_title,
        year: title.year,
        tmdbId: title.tmdb_id,
        tvdbId: title.tvdb_id,
        originalLanguage: originalCode(title),
      };
      const folder =
        title.folder ??
        (title.kind === "movie" ? movieFolder(named) : seriesFolder(named));
      if (!context.rootUsable(title.root_folder))
        return stalled(stallReasons.rootFolder);
      const wanted = [context.primaryCode(), named.originalLanguage].filter(
        Boolean,
      );
      const target: Target = {
        job,
        run,
        title,
        version,
        profile,
        named,
        folder,
        wanted,
        cross: false,
      };
      const done = await (title.kind === "movie"
        ? importMovie(target)
        : importSeries(target));
      // The probe and the copy take a while: what changed under them judges the new files too.
      const held = records.version(version.id);
      if (held && !Bun.deepEquals(context.profile(held.profile_key), profile))
        rescorer.version(
          title.id,
          version.id,
          "the Profile changed while the Import ran",
        );
      if (done.status === "imported")
        context.folderChanged?.(join(title.root_folder, folder));
      return done;
    } catch (error) {
      console.warn(`importing ${job.releaseName} failed:`, error);
      return stalled(stallReason(error));
    }
  }

  /** One Import of a Title at a time, and none while its files are renamed, moved or deleted. */
  function importJob(job: ImportJob, run: Run = {}): Promise<ImportOutcome> {
    return context
      .locked(job.titleId, async () => importOne(job, run), true)
      .catch((error) => stalled(stallReason(error))); // Its files are half way to the trash
  }

  return { import: importJob };
}

/**
 * The per-episode results as the Grab's: stalled if the environment stopped anything, else imported if anything was,
 * else rejected with the reason of the first file that was not simply unwanted.
 */
function summarize(out: Result): Result {
  const unwanted = (e: EpisodeOutcome) =>
    e.reason === "not_upgrade" || e.reason === "unmonitored";
  const stall = out.episodes.find((e) => e.status === "stalled");
  const paths = [
    ...new Set(
      out.episodes.flatMap((e) =>
        e.status === "imported" && e.path ? [e.path] : [],
      ),
    ),
  ];
  if (stall) return { ...out, paths, status: "stalled", reason: stall.reason! };
  if (paths.length) return { ...out, paths };
  const refused = out.episodes.filter((e) => e.status === "rejected");
  const why =
    (refused.find((e) => !unwanted(e)) ?? refused[0])?.reason ?? "invalid";
  return {
    ...out,
    status: "rejected",
    reason:
      why === "unmonitored" || why === "unknown_episode" ? "not_upgrade" : why,
  };
}
