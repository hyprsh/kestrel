import type * as contract from "../api/contract/library.ts";
import type { Infer } from "../api/contract/schema.ts";
import { conflict, invalidFields, notFound } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import { type History, resolutionName } from "../history/history.ts";
import { factsOf } from "../imports/facts.ts";
import { type Trigger, triggerNow } from "../history/trigger.ts";
import { certificationFor } from "../metadata/release-dates.ts";
import type { LocalisedEpisode, TvdbSeries } from "../metadata/tvdb.ts";
import {
  type AudienceRating,
  type Kind,
  type MovieDetails,
  type ReleaseDate,
  releaseType,
  type SeriesDetails,
  titleIn,
} from "../metadata/types.ts";
import type { Profiles, Resolution } from "../profiles/service.ts";
import { type CutoffState, cutoffState } from "../scoring/profile.ts";
import { nextSearch } from "./due.ts";
import {
  coverageOf,
  dayOf,
  episodeTotals,
  isLongMissing,
  monitors,
  oncePerPlace,
  releasedOf,
  seriesState,
  type SeriesMonitor,
  stateAt,
  type Unit,
  type VersionState,
} from "./rules.ts";
import {
  clockOf,
  type EpisodeRecord,
  episodeColumns,
  episodeUnit,
  group,
  holdings,
  movieReleased,
  movieUnit,
  type TitleRecord,
  type VersionRecord,
} from "./records.ts";

export type TitleRow = Infer<typeof contract.titleRow>;
export type TitleDetail = Infer<typeof contract.titleDetail>;
export type EpisodeView = Infer<typeof contract.episode>;
export type VersionDetail = Infer<typeof contract.versionDetail>;

export const resolutions = ["hd", "uhd"] as const;

/** What the household chose for a new Title: the Profile of each Version and where it goes. */
export interface Choices {
  versions: Partial<Record<Resolution, string | null>>;
  rootFolder: string;
}

export interface MovieToAdd extends Choices {
  details: MovieDetails;
  /** Set for a Movie taken over with its files, which the Log records as an Adoption. */
  adopted?: { monitored: boolean };
}

export interface SeriesToAdd extends Choices {
  tmdb: SeriesDetails;
  tvdb: Omit<TvdbSeries, "episodes"> & { episodes: LocalisedEpisode[] };
  monitor: SeriesMonitor;
  /** When given, the seasons monitored now, and `monitor` only decides those not yet airing. */
  seasons?: number[];
  /** As for a Movie. */
  adopted?: boolean;
}

export interface EpisodeChange {
  monitored?: boolean;
  uhd?: boolean;
}

/** How long an adopted Version waits for its first Upgrade search: adopted files are the baseline. */
const upgradeAfterAdoptionMs = 30 * 24 * 3_600_000;

export interface Filter {
  kind?: Kind;
  /** Matched against titles and aliases, ignoring case. */
  text?: string;
  wanted?: boolean;
  longMissing?: boolean;
  /** Wanted longest first, those not Wanted last, instead of the newest added first. */
  byWantedSince?: boolean;
}

export interface TitlePatch {
  monitored?: boolean;
  series_monitor?: SeriesMonitor;
  monitor_new_seasons?: boolean;
  monitor_specials?: boolean;
  uhd_new_episodes?: boolean;
  metadata_frozen?: boolean;
}

const typeNames = Object.fromEntries(
  Object.entries(releaseType).map(([name, type]) => [
    type,
    name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`),
  ]),
) as Record<
  number,
  Infer<typeof contract.titleDetail>["release_dates"][number]["type"]
>;

export const tmdbPage = (kind: Kind, tmdbId: number) =>
  `https://www.themoviedb.org/${kind === "series" ? "tv" : "movie"}/${tmdbId}`;

/** TMDB's audience rating, when anyone has voted. */
export function ratingsOf(
  kind: Kind,
  tmdbId: number | null,
  { average, votes }: AudienceRating,
) {
  return votes > 0 && tmdbId
    ? [
        {
          source: "tmdb" as const,
          value: average,
          scale: 10,
          votes,
          url: tmdbPage(kind, tmdbId),
        },
      ]
    : [];
}

const iso = (at: number) => new Date(at).toISOString();
const isoOrNull = (at: number | null | undefined) =>
  at == null ? null : iso(at);
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const onOff = (on: boolean) => (on ? "monitored" : "unmonitored");
const label = (kind: Kind, name: string) =>
  `${kind === "series" ? "Series" : "Movie"} "${name}"`;

/** Why a change happened, worded from who or what started it. */
function why(
  what: string,
  trigger: Trigger | undefined = triggerNow(),
): string {
  if (!trigger || trigger.kind === "person" || trigger.kind === "api_key")
    return `chosen by hand: ${what}`;
  return `${trigger.kind}: ${trigger.via ?? trigger.kind}, ${what}`;
}

/** What a file's standing to the Cutoff is judged by, read with `judgedColumns` from `files f`. */
interface JudgedFile {
  id: number;
  score: number | null;
  original_only: number;
  quality: string | null;
}
const judgedColumns =
  "f.id, f.score, f.original_only, json_extract(f.parsed_release, '$.quality.quality.name') AS quality";

interface StoredFile extends JudgedFile {
  release_name: string;
  parsed_release: string | null;
  probe: string | null;
}

export interface LibraryDeps {
  store: Store;
  history: History;
  profiles: Profiles;
  /** Told when a Version moved to another Profile, so that its files are re-scored. */
  switched?: (titleId: number, versionId: number, profile: string) => void;
  /** Who asked for a Title, and the open Reports on its files: what the Requests and Reports modules hold. */
  requestsOf?: (titleId: number) => TitleDetail["requests"];
  reportsOf?: (titleId: number) => VersionDetail["reports"];
  /** The Custom Formats a Title's files match, by file id. */
  formats?: (titleId: number) => Map<number, { name: string; score: number }[]>;
  now?: () => number;
}

/** The Titles Kestrel keeps: their metadata, their HD and UHD Versions, and what is monitored. */
export function createLibrary({
  store: { db },
  history,
  profiles,
  switched,
  formats,
  requestsOf,
  reportsOf,
  now = Date.now,
}: LibraryDeps) {
  const all = <T>(sql: string, ...args: (string | number | null)[]) =>
    db.query<T, (string | number | null)[]>(sql).all(...args);
  const one = <T>(sql: string, ...args: (string | number | null)[]) =>
    db.query<T, (string | number | null)[]>(sql).get(...args);
  const run = (sql: string, ...args: (string | number | null)[]) =>
    db.query(sql).run(...args);

  function title(id: number): TitleRecord {
    const found = one<TitleRecord>("SELECT * FROM titles WHERE id = ?", id);
    if (!found) throw notFound("no such Title");
    return found;
  }

  function series(id: number): TitleRecord {
    const found = title(id);
    if (found.kind !== "series")
      throw invalidFields([
        {
          field: "title",
          code: "invalid",
          message: "Only a Series has seasons, episodes and a monitoring mode",
        },
      ]);
    return found;
  }

  const versionsOf = (id: number) =>
    all<VersionRecord>(
      "SELECT * FROM versions WHERE title_id = ? ORDER BY resolution = 'uhd'",
      id,
    );
  const episodesOf = (id: number) =>
    all<EpisodeRecord>(
      `SELECT ${episodeColumns} FROM episodes WHERE title_id = ? ORDER BY season, number`,
      id,
    );
  const datesOf = (id: number) =>
    all<ReleaseDate>(
      "SELECT country, type, date, certification FROM title_release_dates WHERE title_id = ? ORDER BY date, country, type",
      id,
    );

  const titleMonitored = (t: TitleRecord, anyMonitored: boolean) =>
    t.kind === "series"
      ? t.series_monitor !== "none" || anyMonitored
      : t.monitored === 1;

  /** The Versions, and their episodes, that an active Grab is fetching. */
  function grabbed(titleId?: number): {
    versions: Set<number>;
    episodes: Set<string>;
  } {
    const found = all<{ version_id: number; episode_id: number | null }>(
      `SELECT g.version_id, ge.episode_id FROM grabs g LEFT JOIN grab_episodes ge ON ge.grab_id = g.id
       WHERE g.version_id IS NOT NULL AND g.state NOT IN ('imported', 'failed') AND (?1 IS NULL OR g.title_id = ?1)`,
      titleId ?? null,
    );
    return {
      versions: new Set(found.map((g) => g.version_id)),
      episodes: new Set(found.map((g) => `${g.version_id}:${g.episode_id}`)),
    };
  }

  /** The rows of `search_state` by Version, of one Title or of all. */
  const searchStates = (titleId?: number) =>
    group(
      all<{
        version_id: number;
        season: number | null;
        next_missing_at: number | null;
        last_missing_at: number | null;
        last_upgrade_at: number | null;
      }>(
        `SELECT version_id, season, next_missing_at, last_missing_at, last_upgrade_at FROM search_state${titleId === undefined ? "" : " WHERE version_id IN (SELECT id FROM versions WHERE title_id = ?)"}`,
        ...(titleId === undefined ? [] : [titleId]),
      ),
      (s) => s.version_id,
    );

  /**
   * Says where the file a Version holds for a Unit stands to its Profile's Cutoff, as an Upgrade search would find it.
   * The Profiles and the open Reports are read once.
   */
  function cutoffs() {
    const resolved = new Map(
      profiles.list().flatMap((p) => {
        const profile = profiles.resolve(p);
        return profile ? [[p.key, profile] as const] : [];
      }),
    );
    const reported = new Set(
      all<{ file_id: number; episode_id: number | null }>(
        "SELECT u.file_id, u.episode_id FROM report_units u JOIN reports r ON r.id = u.report_id WHERE r.status = 'open' AND u.file_id IS NOT NULL",
      ).map((u) => `${u.file_id}:${u.episode_id}`),
    );
    return (
      kind: Kind,
      v: VersionRecord,
      unit: Unit,
      file: JudgedFile | undefined,
      episodeId: number | null = null,
    ): CutoffState | null => {
      const profile = resolved.get(v.profile_key);
      // No Upgrade search is made for what is not monitored, nor for a Special.
      if (!profile || !file || !unit.hasFile || !unit.monitored || unit.special)
        return null;
      return cutoffState(profile, kind, {
        score: file.score,
        original:
          file.original_only === 1 || reported.has(`${file.id}:${episodeId}`),
        quality: file.quality ?? "",
      });
    };
  }

  /** Where a Series Version's files stand together: below the Cutoff while any of them is. */
  function seriesCutoff(
    cutoffOf: ReturnType<typeof cutoffs>,
    v: VersionRecord,
    episodes: EpisodeRecord[],
    units: Unit[],
    held: ReadonlyMap<string, number>,
    files: ReadonlyMap<number, JudgedFile>,
  ): CutoffState | null {
    let out: CutoffState | null = null;
    for (const [i, { id }] of episodes.entries()) {
      const file = files.get(held.get(`${v.id}:${id}`)!);
      const state = cutoffOf("series", v, units[i]!, file, id);
      if (state === "below") return state;
      out ??= state;
    }
    return out;
  }

  /** What the last searches of a Title's Versions found, by `version` or `version:episode`. */
  function lastSearches(
    titleId: number,
  ): Map<string, VersionDetail["last_search"]> {
    const found = all<{
      version_id: number;
      episode_id: number | null;
      at: number;
      releases: number;
      outcome: NonNullable<VersionDetail["last_search"]>["outcome"];
      reasons: string;
      upgrade: number;
    }>(
      "SELECT s.* FROM searches s JOIN versions v ON v.id = s.version_id WHERE v.title_id = ?",
      titleId,
    );
    return new Map(
      found.map((r) => [
        r.episode_id === null
          ? `${r.version_id}`
          : `${r.version_id}:${r.episode_id}`,
        {
          at: iso(r.at),
          releases: r.releases,
          outcome: r.outcome,
          reasons: (
            JSON.parse(r.reasons) as {
              code: string;
              detail?: string;
              count: number;
            }[]
          ).map((x) => ({
            code: x.code,
            detail: x.detail ?? null,
            count: x.count,
          })),
          upgrade: r.upgrade === 1,
        },
      ]),
    );
  }

  /** The rows of GET /titles, read in one go rather than per Title. */
  function rows(filter: Filter): TitleRow[] {
    const at = now();
    const text = filter.text?.toLowerCase();
    let titles = all<TitleRecord>(
      "SELECT * FROM titles ORDER BY added_at DESC, id DESC",
    );
    if (filter.kind) titles = titles.filter((t) => t.kind === filter.kind);
    if (text) {
      const aliased = new Set(
        all<{ title_id: number; alias: string }>(
          "SELECT title_id, alias FROM title_aliases",
        ).flatMap((a) =>
          a.alias.toLowerCase().includes(text) ? [a.title_id] : [],
        ),
      );
      titles = titles.filter(
        (t) =>
          aliased.has(t.id) ||
          [t.title, t.primary_title, t.original_title].some((name) =>
            name.toLowerCase().includes(text),
          ),
      );
    }

    const versions = group(
      all<VersionRecord>("SELECT * FROM versions"),
      (v) => v.title_id,
    );
    const episodes = group(
      all<EpisodeRecord>(
        `SELECT ${episodeColumns} FROM episodes ORDER BY title_id, season, number`,
      ),
      (e) => e.titleId,
    );
    const dates = group(
      all<ReleaseDate & { title_id: number }>(
        "SELECT title_id, country, type, date, certification FROM title_release_dates",
      ),
      (d) => d.title_id,
    );
    const files = all<
      JudgedFile & { version_id: number; size: number; misfit: number }
    >(
      `SELECT ${judgedColumns}, f.version_id, f.size, f.misfit FROM files f ORDER BY f.id`,
    );
    const filesById = new Map(files.map((f) => [f.id, f]));
    const sizes = new Map<number, number>();
    const fitting = new Map<number, JudgedFile>();
    for (const f of files) {
      sizes.set(f.version_id, (sizes.get(f.version_id) ?? 0) + f.size);
      if (!f.misfit) fitting.set(f.version_id, f);
    }
    const searches = searchStates();
    const cutoffOf = cutoffs();
    const { held, filed } = holdings(db);
    const fetching = grabbed();

    const out: (TitleRow & { since: number | null })[] = [];
    for (const t of titles) {
      const eps = episodes.get(t.id) ?? [];
      const released =
        t.kind === "series" ? releasedOf(eps, filed, clockOf(t)) : null;
      const out1: TitleRow["versions"] = { hd: null, uhd: null };
      const wantedEpisodes = new Map<number, boolean>(); // Long Missing in any Version
      let size = 0;
      let searchedAt: number | null = null;
      let since: number | null = null;
      for (const v of versions.get(t.id) ?? []) {
        size += sizes.get(v.id) ?? 0;
        const states = searches.get(v.id) ?? [];
        for (const s of states)
          for (const last of [s.last_missing_at, s.last_upgrade_at])
            if (last) searchedAt = Math.max(searchedAt ?? last, last);
        let next: number | null = null;
        let cutoff: CutoffState | null = null;
        let state: { state: VersionState; since: number | null };
        let long: boolean;
        let totals: { have: number; aired: number } | null = null;
        if (released) {
          const units = eps.map((e) => ({
            ...episodeUnit(e, v, released, held),
            season: e.season,
            grabbing: fetching.episodes.has(`${v.id}:${e.id}`),
          }));
          state = seriesState(units, at);
          next = nextSearch(states, units, at);
          if (state.state === "filled")
            cutoff = seriesCutoff(cutoffOf, v, eps, units, held, filesById);
          long = units.some((u) => isLongMissing(u, at));
          totals = episodeTotals(units, at);
          units.forEach((u, i) => {
            if (stateAt(u, at).state === "wanted")
              wantedEpisodes.set(
                eps[i]!.id,
                wantedEpisodes.get(eps[i]!.id) || isLongMissing(u, at),
              );
          });
        } else {
          const unit = movieUnit(
            t,
            v,
            fitting.has(v.id),
            movieReleased(
              dates.get(t.id) ?? [],
              profiles.region().release_date_country,
              t.release_seen_at,
            ),
          );
          state = stateAt(unit, at);
          cutoff = cutoffOf(t.kind, v, unit, fitting.get(v.id));
          long = isLongMissing(unit, at);
          if (state.state === "wanted" && fetching.versions.has(v.id)) {
            state = { state: "downloading", since: null };
            long = false;
          }
          if (state.state === "wanted")
            next = nextSearch(states, [{ ...unit, season: null }], at);
        }
        if (state.since !== null)
          since = Math.min(since ?? state.since, state.since);
        out1[v.resolution] = {
          id: v.id,
          profile_key: v.profile_key,
          state: state.state,
          long_missing: long,
          wanted_since: isoOrNull(state.since),
          next_search_at: isoOrNull(next),
          cutoff,
          episodes_have: totals?.have ?? null,
          episodes_aired: totals?.aired ?? null,
        };
      }
      const shown = [out1.hd, out1.uhd];
      if (filter.wanted && !shown.some((v) => v?.state === "wanted")) continue;
      if (filter.longMissing && !shown.some((v) => v?.long_missing)) continue;
      out.push({
        id: t.id,
        kind: t.kind,
        title: t.title,
        primary_title: t.primary_title,
        year: t.year,
        has_poster: !!t.poster_path,
        monitored: titleMonitored(
          t,
          eps.some((e) => e.monitored === 1),
        ),
        added_at: iso(t.added_at),
        size,
        searched_at: isoOrNull(searchedAt),
        wanted_since: isoOrNull(since),
        wanted_episodes:
          t.kind === "series"
            ? {
                wanted: wantedEpisodes.size,
                long_missing: [...wantedEpisodes.values()].filter(Boolean)
                  .length,
                seasons: [
                  ...new Set(
                    eps
                      .filter((e) => wantedEpisodes.has(e.id))
                      .map((e) => e.season),
                  ),
                ],
              }
            : null,
        versions: out1,
        since,
      });
    }
    if (filter.byWantedSince)
      out.sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || 0);
    return out.map(({ since: _, ...row }) => row);
  }

  function detail(id: number): TitleDetail {
    const at = now();
    const t = title(id);
    const dates = datesOf(id);
    const versions = versionsOf(id);
    const eps = t.kind === "series" ? episodesOf(id) : [];
    const { held, filed } = holdings(db, { titleId: id });
    const released = releasedOf(eps, filed, clockOf(t));
    const fetching = grabbed(id);
    const searched = lastSearches(id);
    const matched = formats?.(id);
    const files = all<
      StoredFile & {
        version_id: number;
        path: string;
        size: number;
        imported_at: number;
        misfit: number;
      }
    >(
      `SELECT ${judgedColumns}, f.version_id, f.path, f.size, f.release_name, f.parsed_release, f.probe, f.imported_at, f.misfit FROM files f JOIN versions v ON v.id = f.version_id WHERE v.title_id = ? ORDER BY f.id`,
      id,
    );
    const filesById = new Map(files.map((f) => [f.id, f]));
    const movieRelease =
      t.kind === "movie"
        ? movieReleased(
            dates,
            profiles.region().release_date_country,
            t.release_seen_at,
          )
        : null;
    const reports = reportsOf?.(id) ?? [];
    const searches = searchStates(id);
    const cutoffOf = cutoffs();
    const out: TitleDetail["versions"] = { hd: null, uhd: null };
    for (const v of versions) {
      const own = files.filter((f) => f.version_id === v.id);
      let state: { state: VersionState; since: number | null };
      let long: boolean;
      const states = searches.get(v.id) ?? [];
      let next: number | null = null;
      let cutoff: CutoffState | null = null;
      let coverage: VersionDetail["coverage"] = null;
      let file: VersionDetail["file"] = null;
      if (t.kind === "series") {
        const units = eps.map((e) => ({
          ...episodeUnit(e, v, released, held),
          season: e.season,
          grabbing: fetching.episodes.has(`${v.id}:${e.id}`),
        }));
        state = seriesState(units, at);
        next = nextSearch(states, units, at);
        if (state.state === "filled")
          cutoff = seriesCutoff(cutoffOf, v, eps, units, held, filesById);
        long = units.some((u) => isLongMissing(u, at));
        coverage = coverageOf(
          units,
          own.reduce((sum, f) => sum + f.size, 0),
          at,
        );
      } else {
        const last = own.at(-1);
        const unit = movieUnit(t, v, !!last && !last.misfit, movieRelease);
        state = stateAt(unit, at);
        cutoff = cutoffOf(t.kind, v, unit, last);
        long = isLongMissing(unit, at);
        if (state.state === "wanted" && fetching.versions.has(v.id)) {
          state = { state: "downloading", since: null };
          long = false;
        }
        if (state.state === "wanted")
          next = nextSearch(states, [{ ...unit, season: null }], at);
        if (last) {
          const { path, size, release_name, score } = last;
          file = {
            path,
            size,
            release_name,
            score,
            imported_at: iso(last.imported_at),
            misfit: last.misfit === 1,
            ...factsOf(last),
            custom_formats: matched?.get(last.id) ?? [],
          };
        }
      }
      out[v.resolution] = {
        id: v.id,
        reports: reports.filter((r) => r.version_id === v.id),
        profile_key: v.profile_key,
        state: state.state,
        long_missing: long,
        wanted_since: isoOrNull(state.since),
        next_search_at: isoOrNull(next),
        cutoff,
        added_at: iso(v.added_at),
        file,
        coverage,
        last_search: searched.get(`${v.id}`) ?? null,
      };
    }
    const isSeries = t.kind === "series";
    return {
      id: t.id,
      requests: requestsOf?.(id) ?? [],
      kind: t.kind,
      tmdb_id: t.tmdb_id,
      tvdb_id: t.tvdb_id,
      imdb_id: t.imdb_id,
      title: t.title,
      original_title: t.original_title,
      primary_title: t.primary_title,
      year: t.year,
      original_language: t.original_language,
      overview: t.overview,
      runtime_minutes: t.runtime_minutes,
      has_poster: !!t.poster_path,
      monitored: titleMonitored(
        t,
        eps.some((e) => e.monitored === 1),
      ),
      metadata_frozen: t.metadata_frozen === 1,
      root_folder: t.root_folder,
      folder: t.folder,
      added_at: iso(t.added_at),
      refreshed_at: iso(t.refreshed_at),
      series_status: isSeries ? t.tvdb_status : null,
      certification:
        certificationFor(dates, profiles.region().release_date_country)
          ?.certification ?? null,
      series_monitor: t.series_monitor,
      monitor_new_seasons: isSeries ? t.monitor_new_seasons === 1 : null,
      monitor_specials: isSeries ? t.monitor_specials === 1 : null,
      uhd_new_episodes: isSeries ? t.uhd_new_episodes === 1 : null,
      seasons: all<{ number: number; monitored: number }>(
        "SELECT number, monitored FROM seasons WHERE title_id = ? ORDER BY number",
        id,
      ).map((s) => ({
        number: s.number,
        monitored: s.monitored === 1,
        uhd: eps.some(
          (e) => e.season === s.number && e.uhd === 1 && e.dropped !== "uhd",
        ),
      })),
      release_dates: dates.map((d) => ({
        country: d.country,
        type: typeNames[d.type]!,
        date: d.date,
        certification: d.certification || null,
      })),
      ratings: ratingsOf(t.kind, t.tmdb_id, {
        average: t.tmdb_vote_average ?? 0,
        votes: t.tmdb_vote_count ?? 0,
      }),
      versions: out,
    };
  }

  function episodes(id: number): EpisodeView[] {
    const t = title(id);
    if (t.kind !== "series") throw notFound("a Movie has no episodes");
    const at = now();
    const versions = versionsOf(id);
    const eps = episodesOf(id);
    const { held, filed } = holdings(db, { titleId: id });
    const released = releasedOf(eps, filed, clockOf(t));
    const fetching = grabbed(id);
    const searched = lastSearches(id);
    const cutoffOf = cutoffs();
    // A file holding several episodes is shared by their cells.
    const order = new Map(eps.map((e, i) => [e.id, i]));
    const files = new Map<
      string,
      NonNullable<NonNullable<EpisodeView["versions"]["hd"]>["file"]> & {
        score: number | null;
      }
    >();
    const shared = new Map<
      number,
      NonNullable<typeof files extends Map<string, infer F> ? F : never>
    >();
    const judged = new Map<number, JudgedFile>();
    const matched = formats?.(id);
    for (const r of all<
      StoredFile & {
        version_id: number;
        episode_id: number;
        path: string;
        size: number;
        imported_at: number;
      }
    >(
      `SELECT ${judgedColumns}, fe.version_id, fe.episode_id, f.path, f.size, f.release_name, f.parsed_release, f.probe, f.imported_at
       FROM file_episodes fe JOIN files f ON f.id = fe.file_id JOIN versions v ON v.id = f.version_id WHERE v.title_id = ?`,
      id,
    )) {
      let file = shared.get(r.id);
      if (!file) {
        file = {
          id: r.id,
          path: r.path,
          size: r.size,
          release_name: r.release_name,
          score: r.score,
          imported_at: iso(r.imported_at),
          episode_ids: [],
          ...factsOf(r),
          custom_formats: matched?.get(r.id) ?? [],
        };
        shared.set(r.id, file);
        judged.set(r.id, r);
      }
      file.episode_ids.push(r.episode_id);
      files.set(`${r.version_id}:${r.episode_id}`, file);
    }
    for (const file of shared.values())
      file.episode_ids.sort((a, b) => order.get(a)! - order.get(b)!);

    return eps.map((e) => {
      const cells: EpisodeView["versions"] = { hd: null, uhd: null };
      for (const v of versions) {
        const unit = episodeUnit(e, v, released, held);
        let { state } = stateAt(unit, at);
        const downloading =
          state === "wanted" && fetching.episodes.has(`${v.id}:${e.id}`);
        if (downloading) state = "downloading";
        const found = files.get(`${v.id}:${e.id}`);
        let file = null;
        if (found) {
          const { score: _, ...held } = found;
          file = held;
        }
        cells[v.resolution] = {
          state,
          score: unit.hasFile ? (found?.score ?? null) : null,
          cutoff: cutoffOf(t.kind, v, unit, judged.get(found?.id ?? 0), e.id),
          long_missing: !downloading && isLongMissing(unit, at),
          file,
          last_search: searched.get(`${v.id}:${e.id}`) ?? null,
        };
      }
      return {
        id: e.id,
        season: e.season,
        number: e.number,
        name: e.name,
        primary_name: e.primaryName || e.name,
        air_date: e.airDate,
        monitored: e.monitored === 1,
        uhd: e.uhd === 1 && e.dropped !== "uhd",
        placeholder: e.placeholderAt !== null,
        versions: cells,
      };
    });
  }

  /** The Profiles asked for, each checked: a new Title keeps at least one Version. */
  function checkVersions(
    kind: Kind,
    versions: Choices["versions"],
  ): [Resolution, string][] {
    const chosen = resolutions.flatMap((r): [Resolution, string][] =>
      versions[r] ? [[r, versions[r]]] : [],
    );
    if (!chosen.length)
      throw invalidFields([
        {
          field: "versions",
          code: "required",
          message: "Keep it in HD, in UHD or both",
        },
      ]);
    for (const [resolution, key] of chosen)
      profiles.pick(key, kind, resolution, `versions.${resolution}`);
    return chosen;
  }

  function addSearchState(
    versionId: number,
    season: number | null,
    at: number,
    fresh = true,
    upgradeAt = at,
  ): void {
    run(
      "INSERT INTO search_state (version_id, season, next_missing_at, next_upgrade_at, fresh) VALUES (?, ?, ?, ?, ?)",
      versionId,
      season,
      at,
      upgradeAt,
      fresh ? 1 : 0,
    );
  }

  /**
   * A Wanted Version, due a search now: a Series' for every season but Specials, which are never searched on their own.
   * An adopted one joins the rolling sweep instead of a search on add.
   */
  function insertVersion(
    titleId: number,
    kind: Kind,
    resolution: Resolution,
    profile: string,
    adopted = false,
  ): number {
    const at = now();
    const id = Number(
      run(
        "INSERT INTO versions (title_id, resolution, profile_key, added_at) VALUES (?, ?, ?, ?)",
        titleId,
        resolution,
        profile,
        at,
      ).lastInsertRowid,
    );
    const seasons =
      kind === "movie"
        ? [null]
        : all<{ number: number }>(
            "SELECT number FROM seasons WHERE title_id = ? AND number > 0",
            titleId,
          ).map((s) => s.number);
    for (const season of seasons)
      addSearchState(
        id,
        season,
        at,
        !adopted,
        adopted ? at + upgradeAfterAdoptionMs : at,
      );
    // A UHD Version that is asked for wants everything monitored; Adoption decides from the files.
    if (resolution === "uhd" && !adopted && kind === "series") {
      run("UPDATE titles SET uhd_new_episodes = 1 WHERE id = ?", titleId);
      run("UPDATE episodes SET uhd = 1 WHERE title_id = ?", titleId);
    }
    return id;
  }

  const rated = ({ average, votes }: AudienceRating) =>
    votes > 0 ? [average, votes] : [null, null];

  function insertTitle(
    kind: Kind,
    d: MovieDetails | SeriesDetails,
    extra: {
      tvdbId: number | null;
      monitored: boolean;
      monitor: SeriesMonitor | null;
      rootFolder: string;
    },
  ): number {
    const at = now();
    const primary = titleIn(d, profiles.primaryLanguage()) ?? d.title;
    const [average, votes] = rated(d.rating);
    const id = Number(
      run(
        `INSERT INTO titles (kind, tmdb_id, tvdb_id, imdb_id, title, original_title, primary_title, year, original_language, overview, runtime_minutes, poster_path,
           monitored, series_monitor, root_folder, added_at, refreshed_at, tmdb_vote_average, tmdb_vote_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        kind,
        d.tmdbId,
        extra.tvdbId,
        d.imdbId,
        d.title,
        d.originalTitle,
        primary,
        d.year,
        d.originalLanguage,
        d.overview,
        d.runtime,
        d.posterPath,
        extra.monitored ? 1 : 0,
        extra.monitor,
        extra.rootFolder,
        at,
        at,
        average!,
        votes!,
      ).lastInsertRowid,
    );
    insertAliases(id, d);
    return id;
  }

  /** TMDB's alternative and translated titles, and TheTVDB's aliases. */
  function insertAliases(
    titleId: number,
    d: MovieDetails | SeriesDetails,
    extra: string[] = [],
  ): void {
    const alias = (
      title: string,
      country: string | null,
      language: string | null,
    ) =>
      run(
        "INSERT INTO title_aliases (title_id, alias, country, language) VALUES (?, ?, ?, ?)",
        titleId,
        title,
        country,
        language,
      );
    for (const a of d.aliases) alias(a.title, a.country, null);
    for (const t of d.translations)
      if (t.title) alias(t.title, t.country, t.language);
    for (const title of extra) alias(title, null, null);
  }

  function insertDates(titleId: number, dates: ReleaseDate[]): void {
    for (const d of dates)
      run(
        "INSERT INTO title_release_dates (title_id, country, type, date, certification) VALUES (?, ?, ?, ?, ?)",
        titleId,
        d.country,
        d.type,
        d.date,
        d.certification,
      );
  }

  function refuseDuplicate(
    kind: Kind,
    tmdbId: number,
    tvdbId: number | null,
  ): void {
    const found = one<{ id: number }>(
      "SELECT id FROM titles WHERE kind = ? AND (tmdb_id = ? OR tvdb_id = ?)",
      kind,
      tmdbId,
      tvdbId,
    );
    if (found) throw conflict(`Already in the Library as title ${found.id}`);
  }

  function recordAdded(
    id: number,
    kind: Kind,
    name: string,
    versions: number,
  ): void {
    history.record({
      kind: "title_added",
      titleId: id,
      message: `Added ${label(kind, name)} to the Library with ${plural(versions, "Version")}`,
      reason: why("added to the Library"),
      data: { kind, title: name, versions },
    });
  }

  const recordMonitoring = (
    id: number,
    scope: string,
    message: string,
    data: Record<string, unknown>,
  ) =>
    history.record({
      kind: "monitoring",
      titleId: id,
      message,
      reason: why("monitoring was changed"),
      data: { ...data, scope },
    });

  function addMovie({
    details,
    versions,
    rootFolder,
    adopted,
  }: MovieToAdd): number {
    const chosen = checkVersions("movie", versions);
    const id = db.transaction(() => {
      refuseDuplicate("movie", details.tmdbId, null);
      const id = insertTitle("movie", details, {
        tvdbId: null,
        monitored: adopted?.monitored ?? true,
        monitor: null,
        rootFolder,
      });
      insertDates(id, details.releaseDates);
      for (const [resolution, profile] of chosen)
        insertVersion(id, "movie", resolution, profile, !!adopted);
      return id;
    })();
    if (!adopted) recordAdded(id, "movie", details.title, chosen.length);
    return id;
  }

  function addSeries({
    tmdb,
    tvdb,
    monitor,
    seasons: wanted,
    versions,
    rootFolder,
    adopted,
  }: SeriesToAdd): number {
    const chosen = checkVersions("series", versions);
    const eps = oncePerPlace(tvdb.episodes);
    const unknown = wanted?.find((n) => !eps.some((e) => e.season === n));
    if (unknown !== undefined)
      throw invalidFields([
        {
          field: "seasons",
          code: "invalid",
          message: `The Series has no season ${unknown}`,
        },
      ]);

    const at = now();
    const started = new Set(
      eps.flatMap((e) => (e.aired && e.aired <= dayOf(at) ? [e.season] : [])),
    );
    const byMode = (e: LocalisedEpisode) =>
      monitors(
        monitor,
        { newSeasons: true, specials: false },
        e.season,
        e.aired,
        at,
      );
    const on = (e: LocalisedEpisode) =>
      wanted
        ? wanted.includes(e.season) || (!started.has(e.season) && byMode(e))
        : byMode(e);

    const id = db.transaction(() => {
      refuseDuplicate("series", tmdb.tmdbId, tvdb.id);
      const id = insertTitle("series", tmdb, {
        tvdbId: tvdb.id,
        monitored: true,
        monitor,
        rootFolder,
      });
      run(
        "UPDATE titles SET network = ?, tvdb_status = ?, air_time = ?, air_timezone = ? WHERE id = ?",
        tmdb.network || tvdb.network,
        tvdb.status,
        tvdb.airTime,
        tvdb.airTimezone,
        id,
      );
      for (const alias of tvdb.aliases)
        run(
          "INSERT INTO title_aliases (title_id, alias) VALUES (?, ?)",
          id,
          alias,
        );
      insertDates(id, tmdb.ratings);
      for (const number of new Set(eps.map((e) => e.season))) {
        run(
          "INSERT INTO seasons (title_id, number, monitored) VALUES (?, ?, ?)",
          id,
          number,
          eps.some((e) => e.season === number && on(e)) ? 1 : 0,
        );
      }
      for (const e of eps) insertEpisode(id, e, on(e));
      for (const [resolution, profile] of chosen)
        insertVersion(id, "series", resolution, profile, adopted);
      return id;
    })();
    if (!adopted) recordAdded(id, "series", tmdb.title, chosen.length);
    return id;
  }

  function insertEpisode(
    titleId: number,
    e: LocalisedEpisode,
    monitored: boolean,
  ): void {
    run(
      "INSERT INTO episodes (title_id, season, number, tvdb_id, name, primary_name, overview, air_date, monitored, uhd, dropped) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT uhd_new_episodes FROM titles WHERE id = ?), (SELECT dropped FROM seasons WHERE title_id = ? AND number = ?))",
      titleId,
      e.season,
      e.number,
      e.id || null,
      e.name,
      e.primaryName ?? "",
      e.overview,
      e.aired,
      monitored ? 1 : 0,
      titleId,
      titleId,
      e.season,
    );
  }

  /** Adds the Version, or moves it to another Profile and makes it due a missing and an upgrade search now. */
  function putVersion(
    titleId: number,
    resolution: Resolution,
    profile: string,
  ): VersionDetail {
    const t = title(titleId);
    profiles.pick(profile, t.kind, resolution);
    const current = versionsOf(titleId).find(
      (v) => v.resolution === resolution,
    );
    if (!current) {
      const id = db.transaction(() =>
        insertVersion(titleId, t.kind, resolution, profile),
      )();
      history.record({
        kind: "version_added",
        titleId,
        versionId: id,
        message: `Added a ${resolutionName(resolution)} Version under ${profile} to ${label(t.kind, t.title)}`,
        reason: why("a Version was added to the Title"),
        data: { resolution, profile },
      });
    } else if (current.profile_key !== profile) {
      db.transaction(() => {
        run(
          "UPDATE versions SET profile_key = ? WHERE id = ?",
          profile,
          current.id,
        );
        run(
          "UPDATE search_state SET next_missing_at = ?1, next_upgrade_at = ?1 WHERE version_id = ?2",
          now(),
          current.id,
        );
      })();
      history.record({
        kind: "version_changed",
        titleId,
        versionId: current.id,
        message: `${label(t.kind, t.title)}: the ${resolutionName(resolution)} Version is now under ${profile}`,
        reason: why("its Profile was switched"),
        data: { resolution, profile, from: current.profile_key },
      });
      switched?.(titleId, current.id, profile);
    }
    return detail(titleId).versions[resolution]!;
  }

  /** The Version a tracked Title takes an adopted file into, added when it has none at that resolution. */
  function adoptVersion(
    titleId: number,
    resolution: Resolution,
    profile: string,
  ): number {
    const t = title(titleId);
    const current = versionsOf(titleId).find(
      (v) => v.resolution === resolution,
    );
    if (current) return current.id;
    profiles.pick(profile, t.kind, resolution);
    return insertVersion(titleId, t.kind, resolution, profile, true);
  }

  const filesOf = (versionId: number) =>
    one<{ n: number }>(
      "SELECT count(*) AS n FROM files WHERE version_id = ?",
      versionId,
    )!.n;

  function removeVersion(titleId: number, resolution: Resolution): void {
    const t = title(titleId);
    const v = versionsOf(titleId).find((v) => v.resolution === resolution);
    if (!v) throw notFound("no such Version");
    const files = filesOf(v.id);
    run("DELETE FROM versions WHERE id = ?", v.id);
    forgetDropped(titleId, resolution); // Added again, it is wanted
    // The Version's row is gone, so the entry names it in data only.
    history.record({
      kind: "version_removed",
      titleId,
      message: `Removed the ${resolutionName(resolution)} Version under ${v.profile_key} from ${label(t.kind, t.title)}, with ${plural(files, "file")}`,
      reason: why("the Version was removed from the Title"),
      data: { version_id: v.id, resolution, profile: v.profile_key, files },
    });
  }

  function removeTitle(id: number): void {
    const t = title(id);
    const versions = versionsOf(id);
    const files = versions.reduce((n, v) => n + filesOf(v.id), 0);
    run("DELETE FROM titles WHERE id = ?", id);
    history.record({
      kind: "title_removed",
      message: `Removed ${label(t.kind, t.title)} from the Library, with ${plural(versions.length, "Version")} and ${plural(files, "file")}`,
      reason: why("removed from the Library"),
      data: {
        title_id: id,
        kind: t.kind,
        title: t.title,
        versions: versions.length,
        files,
      },
    });
  }

  const refreshSeasons = (titleId: number) =>
    run(
      "UPDATE seasons SET monitored = EXISTS (SELECT 1 FROM episodes e WHERE e.title_id = seasons.title_id AND e.season = seasons.number AND e.monitored = 1) WHERE title_id = ?",
      titleId,
    );

  /** Applies the Series' mode and switches to its episodes: whether that changed any, and whether it turned any on. */
  function applyMode(
    t: TitleRecord,
    only?: (season: number) => boolean,
  ): { changed: boolean; turnedOn: boolean } {
    const options = {
      newSeasons: t.monitor_new_seasons === 1,
      specials: t.monitor_specials === 1,
    };
    let changed = false;
    let turnedOn = false;
    for (const e of episodesOf(t.id)) {
      if (only && !only(e.season)) continue;
      const on = monitors(
        t.series_monitor!,
        options,
        e.season,
        e.airDate,
        now(),
      )
        ? 1
        : 0;
      if (on === e.monitored) continue;
      changed = true;
      turnedOn ||= on === 1;
      run("UPDATE episodes SET monitored = ? WHERE id = ?", on, e.id);
    }
    refreshSeasons(t.id);
    return { changed, turnedOn };
  }

  const searchNow = (titleId: number) =>
    run(
      "UPDATE search_state SET next_missing_at = ?1, next_upgrade_at = ?1 WHERE version_id IN (SELECT id FROM versions WHERE title_id = ?2)",
      now(),
      titleId,
    );

  /** Changes what is named. true when something became monitored, so it is due a search. */
  function patch(id: number, change: TitlePatch): boolean {
    const before = title(id);
    const isSeries = before.kind === "series";
    if (change.monitored !== undefined && isSeries)
      throw invalidFields([
        {
          field: "monitored",
          code: "invalid",
          message: "A Series is monitored through series_monitor",
        },
      ]);
    for (const field of [
      "series_monitor",
      "monitor_new_seasons",
      "monitor_specials",
      "uhd_new_episodes",
    ] as const) {
      if (change[field] !== undefined && !isSeries)
        throw invalidFields([
          {
            field,
            code: "invalid",
            message:
              "Only a Series has seasons, episodes and a monitoring mode",
          },
        ]);
    }
    const log: (() => void)[] = [];
    let due = false;
    db.transaction(() => {
      if (change.metadata_frozen !== undefined)
        run(
          "UPDATE titles SET metadata_frozen = ? WHERE id = ?",
          change.metadata_frozen ? 1 : 0,
          id,
        );
      if (
        change.uhd_new_episodes !== undefined &&
        change.uhd_new_episodes !== (before.uhd_new_episodes === 1)
      ) {
        const on = change.uhd_new_episodes;
        run(
          "UPDATE titles SET uhd_new_episodes = ? WHERE id = ?",
          on ? 1 : 0,
          id,
        );
        log.push(() =>
          recordMonitoring(
            id,
            "options",
            `${label("series", before.title)}: new episodes in 4K ${on ? "on" : "off"}`,
            { uhd_new_episodes: on },
          ),
        );
      }
      if (
        change.monitored !== undefined &&
        change.monitored !== (before.monitored === 1)
      ) {
        run(
          "UPDATE titles SET monitored = ? WHERE id = ?",
          change.monitored ? 1 : 0,
          id,
        );
        due = change.monitored;
        log.push(() =>
          recordMonitoring(
            id,
            "title",
            `${label("movie", before.title)} ${onOff(change.monitored!)}`,
            { monitored: change.monitored },
          ),
        );
      }
      if (change.series_monitor !== undefined) {
        run(
          "UPDATE titles SET series_monitor = ? WHERE id = ?",
          change.series_monitor,
          id,
        );
        // A mode chosen now says what is wanted: no deleted season comes back by itself any more.
        run("DELETE FROM season_returns WHERE title_id = ?", id);
        const applied = applyMode(title(id));
        due ||= applied.turnedOn;
        if (
          applied.changed ||
          change.series_monitor !== before.series_monitor
        ) {
          const monitored = change.series_monitor !== "none";
          log.push(() =>
            recordMonitoring(
              id,
              "title",
              `${label("series", before.title)} ${onOff(monitored)}, monitoring ${change.series_monitor}`,
              { monitored, series_monitor: change.series_monitor },
            ),
          );
        }
      }
      const newSeasons =
        change.monitor_new_seasons ?? before.monitor_new_seasons === 1;
      const specials = change.monitor_specials ?? before.monitor_specials === 1;
      const parts = [
        ...(newSeasons !== (before.monitor_new_seasons === 1)
          ? [`new seasons ${onOff(newSeasons)}`]
          : []),
        ...(specials !== (before.monitor_specials === 1)
          ? [`Specials ${onOff(specials)}`]
          : []),
      ];
      if (parts.length) {
        run(
          "UPDATE titles SET monitor_new_seasons = ?, monitor_specials = ? WHERE id = ?",
          newSeasons ? 1 : 0,
          specials ? 1 : 0,
          id,
        );
        // The other seasons already follow the mode, or what was chosen for them by hand.
        if (specials !== (before.monitor_specials === 1))
          due ||= applyMode(title(id), (season) => season === 0).turnedOn;
        log.push(() =>
          recordMonitoring(
            id,
            "options",
            `${label("series", before.title)}: ${parts.join(", ")}`,
            { monitor_new_seasons: newSeasons, monitor_specials: specials },
          ),
        );
      }
      if (due) searchNow(id);
    })();
    for (const entry of log) entry();
    return due;
  }

  /** `monitored` for every Version, `uhd` for whether the UHD Version wants what is monitored. What is left out stays. */
  function setEpisodes(
    where: string,
    args: number[],
    { monitored, uhd }: EpisodeChange,
  ): void {
    const sets = [
      ...(monitored === undefined ? [] : [`monitored = ${monitored ? 1 : 0}`]),
      ...(uhd === undefined ? [] : [`uhd = ${uhd ? 1 : 0}`]),
    ];
    run(`UPDATE episodes SET ${sets.join(", ")} WHERE ${where}`, ...args);
  }

  const changed = ({ monitored, uhd }: EpisodeChange) =>
    [
      ...(monitored === undefined ? [] : [onOff(monitored)]),
      ...(uhd === undefined ? [] : [`${uhd ? "wanted" : "left out"} in 4K`]),
    ].join(", ");

  /** Turning episodes on, in any Version or in UHD, makes their seasons due a search. */
  function searchTurnedOn(
    titleId: number,
    seasons: number[],
    { monitored, uhd }: EpisodeChange,
  ): void {
    if (monitored || uhd)
      for (const v of all<{ id: number }>(
        "SELECT id FROM versions WHERE title_id = ?",
        titleId,
      ))
        requestSeasonSearch(v.id, seasons);
  }

  function monitorSeason(
    id: number,
    season: number,
    change: EpisodeChange,
  ): void {
    const t = series(id);
    if (
      !one(
        "SELECT 1 FROM seasons WHERE title_id = ? AND number = ?",
        id,
        season,
      )
    )
      throw notFound("no such season");
    db.transaction(() => {
      setEpisodes("title_id = ? AND season = ?", [id, season], change);
      if (change.monitored !== undefined)
        run(
          "UPDATE seasons SET monitored = ? WHERE title_id = ? AND number = ?",
          change.monitored ? 1 : 0,
          id,
          season,
        );
      searchTurnedOn(id, [season], change);
    })();
    recordMonitoring(
      id,
      "season",
      `${label("series", t.title)} season ${season} ${changed(change)}`,
      { season, ...change },
    );
  }

  /** No longer dropped, in all of the Title or in what is named. Whether that changed anything. */
  function forgetDropped(
    titleId: number,
    resolution: Resolution,
    { seasons, episodeIds }: { seasons?: number[]; episodeIds?: number[] } = {},
  ): boolean {
    const those = (column: string, ids?: number[]): [string, string[]] =>
      ids
        ? [
            ` AND ${column} IN (SELECT value FROM json_each(?))`,
            [JSON.stringify(ids)],
          ]
        : ["", []];
    const clear = (
      table: string,
      key: string,
      [where, args]: [string, string[]],
    ) =>
      run(
        `UPDATE ${table} SET dropped = NULL WHERE ${key} = ? AND dropped = ?${where}`,
        titleId,
        resolution,
        ...args,
      ).changes;
    if (episodeIds && title(titleId).kind === "series")
      return clear("episodes", "title_id", those("id", episodeIds)) > 0;
    return (
      clear("titles", "id", ["", []]) +
        clear("seasons", "title_id", those("number", seasons)) +
        clear("episodes", "title_id", those("season", seasons)) >
      0
    );
  }

  const scopeName = (t: TitleRecord, season: number | null) =>
    `${label(t.kind, t.title)}${season === null ? "" : ` season ${season}`}`;

  /** One Version stops wanting a Movie or a season, which another holds. Its new episodes follow. */
  function dropCopy(
    id: number,
    season: number | null,
    resolution: Resolution,
  ): void {
    const t = title(id);
    if (season === null)
      run("UPDATE titles SET dropped = ? WHERE id = ?", resolution, id);
    else {
      run(
        "UPDATE seasons SET dropped = ? WHERE title_id = ? AND number = ?",
        resolution,
        id,
        season,
      );
      run(
        "UPDATE episodes SET dropped = ? WHERE title_id = ? AND season = ?",
        resolution,
        id,
        season,
      );
    }
    recordMonitoring(
      id,
      season === null ? "title" : "season",
      `${scopeName(t, season)}: no longer wanted in ${resolutionName(resolution)}`,
      { season, resolution, dropped: true },
    );
  }

  /** A Version wants again what was dropped from it, all of it or what is named, and is due a search if anything was. */
  function wantCopy(
    id: number,
    resolution: Resolution,
    scope: { seasons?: number[]; episodeIds?: number[] } = {},
  ): void {
    const t = title(id);
    const back = db.transaction(() => {
      if (!forgetDropped(id, resolution, scope)) return false;
      run(
        "UPDATE search_state SET next_missing_at = ?1 WHERE version_id IN (SELECT id FROM versions WHERE title_id = ?2 AND resolution = ?3)",
        now(),
        id,
        resolution,
      );
      return true;
    })();
    if (back)
      recordMonitoring(
        id,
        "options",
        `${label(t.kind, t.title)}: wanted in ${resolutionName(resolution)} again`,
        { ...scope, resolution, dropped: false },
      );
  }

  /** An id that is not one of the Series' episodes changes nothing. */
  function monitorEpisodes(
    id: number,
    episodeIds: number[],
    change: EpisodeChange,
  ): void {
    const t = series(id);
    const own = new Map(episodesOf(id).map((e) => [e.id, e.season]));
    if (!episodeIds.every((e) => own.has(e))) throw notFound("no such episode");
    db.transaction(() => {
      for (const episode of episodeIds)
        setEpisodes("id = ?", [episode], change);
      refreshSeasons(id);
      searchTurnedOn(
        id,
        [...new Set(episodeIds.map((e) => own.get(e)!))],
        change,
      );
    })();
    recordMonitoring(
      id,
      "episodes",
      `${label("series", t.title)}: ${plural(episodeIds.length, "episode")} ${changed(change)}`,
      { episode_ids: episodeIds, ...change },
    );
  }

  /**
   * What Adoption decides of a Series' UHD Version from the files: turns `on` to the episodes. With `partly` it also
   * sets the rest and what new episodes take: off for a Series partly in UHD, on for one wholly in it.
   */
  function adoptUhd(titleId: number, on: number[], partly?: boolean): void {
    if (partly !== undefined) {
      run(
        "UPDATE titles SET uhd_new_episodes = ? WHERE id = ?",
        partly ? 0 : 1,
        titleId,
      );
      run(
        "UPDATE episodes SET uhd = ? WHERE title_id = ?",
        partly ? 0 : 1,
        titleId,
      );
    }
    run(
      "UPDATE episodes SET uhd = 1 WHERE title_id = ? AND id IN (SELECT value FROM json_each(?))",
      titleId,
      JSON.stringify(on),
    );
  }

  /** What a refresh needs to know of the Titles it may touch: those whose metadata is not frozen. */
  const refreshable = () =>
    all<{
      id: number;
      kind: Kind;
      tmdbId: number;
      tvdbId: number | null;
      refreshedAt: number;
    }>(
      "SELECT id, kind, tmdb_id AS tmdbId, tvdb_id AS tvdbId, refreshed_at AS refreshedAt FROM titles WHERE metadata_frozen = 0 AND tmdb_id IS NOT NULL ORDER BY id",
    );

  /** The Title, if a refresh may still write to it: it can be removed or frozen while the providers answer. */
  const unfrozen = (id: number, kind: Kind) =>
    one<TitleRecord>(
      "SELECT * FROM titles WHERE id = ? AND kind = ? AND metadata_frozen = 0",
      id,
      kind,
    );

  function updateTitle(
    id: number,
    d: MovieDetails | SeriesDetails,
    dates: ReleaseDate[],
    aliases: string[] = [],
  ): void {
    const [average, votes] = rated(d.rating);
    run(
      `UPDATE titles SET title = ?, original_title = ?, primary_title = ?, year = ?, original_language = ?, overview = ?, runtime_minutes = ?, poster_path = ?,
         tmdb_vote_average = ?, tmdb_vote_count = ?, refreshed_at = ? WHERE id = ?`,
      d.title,
      d.originalTitle,
      titleIn(d, profiles.primaryLanguage()) ?? d.title,
      d.year,
      d.originalLanguage,
      d.overview,
      d.runtime,
      d.posterPath,
      average!,
      votes!,
      now(),
      id,
    );
    run("DELETE FROM title_aliases WHERE title_id = ?", id);
    insertAliases(id, d, aliases);
    run("DELETE FROM title_release_dates WHERE title_id = ?", id);
    insertDates(id, dates);
  }

  /** Replaces a Movie's stored metadata. false when it was removed or frozen meanwhile. */
  function refreshMovie(id: number, details: MovieDetails): boolean {
    return db.transaction(() => {
      if (!unfrozen(id, "movie")) return false;
      updateTitle(id, details, details.releaseDates);
      return true;
    })();
  }

  /**
   * Replaces a Series' stored metadata and brings its episodes up to date. An episode is matched by its TheTVDB id, else
   * by season and number, and takes the new name, air date and place; a new one is monitored by its season or the mode.
   * Episodes TheTVDB no longer lists stay, so a file they hold is never orphaned, unless a listed episode takes their
   * place. A Placeholder Episode without a file is removed unless a Grab is fetching it. false as for a Movie.
   */
  function refreshSeries(
    id: number,
    tmdb: SeriesDetails,
    tvdb: SeriesToAdd["tvdb"],
  ): boolean {
    return db.transaction(() => {
      const t = unfrozen(id, "series");
      if (!t) return false;
      updateTitle(id, tmdb, tmdb.ratings, tvdb.aliases);
      // What the providers do not say leaves the stored value alone.
      run(
        "UPDATE titles SET network = coalesce(?, network), tvdb_status = coalesce(?, tvdb_status), air_time = coalesce(?, air_time), air_timezone = coalesce(?, air_timezone) WHERE id = ?",
        tmdb.network || tvdb.network || null,
        tvdb.status || null,
        tvdb.airTime || null,
        tvdb.airTimezone || null,
        id,
      );
      refreshEpisodes(t, oncePerPlace(tvdb.episodes));
      return true;
    })();
  }

  function refreshEpisodes(t: TitleRecord, fresh: LocalisedEpisode[]): void {
    const at = now();
    const have = episodesOf(t.id);
    const byTvdb = new Map(
      have.flatMap((e) => (e.tvdbId ? [[e.tvdbId, e] as const] : [])),
    );
    const byPlace = new Map(have.map((e) => [`${e.season}:${e.number}`, e]));
    // TheTVDB ids first, so an episode that moves is not taken by another that arrives at its old place.
    const matched = new Map<LocalisedEpisode, EpisodeRecord>();
    const seen = new Set<number>();
    const match = (f: LocalisedEpisode, e: EpisodeRecord | undefined) => {
      if (!e || seen.has(e.id) || matched.has(f)) return;
      matched.set(f, e);
      seen.add(e.id);
    };
    for (const f of fresh) if (f.id) match(f, byTvdb.get(f.id));
    for (const f of fresh) match(f, byPlace.get(`${f.season}:${f.number}`));

    const known = new Map(
      all<{ number: number; monitored: number }>(
        "SELECT number, monitored FROM seasons WHERE title_id = ?",
        t.id,
      ).map((s) => [s.number, s.monitored === 1]),
    );
    const options = {
      newSeasons: t.monitor_new_seasons === 1,
      specials: t.monitor_specials === 1,
    };
    // A monitored season takes its new episodes monitored whatever the mode, since it may have been chosen by hand.
    // With new seasons off, only those do: a season that arrived unmonitored stays so while TheTVDB fills it.
    const added = fresh
      .filter((f) => !matched.has(f))
      .map((f) => ({
        ...f,
        on:
          known.get(f.season) ||
          monitors(
            t.series_monitor!,
            options,
            f.season,
            f.aired,
            at,
            !known.get(f.season),
          ),
      }));
    // A season has to be there before an episode moves or is added to it.
    const versions = versionsOf(t.id);
    for (const season of new Set(fresh.map((f) => f.season))) {
      if (known.has(season)) continue;
      run("INSERT INTO seasons (title_id, number) VALUES (?, ?)", t.id, season);
      if (season > 0)
        for (const v of versions) addSearchState(v.id, season, at, false);
    }

    yieldUnlisted(have, matched, seen);
    // Episodes that move are parked on a free number first, so that two which swap places do not collide.
    for (const [f, e] of matched)
      if (e.season !== f.season || e.number !== f.number)
        run("UPDATE episodes SET number = -id WHERE id = ?", e.id);
    for (const [f, e] of matched) {
      run(
        "UPDATE episodes SET season = ?, number = ?, tvdb_id = ?, name = ?, air_date = ?, primary_name = ?, overview = ?, placeholder_at = NULL WHERE id = ?",
        f.season,
        f.number,
        f.id || e.tvdbId,
        f.name,
        f.aired,
        // Translations that could not be fetched keep the stored ones.
        f.primaryName || e.primaryName,
        f.overview || e.overview,
        e.id,
      );
    }
    // One that moved into a season dropped from a Version is a new episode of it. Its own drop goes first: the other
    // Version is the one that holds it.
    for (const [f, e] of matched)
      if (e.season !== f.season)
        run(
          "UPDATE episodes SET dropped = coalesce(dropped, (SELECT dropped FROM seasons WHERE title_id = ? AND number = ?)) WHERE id = ?",
          t.id,
          f.season,
          e.id,
        );
    for (const f of added) insertEpisode(t.id, f, f.on);
    run(
      `DELETE FROM episodes WHERE title_id = ? AND placeholder_at IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM file_episodes fe WHERE fe.episode_id = episodes.id)
         AND NOT EXISTS (SELECT 1 FROM grab_episodes ge JOIN grabs g ON g.id = ge.grab_id WHERE ge.episode_id = episodes.id AND g.state NOT IN ('imported', 'failed'))`,
      t.id,
    );
    refreshSeasons(t.id);
  }

  /**
   * Clears the way for listed episodes moving onto the place of one TheTVDB does not list, such as a Placeholder Episode.
   * The listed one wins: a Version holding no file for it takes the other's, and otherwise the other's file leaves the
   * Library and stays on disk.
   */
  function yieldUnlisted(
    have: EpisodeRecord[],
    matched: Map<LocalisedEpisode, EpisodeRecord>,
    seen: Set<number>,
  ): void {
    const moves = new Map(
      [...matched].map(([f, e]) => [`${f.season}:${f.number}`, e.id]),
    );
    for (const unlisted of have) {
      const winner = moves.get(`${unlisted.season}:${unlisted.number}`);
      if (seen.has(unlisted.id) || winner === undefined) continue;
      for (const held of all<{ file_id: number; version_id: number }>(
        "SELECT file_id, version_id FROM file_episodes WHERE episode_id = ?",
        unlisted.id,
      )) {
        if (
          !one(
            "SELECT 1 FROM file_episodes WHERE version_id = ? AND episode_id = ?",
            held.version_id,
            winner,
          )
        ) {
          run(
            "UPDATE file_episodes SET episode_id = ? WHERE version_id = ? AND episode_id = ?",
            winner,
            held.version_id,
            unlisted.id,
          );
          continue;
        }
        run(
          "DELETE FROM file_episodes WHERE version_id = ? AND episode_id = ?",
          held.version_id,
          unlisted.id,
        );
        run(
          "DELETE FROM files WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM file_episodes WHERE file_id = ?1)",
          held.file_id,
        );
      }
      run("DELETE FROM episodes WHERE id = ?", unlisted.id);
    }
  }

  /** A monitored Placeholder Episode at each place the Series has none. Whether they qualify is the caller's business. */
  function addPlaceholders(
    titleId: number,
    places: { season: number; number: number }[],
  ): void {
    series(titleId);
    db.transaction(() => {
      for (const { season, number } of places) {
        if (
          !one(
            "SELECT 1 FROM seasons WHERE title_id = ? AND number = ?",
            titleId,
            season,
          )
        )
          throw notFound(`the Series has no season ${season}`);
        run(
          `INSERT INTO episodes (title_id, season, number, monitored, uhd, dropped, placeholder_at)
           VALUES (?1, ?2, ?3, 1, (SELECT uhd_new_episodes FROM titles WHERE id = ?1), (SELECT dropped FROM seasons WHERE title_id = ?1 AND number = ?2), ?4) ON CONFLICT (title_id, season, number) DO NOTHING`,
          titleId,
          season,
          number,
          now(),
        );
      }
      refreshSeasons(titleId);
    })();
  }

  /** A Release for a Movie with no release date anywhere was seen: from now it counts as released. */
  const markReleaseSeen = (id: number) =>
    void run(
      "UPDATE titles SET release_seen_at = ? WHERE id = ? AND release_seen_at IS NULL",
      now(),
      id,
    );

  /** The Title ids of those TMDB ids that are in the Library. */
  function inLibrary(kind: Kind, tmdbIds: number[]): Map<number, number> {
    const found = all<{ tmdb_id: number; id: number }>(
      `SELECT tmdb_id, id FROM titles WHERE kind = ? AND tmdb_id IN (SELECT value FROM json_each(?))`,
      kind,
      JSON.stringify(tmdbIds),
    );
    return new Map(found.map((r) => [r.tmdb_id, r.id]));
  }

  const has = (id: number) =>
    one("SELECT 1 FROM titles WHERE id = ?", id) !== null;

  /** What the poster cache needs. */
  function poster(id: number): {
    kind: Kind;
    tmdbId: number;
    posterPath: string | null;
  } {
    const t = title(id);
    return { kind: t.kind, tmdbId: t.tmdb_id ?? 0, posterPath: t.poster_path };
  }

  /** The Title with either provider id, or null. */
  function find(
    kind: Kind,
    tmdbId?: number | null,
    tvdbId?: number | null,
  ): number | null {
    return (
      one<{ id: number }>(
        "SELECT id FROM titles WHERE kind = ? AND (tmdb_id = ? OR tvdb_id = ?) ORDER BY tmdb_id IS ? DESC",
        kind,
        tmdbId || null,
        tvdbId || null,
        tmdbId || null,
      )?.id ?? null
    );
  }

  /** Makes these seasons of a Series Version due a search now. */
  function requestSeasonSearch(versionId: number, seasons: number[]): void {
    run(
      "UPDATE search_state SET next_missing_at = ? WHERE version_id = ? AND season IN (SELECT value FROM json_each(?))",
      now(),
      versionId,
      JSON.stringify(seasons),
    );
  }

  return {
    find,
    requestSeasonSearch,
    checkVersions,
    rows,
    detail,
    episodes,
    addMovie,
    addSeries,
    adoptVersion,
    putVersion,
    removeVersion,
    removeTitle,
    /** A Title's English title and year, which name its folder and files. null once it is removed. */
    naming: (id: number) =>
      one<{ title: string; year: number | null }>(
        "SELECT title, year FROM titles WHERE id = ?",
        id,
      ),
    patch,
    monitorSeason,
    monitorEpisodes,
    dropCopy,
    wantCopy,
    adoptUhd,
    inLibrary,
    has,
    poster,
    refreshable,
    refreshMovie,
    refreshSeries,
    addPlaceholders,
    markReleaseSeen,
  };
}

export type Library = ReturnType<typeof createLibrary>;
