// Time to fill: how long a Movie or episode was Wanted before the Import of the Grab that filled it.
import type { Store } from "../db/store.ts";
import {
  clockOf,
  type EpisodeRecord,
  episodeColumns,
  group,
  holdings,
  movieReleased,
  type TitleRecord,
  type VersionRecord,
} from "../library/records.ts";
import { releasedOf } from "../library/rules.ts";
import type { ReleaseDate } from "../metadata/types.ts";

/**
 * The fills Imported in [from, to), in milliseconds from becoming Wanted (the later of the release and the Version's
 * adding) to the Import. Upgrades, and files that came in without a Grab, are not fills. A unit that was out only after
 * it was Imported is left out.
 */
export function fillTimes(
  { db }: Store,
  country: string,
  from: number,
  to: number,
): number[] {
  const all = <T>(sql: string, ...args: (string | number)[]) =>
    db.query<T, (string | number)[]>(sql).all(...args);
  const rows = all<{ versionId: number; episodeId: number | null; at: number }>(
    `SELECT f.version_id AS versionId, fe.episode_id AS episodeId, f.imported_at AS at
     FROM files f JOIN grabs g ON g.id = f.grab_id LEFT JOIN file_episodes fe ON fe.file_id = f.id
     WHERE g.is_upgrade = 0 AND f.imported_at >= ? AND f.imported_at < ?`,
    from,
    to,
  );
  if (!rows.length) return [];
  const ids = JSON.stringify(rows.map((r) => r.versionId));
  const versions = new Map(
    all<VersionRecord>(
      "SELECT * FROM versions WHERE id IN (SELECT value FROM json_each(?))",
      ids,
    ).map((v) => [v.id, v]),
  );
  const titles = new Map(
    all<TitleRecord>("SELECT * FROM titles").map((t) => [t.id, t]),
  );
  const dates = group(
    all<ReleaseDate & { title_id: number }>(
      "SELECT title_id, country, type, date, certification FROM title_release_dates",
    ),
    (d) => d.title_id,
  );
  const released = new Map<number, Map<number, number>>(); // Series -> episode -> released

  return rows.flatMap((r) => {
    const version = versions.get(r.versionId)!;
    const title = titles.get(version.title_id)!;
    let out: number | null | undefined;
    if (title.kind === "series") {
      let episodes = released.get(title.id);
      if (!episodes) {
        const own = all<EpisodeRecord>(
          `SELECT ${episodeColumns} FROM episodes WHERE title_id = ?`,
          title.id,
        );
        released.set(
          title.id,
          (episodes = releasedOf(
            own,
            holdings(db, { titleId: title.id }).filed,
            clockOf(title),
          )),
        );
      }
      out = episodes.get(r.episodeId!);
    } else {
      out = movieReleased(
        dates.get(title.id) ?? [],
        country,
        title.release_seen_at,
      );
    }
    if (out === null || out === undefined) return [];
    const wanted = Math.max(version.added_at, out);
    return r.at >= wanted ? [r.at - wanted] : [];
  });
}
