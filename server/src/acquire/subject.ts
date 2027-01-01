// A Title as a search sees it: its names, what each Version holds or lacks, and the Profiles that score for it.
import type { Store } from "../db/store.ts";
import {
  type EpisodeRecord,
  episodeColumns,
  clockOf,
  holdings,
  movieReleased,
  type TitleRecord,
  type VersionRecord,
} from "../library/records.ts";
import {
  releasedOf,
  stateAt,
  type VersionState,
  wants,
} from "../library/rules.ts";
import { releasedOn } from "../metadata/release-dates.ts";
import type { ReleaseDate } from "../metadata/types.ts";
import type { Profiles, Resolution } from "../profiles/service.ts";
import { languageByIso } from "../release/index.ts";
import type { Language } from "../release/types.ts";
import type { Profile } from "../scoring/profile.ts";
import { normalize, searchTitles } from "./names.ts";

export interface HeldFile {
  score: number | null;
  misfit: boolean;
  /** Accepted as an Original Offer: any acceptable Release replaces it. */
  original: boolean;
  releaseName: string;
  /** The quality the file was parsed as; "" when unknown. */
  quality: string;
}

export interface SubjectVersion {
  id: number;
  resolution: Resolution;
  profile: Profile;
  /** A Movie's state; unused for a Series, which has one per episode. */
  state: VersionState;
  file: HeldFile | null;
}

export interface Cell {
  state: VersionState;
  file: HeldFile | null;
  /** A season pack was grabbed for it and held no file of it. */
  notInPacks: boolean;
}

export interface SubjectEpisode extends EpisodeRecord {
  released: number | null;
  cells: Partial<Record<Resolution, Cell>>;
}

export interface Subject {
  title: TitleRecord;
  /** Every name and alias, normalised. */
  names: Set<string>;
  /** The English, original and Primary-Language titles, normalised. */
  ownNames: Set<string>;
  /** What an indexer is asked for as text. */
  searchNames: string[];
  originalLanguage: Language;
  versions: SubjectVersion[];
  episodes: SubjectEpisode[];
  seasons: {
    number: number;
    monitored: boolean;
    dropped: Resolution | null;
  }[];
  /** A Movie with no release date anywhere and no Release seen yet: searched though it counts as unreleased. */
  awaitingRelease: boolean;
}

interface FileRow {
  version_id: number;
  episode_id: number | null;
  score: number | null;
  misfit: number;
  original_only: number;
  reported: number;
  release_name: string;
  quality: string | null;
}

const heldFile = (r: FileRow): HeldFile => ({
  score: r.score,
  misfit: r.misfit === 1,
  original: r.original_only === 1 || r.reported === 1,
  releaseName: r.release_name,
  quality: r.quality ?? "",
});

export function createSubjects({
  store: { db },
  profiles,
  now,
}: {
  store: Store;
  profiles: Profiles;
  now: () => number;
}) {
  return function subjectOf(titleId: number): Subject | null {
    const title = db
      .query<TitleRecord, [number]>("SELECT * FROM titles WHERE id = ?")
      .get(titleId);
    if (!title) return null;
    const at = now();
    const isSeries = title.kind === "series";
    const own = [title.title, title.original_title, title.primary_title];
    const aliases = db
      .query<{ alias: string }, [number]>(
        "SELECT alias FROM title_aliases WHERE title_id = ?",
      )
      .all(titleId);
    const files = db
      .query<FileRow, [number]>(
        `SELECT f.version_id, fe.episode_id, f.score, f.misfit, f.original_only, f.release_name, json_extract(f.parsed_release, '$.quality.quality.name') AS quality,
           EXISTS (SELECT 1 FROM report_units u JOIN reports r ON r.id = u.report_id WHERE r.status = 'open' AND u.file_id = f.id AND u.episode_id IS fe.episode_id) AS reported
         FROM files f JOIN versions v ON v.id = f.version_id LEFT JOIN file_episodes fe ON fe.file_id = f.id WHERE v.title_id = ? ORDER BY f.id`,
      )
      .all(titleId);
    const dates = db
      .query<ReleaseDate, [number]>(
        "SELECT country, type, date, certification FROM title_release_dates WHERE title_id = ?",
      )
      .all(titleId);
    const country = profiles.region().release_date_country;
    const movieRelease = isSeries
      ? null
      : movieReleased(dates, country, title.release_seen_at);

    const versions = db
      .query<VersionRecord, [number]>(
        "SELECT * FROM versions WHERE title_id = ? ORDER BY resolution = 'uhd'",
      )
      .all(titleId)
      .map((v): SubjectVersion => {
        const profile = profiles.resolve(profiles.get(v.profile_key));
        if (!profile)
          throw new Error(
            `Version ${v.id} has a Profile "${v.profile_key}" that nothing backs`,
          );
        const last = files.findLast((f) => f.version_id === v.id);
        const unit = {
          monitored: title.monitored === 1 && title.dropped !== v.resolution,
          hasFile: !!last && !last.misfit,
          released: movieRelease,
          addedAt: v.added_at,
        };
        return {
          id: v.id,
          resolution: v.resolution,
          profile,
          state: stateAt(unit, at).state,
          file: !isSeries && last ? heldFile(last) : null,
        };
      });

    let episodes: SubjectEpisode[] = [];
    if (isSeries) {
      const records = db
        .query<EpisodeRecord, [number]>(
          `SELECT ${episodeColumns} FROM episodes WHERE title_id = ? ORDER BY season, number`,
        )
        .all(titleId);
      const { held, filed } = holdings(db, { titleId });
      const released = releasedOf(records, filed, clockOf(title));
      const unheld = new Set(
        db
          .query<{ version_id: number; episode_id: number }, [number]>(
            `SELECT g.version_id, ge.episode_id FROM grabs g JOIN grab_episodes ge ON ge.grab_id = g.id
             WHERE g.title_id = ? AND ge.not_in_pack = 1`,
          )
          .all(titleId)
          .map((r) => `${r.version_id}:${r.episode_id}`),
      );
      const byCell = new Map(
        files.map((f) => [`${f.version_id}:${f.episode_id}`, f]),
      );
      episodes = records.map((e) => {
        const cells: SubjectEpisode["cells"] = {};
        for (const v of versions) {
          const key = `${v.id}:${e.id}`;
          const unit = {
            monitored: wants(e, v.resolution),
            hasFile: held.has(key),
            released: released.get(e.id) ?? null,
            addedAt: 0,
          };
          const file = byCell.get(key);
          cells[v.resolution] = {
            state: stateAt(unit, at).state,
            file: file ? heldFile(file) : null,
            notInPacks: unheld.has(key),
          };
        }
        return { ...e, released: released.get(e.id) ?? null, cells };
      });
    }

    return {
      title,
      names: new Set([...own, ...aliases.map((a) => a.alias)].map(normalize)),
      ownNames: new Set(own.map(normalize)),
      searchNames: searchTitles(...own),
      originalLanguage: languageByIso(title.original_language ?? ""),
      versions,
      episodes,
      seasons: db
        .query<
          { number: number; monitored: number; dropped: Resolution | null },
          [number]
        >("SELECT number, monitored, dropped FROM seasons WHERE title_id = ?")
        .all(titleId)
        .map((r) => ({ ...r, monitored: r.monitored === 1 })),
      awaitingRelease:
        !isSeries &&
        title.monitored === 1 &&
        !releasedOn(dates, country) &&
        (title.release_seen_at === null || title.release_seen_at > at),
    };
  };
}
