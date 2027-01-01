// What is coming: episodes airing and Movie release dates in a window of days, and what was last imported.
import { qualityOf } from "../imports/facts.ts";
import type { Database } from "bun:sqlite";
import type * as contract from "../api/contract/library.ts";
import type { Infer } from "../api/contract/schema.ts";
import { invalidFields } from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import { releasedOn, scopeFor } from "../metadata/release-dates.ts";
import {
  type ReleaseDate,
  releaseType,
  type ReleaseType,
} from "../metadata/types.ts";
import type { Profiles } from "../profiles/service.ts";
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
import {
  airsAt,
  dayOf,
  dayStart,
  isLongMissing,
  releasedOf,
  seriesState,
  stateAt,
  type Unit,
  type VersionState,
} from "./rules.ts";

export type Upcoming = Infer<typeof contract.upcoming>;
type Entry = Upcoming["items"][number];
type Versions = Entry["versions"];
type Marker = NonNullable<Entry["episode"]>["markers"][number];

/** How far past `from` the window reaches when no end is asked for. */
const windowDays = 30;
const dayMs = 24 * 60 * 60 * 1000;
/** How far back the Imports "Recently added" counts, and how many it lists. */
const recentWindowMs = 7 * dayMs;
// Home shows one poster per Title, so this is more than it draws: a run of one Series' episodes must not fill it.
const recentShown = 50;

// The typed release dates listed for a Movie.
const movieReleases: {
  type: NonNullable<Entry["release"]>["type"];
  of: ReleaseType[];
}[] = [
  {
    type: "theatrical",
    of: [releaseType.theatricalLimited, releaseType.theatrical],
  },
  { type: "digital", of: [releaseType.digital] },
  { type: "physical", of: [releaseType.physical] },
];

const iso = (at: number | null) =>
  at === null ? null : new Date(at).toISOString();

function aDay(value: string | undefined, field: string): string | undefined {
  if (value === undefined) return undefined;
  const at = /^\d{4}-\d\d-\d\d$/.test(value) ? dayStart(value) : NaN;
  if (Number.isNaN(at) || dayOf(at) !== value)
    throw invalidFields([
      {
        field,
        code: "invalid",
        message: `${field} must be a day as YYYY-MM-DD`,
      },
    ]);
  return value;
}

/** `file` is the stored parse of the file a filled Version holds. */
const versionState = (
  v: VersionRecord,
  { state, since }: { state: VersionState; since: number | null },
  long: boolean,
  file: string | null = null,
) => ({
  id: v.id,
  state,
  long_missing: long,
  wanted_since: iso(since),
  quality: state === "filled" ? qualityOf(file) : null,
});

function perResolution(
  versions: VersionRecord[],
  of: (v: VersionRecord) => ReturnType<typeof versionState>,
): Versions {
  const out: Versions = { hd: null, uhd: null };
  for (const v of versions) out[v.resolution] = of(v);
  return out;
}

function markers(
  e: EpisodeRecord,
  bounds: Map<number, { first: number; last: number }>,
): Marker[] {
  const season = bounds.get(e.season);
  if (e.placeholderAt !== null || !season) return [];
  const out: Marker[] = [];
  if (e.season === 0) out.push("special");
  else if (e.number === season.first)
    out.push(e.season === 1 ? "series_premiere" : "season_premiere");
  if (e.season > 0 && e.number === season.last && season.last !== season.first)
    out.push("season_finale");
  return out;
}

export function createUpcoming({
  store: { db },
  profiles,
  now = Date.now,
}: {
  store: Store;
  profiles: Profiles;
  now?: () => number;
}) {
  const all = <T>(sql: string, ...args: (string | number)[]) =>
    (db as Database).query<T, (string | number)[]>(sql).all(...args);
  const ofTitles = <T>(sql: string, ids: number[]) =>
    all<T>(sql, JSON.stringify(ids));

  /** Each Movie Version's state for one Movie. */
  function movieVersions(
    t: TitleRecord,
    versions: VersionRecord[],
    filled: Map<number, string | null>,
    released: number | null,
    at: number,
  ): Versions {
    return perResolution(versions, (v) => {
      const unit = movieUnit(t, v, filled.has(v.id), released);
      return versionState(
        v,
        stateAt(unit, at),
        isLongMissing(unit, at),
        filled.get(v.id),
      );
    });
  }

  /**
   * The days from..to, both included: monitored episodes airing then, and each monitored Movie's theatrical, digital and
   * physical dates in the release-date country that fall then. A Movie date of today or later is listed only while a
   * Version holds no file. `undated` lists the monitored Titles with something expected but no date, whatever the window.
   */
  function agenda(query: {
    from?: string;
    to?: string;
    unmonitored?: boolean;
  }): Upcoming {
    const at = now();
    const today = dayOf(at);
    const from = aDay(query.from, "from") ?? today;
    const to =
      aDay(query.to, "to") ?? dayOf(dayStart(from) + windowDays * dayMs);
    if (to < from)
      throw invalidFields([
        { field: "to", code: "invalid", message: "to must not be before from" },
      ]);
    const country = profiles.region().release_date_country;

    const titles = new Map(
      all<TitleRecord>("SELECT * FROM titles ORDER BY title, id").map((t) => [
        t.id,
        t,
      ]),
    );
    const versions = group(
      all<VersionRecord>("SELECT * FROM versions"),
      (v) => v.title_id,
    );
    const dates = group(
      all<ReleaseDate & { title_id: number }>(
        "SELECT title_id, country, type, date, certification FROM title_release_dates",
      ),
      (d) => d.title_id,
    );
    const filled = new Map(
      all<{ version_id: number; parsed_release: string | null }>(
        "SELECT version_id, parsed_release FROM files WHERE misfit = 0",
      ).map((f) => [f.version_id, f.parsed_release]),
    );

    const items: Entry[] = [];
    const undated: Upcoming["undated"] = [];
    const about = (t: TitleRecord) => ({
      kind: t.kind,
      title_id: t.id,
      title: t.title,
      year: t.year,
      has_poster: !!t.poster_path,
      network: t.network || null,
    });

    // Movies.
    for (const t of titles.values()) {
      const monitored = t.monitored === 1;
      if (t.kind !== "movie" || (!monitored && !query.unmonitored)) continue;
      const own = versions.get(t.id) ?? [];
      const known = dates.get(t.id) ?? [];
      const release = movieReleased(known, country, t.release_seen_at);
      const states = movieVersions(t, own, filled, release, at);
      const unfilled = own.some(
        (v) => v.resolution !== t.dropped && !filled.has(v.id),
      );
      const searchable = releasedOn(known, country);
      if (!searchable && unfilled) {
        if (monitored)
          undated.push({
            ...about(t),
            reason: "no_release_date",
            episodes: null,
            versions: states,
          });
        continue;
      }
      const scope = scopeFor(known, country);
      const typed = movieReleases.flatMap(({ type, of }) => {
        const first = scope
          .filter((d) => of.includes(d.type))
          .map((d) => d.date)
          .sort()[0];
        return first ? [{ type, date: first }] : [];
      });
      typed.sort((a, b) => a.date.localeCompare(b.date));
      for (const { type, date } of typed) {
        if (date < from || date > to || (date >= today && !unfilled)) continue;
        items.push({
          ...about(t),
          date,
          overview: t.overview,
          monitored,
          released: release !== null && release <= at,
          versions: states,
          release: {
            type,
            searchable_from: searchable,
            searchable: type !== "theatrical" && date === searchable,
            dates: typed,
          },
          episode: null,
        });
      }
    }

    episodesBetween(
      from,
      to,
      titles,
      versions,
      query.unmonitored ?? false,
      at,
      items,
    );
    seriesUndated(titles, versions, at, undated);

    items.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.title.localeCompare(b.title) ||
        (a.episode?.season ?? 0) - (b.episode?.season ?? 0) ||
        (a.episode?.number ?? 0) - (b.episode?.number ?? 0),
    );
    undated.sort((a, b) => a.title.localeCompare(b.title));
    return { from, to, items, undated };
  }

  /** Only the window's episodes are read, with what belongs to them: a large Library has tens of thousands of past ones. */
  function episodesBetween(
    from: string,
    to: string,
    titles: Map<number, TitleRecord>,
    versions: Map<number, VersionRecord[]>,
    unmonitored: boolean,
    at: number,
    items: Entry[],
  ): void {
    const episodes = all<EpisodeRecord>(
      `SELECT ${episodeColumns} FROM episodes WHERE air_date BETWEEN ? AND ?`,
      from,
      to,
    ).filter((e) => unmonitored || e.monitored === 1);
    const { held, filed } = holdings(db, {
      episodeIds: episodes.map((e) => e.id),
    });
    const parses = new Map(
      ofTitles<{
        version_id: number;
        episode_id: number;
        parsed_release: string | null;
      }>(
        "SELECT fe.version_id, fe.episode_id, f.parsed_release FROM file_episodes fe JOIN files f ON f.id = fe.file_id WHERE fe.episode_id IN (SELECT value FROM json_each(?))",
        episodes.map((e) => e.id),
      ).map((f) => [`${f.version_id}:${f.episode_id}`, f.parsed_release]),
    );
    const bounds = group(
      ofTitles<{
        titleId: number;
        season: number;
        first: number;
        last: number;
      }>(
        `SELECT title_id AS titleId, season, min(number) AS first, max(number) AS last FROM episodes
         WHERE title_id IN (SELECT value FROM json_each(?)) AND placeholder_at IS NULL GROUP BY title_id, season`,
        [...new Set(episodes.map((e) => e.titleId))],
      ),
      (b) => b.titleId,
    );
    const seasonsOf = new Map(
      [...bounds].map(([id, rows]) => [
        id,
        new Map(rows.map((r) => [r.season, r])),
      ]),
    );

    for (const e of episodes) {
      const t = titles.get(e.titleId)!;
      const clock = clockOf(t);
      const aired = airsAt(clock, e.airDate!);
      const own = e.placeholderAt ?? aired;
      const released = new Map([[e.id, Math.min(own, filed.get(e.id) ?? own)]]);
      items.push({
        kind: "series",
        title_id: t.id,
        title: t.title,
        year: t.year,
        has_poster: !!t.poster_path,
        network: t.network || null,
        date: e.airDate!,
        overview: e.overview || t.overview,
        monitored: e.monitored === 1,
        released: released.get(e.id)! <= at,
        versions: perResolution(versions.get(t.id) ?? [], (v) => {
          const unit = episodeUnit(e, v, released, held);
          return versionState(
            v,
            stateAt(unit, at),
            isLongMissing(unit, at),
            parses.get(`${v.id}:${e.id}`),
          );
        }),
        release: null,
        episode: {
          id: e.id,
          season: e.season,
          number: e.number,
          name: e.name,
          air_at: clock.time && clock.timezone ? iso(aired) : null,
          markers: markers(e, seasonsOf.get(t.id) ?? new Map()),
        },
      });
    }
  }

  /** A Series with monitored episodes that have no air date, or one TheTVDB marks as upcoming. */
  function seriesUndated(
    titles: Map<number, TitleRecord>,
    versions: Map<number, VersionRecord[]>,
    at: number,
    undated: Upcoming["undated"],
  ): void {
    const dateless = `air_date IS NULL AND season > 0 AND placeholder_at IS NULL AND monitored = 1`;
    const counts = new Map(
      all<{ titleId: number; n: number }>(
        `SELECT title_id AS titleId, count(*) AS n FROM episodes WHERE ${dateless} GROUP BY title_id`,
      ).map((r) => [r.titleId, r.n]),
    );
    const chosen = new Set(
      all<{ titleId: number }>(
        "SELECT DISTINCT title_id AS titleId FROM episodes WHERE monitored = 1",
      ).map((r) => r.titleId),
    );
    for (const t of titles.values()) {
      if (t.kind !== "series") continue;
      const count = counts.get(t.id);
      const announced =
        t.tvdb_status === "upcoming" &&
        (t.series_monitor !== "none" || chosen.has(t.id));
      if (!count && !announced) continue;
      const own = versions.get(t.id) ?? [];
      let states: Versions;
      if (count) {
        // Whether a dateless episode is out shows from the ones after it, so all the Series' episodes are read.
        const episodes = all<EpisodeRecord>(
          `SELECT ${episodeColumns} FROM episodes WHERE title_id = ?`,
          t.id,
        );
        const { held, filed } = holdings(db, { titleId: t.id });
        const released = releasedOf(episodes, filed, clockOf(t));
        const waiting = episodes.filter(
          (e) =>
            !e.airDate &&
            e.season > 0 &&
            e.placeholderAt === null &&
            e.monitored === 1,
        );
        states = perResolution(own, (v) => {
          const units: Unit[] = waiting.map((e) =>
            episodeUnit(e, v, released, held),
          );
          return versionState(
            v,
            seriesState(units, at),
            units.some((u) => isLongMissing(u, at)),
          );
        });
      } else {
        states = perResolution(own, (v) =>
          versionState(v, { state: "unreleased", since: null }, false),
        );
      }
      undated.push({
        kind: "series",
        title_id: t.id,
        title: t.title,
        year: t.year,
        has_poster: !!t.poster_path,
        network: t.network || null,
        reason: count ? "no_air_date" : "announced",
        episodes: count ?? null,
        versions: states,
      });
    }
  }

  /** The last Imports, newest first, the files of one Grab counting as one, and how many the last week brought. */
  function recent(): Infer<typeof contract.recent> {
    const items = all<{
      title_id: number;
      title: string;
      year: number | null;
      kind: TitleRecord["kind"];
      poster_path: string | null;
      resolution: VersionRecord["resolution"];
      release_name: string;
      score: number | null;
      replaced_score: number | null;
      files: number;
      is_upgrade: number;
      imported_at: number;
    }>(
      // With max(), SQLite takes the other columns from the newest file of the Grab.
      `SELECT v.title_id, t.title, t.year, t.kind, t.poster_path, v.resolution, f.release_name, f.score, f.replaced_score,
              count(*) AS files, coalesce(g.is_upgrade, 0) AS is_upgrade, max(f.imported_at) AS imported_at
       FROM files f JOIN versions v ON v.id = f.version_id JOIN titles t ON t.id = v.title_id JOIN grabs g ON g.id = f.grab_id
       GROUP BY f.grab_id ORDER BY imported_at DESC, f.grab_id DESC LIMIT ?`,
      recentShown,
    );
    const total = all<{ n: number }>(
      "SELECT count(DISTINCT grab_id) AS n FROM files WHERE imported_at >= ?",
      now() - recentWindowMs,
    )[0]!.n;
    return {
      total,
      items: items.map(
        ({ poster_path, replaced_score, is_upgrade, imported_at, ...r }) => ({
          ...r,
          has_poster: !!poster_path,
          score_delta:
            r.score !== null && replaced_score !== null
              ? r.score - replaced_score
              : null,
          is_upgrade: is_upgrade === 1,
          imported_at: iso(imported_at)!,
        }),
      ),
    };
  }

  return { agenda, recent };
}

export type UpcomingViews = ReturnType<typeof createUpcoming>;
