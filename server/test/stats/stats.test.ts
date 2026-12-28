import { describe, expect, test } from "bun:test";
import { fillTimes } from "../../src/stats/fill.ts";
import {
  bestIndexer,
  compute,
  median,
  periodsOf,
  responseTimes,
  storageOf,
  windowOf,
} from "../../src/stats/stats.ts";
import { testStore } from "../fakes.ts";

const day = 86_400_000;
const hour = 3_600_000;
// Saturday noon UTC; the 30-day range is 2026-10-02 to 2026-10-31.
const now = Date.UTC(2026, 9, 31, 12);
const at = (days: number, hours = 0) => now + days * day + hours * hour;

function rig() {
  const store = testStore();
  const run = (sql: string, ...args: (string | number | boolean | null)[]) =>
    store.db.query(sql).run(...args);
  for (const id of [1, 2])
    run(
      "INSERT INTO plugin_instances (id, contract, plugin_id, name, config) VALUES (?, 'indexer.v1', 'newznab', ?, '{}')",
      id,
      `Indexer ${id}`,
    );
  run(
    "INSERT INTO profiles (key, name, resolution, position, language_rule, original_language) VALUES ('hd-primary', 'HD', 'hd', 0, 'primary', 'offer')",
  );
  let n = 0;
  const grab = (
    indexer: number,
    state: string,
    updated: number,
    more: {
      failure?: string;
      size?: number;
      started?: number;
      done?: number;
      upgrade?: boolean;
      version?: number;
    } = {},
  ) =>
    Number(
      run(
        `INSERT INTO grabs (release_guid, release_name, indexer_id, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, failure,
                            download_started_at, download_done_at, is_upgrade, version_id, created_at, updated_at)
         VALUES (?1, 'x', ?2, ?3, ?4, 0, 0, '{}', '{}', ?1, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)`,
        `g${++n}`,
        indexer,
        `Indexer ${indexer}`,
        more.size ?? 100,
        state,
        more.failure ?? null,
        more.started ?? null,
        more.done ?? null,
        more.upgrade ? 1 : 0,
        more.version ?? null,
        updated,
      ).lastInsertRowid,
    );
  const search = (
    indexer: number,
    when: number,
    ok: boolean,
    fit: boolean,
    ms: number,
  ) =>
    run(
      "INSERT INTO indexer_searches (indexer_id, indexer_name, at, ok, fit, duration_ms) VALUES (?, ?, ?, ?, ?, ?)",
      indexer,
      `Indexer ${indexer}`,
      when,
      ok,
      fit,
      ms,
    );
  const title = (id: number, kind: "movie" | "series") => {
    run(
      `INSERT INTO titles (id, kind, tmdb_id, title, original_title, primary_title, root_folder, added_at, refreshed_at) VALUES (?1, ?2, ?1, 'T', 'T', 'T', '/m', 0, 0)`,
      id,
      kind,
    );
    run(
      "INSERT INTO versions (id, title_id, resolution, profile_key, added_at) VALUES (?1, ?1, 'hd', 'hd-primary', ?2)",
      id,
      at(-10),
    );
  };
  const file = (
    version: number,
    size: number,
    imported: number,
    more: {
      grab?: number;
      source?: string;
      modifier?: string;
      group?: string;
    } = {},
  ) =>
    run(
      "INSERT INTO files (version_id, grab_id, path, size, release_name, parsed_release, imported_at) VALUES (?, ?, ?, ?, 'x', ?, ?)",
      version,
      more.grab ?? null,
      `/f${++n}`,
      size,
      JSON.stringify({
        releaseGroup: more.group ?? "",
        quality: {
          quality: { source: more.source ?? "", modifier: more.modifier ?? "" },
        },
      }),
      imported,
    );
  return { store, run, grab, search, title, file };
}

describe("statistics", () => {
  test("the columns are days for 7 days, and weeks ending today for longer ranges", () => {
    expect(periodsOf(windowOf(now, 7), 7)).toHaveLength(7);
    const month = periodsOf(windowOf(now, 30), 30);
    expect(month.map((p) => (p.to - p.from) / day)).toEqual([2, 7, 7, 7, 7]);
    expect(median([])).toBeNull();
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  test("an empty database gives zeros and nothing else", () => {
    const r = compute(rig().store, now, 30, []);
    expect(r.grabs).toMatchObject({ imported: 0, failed: 0 });
    expect(r.grabs.perDay).toHaveLength(30);
    expect(r).toMatchObject({
      indexers: [],
      best: null,
      quality: [],
      releaseGroups: [],
      requests: { total: 0, median_fulfil_seconds: null },
    });
    expect(r.storage).toMatchObject({
      free_bytes: 0,
      growth_bytes_per_week: null,
      series_share: null,
      months_until_full: null,
    });
  });

  test("Grabs per day, indexers with their hits and answers, and the client’s speed", () => {
    const { store, grab, search } = rig();
    grab(1, "imported", at(0), {
      size: 1000,
      started: at(0, -1),
      done: at(0, -1) + 10_000,
    });
    grab(1, "failed", at(-1), { failure: "encrypted" });
    grab(2, "failed", at(-1), { failure: "import_rejected" });
    grab(1, "imported", at(-40));
    search(1, at(-1), true, true, 100);
    search(1, at(-1), true, false, 300);
    search(1, at(-1), false, false, 900);
    search(2, at(-2), true, false, 50);
    const r = compute(store, now, 30, []);
    expect(r.grabs).toMatchObject({ imported: 1, failed: 2 });
    expect(r.grabs.columns.at(-1)).toMatchObject({ imported: 1, failed: 2 });
    expect(r.indexers).toEqual([
      {
        id: 1,
        name: "Indexer 1",
        imported: 1,
        failed: 1,
        searches: 3,
        hitRate: 0.5,
        medianAnswerMs: 200,
      },
      {
        id: 2,
        name: "Indexer 2",
        imported: 0,
        failed: 1,
        searches: 1,
        hitRate: 0,
        medianAnswerMs: 50,
      },
    ]);
    expect(r.best).toBe(1);
    expect(r.client).toMatchObject({
      completed: 1,
      failed: 1,
      avgBytesPerSecond: 100,
      medianDownloadSeconds: 10,
    });
    expect(r.client.speed.at(-1)!.bytesPerSecond).toBe(100);
    expect(r.client.speed[0]!.bytesPerSecond).toBeNull();
    expect(responseTimes(store, at(-1, 1))).toEqual(new Map([[1, 200]]));
  });

  test("the best indexer needs a Hit rate of half", () => {
    const one = {
      id: 1,
      name: "a",
      imported: 9,
      failed: 0,
      searches: 1,
      hitRate: 0.4,
      medianAnswerMs: null,
    };
    expect(
      bestIndexer([one, { ...one, id: 2, imported: 1, hitRate: 0.5 }]),
    ).toBe(2);
    expect(bestIndexer([one])).toBeNull();
  });

  test("the Library, its quality per resolution, release groups and growth", () => {
    const { store, grab, title, file } = rig();
    title(1, "movie");
    title(2, "series");
    const g = grab(1, "imported", at(0));
    file(1, 300, at(0), { grab: g, source: "bluray", group: "GRP" });
    file(2, 100, at(0), { grab: g, source: "webdl", group: "GRP" });
    file(2, 100, at(0), { source: "webrip" });
    const r = compute(store, now, 7, [
      { path: "/a", free: 1000, total: 2000 },
      { path: "/b", free: 1000, total: 2000 },
    ]);
    expect(r.library).toEqual({ titles: 2, movies: 1, series: 1, bytes: 500 });
    expect(r.quality).toEqual([
      {
        resolution: "hd",
        files: 3,
        remux_bluray: 1,
        web_dl: 1,
        webrip_or_lower: 1,
      },
    ]);
    expect(r.releaseGroups).toEqual([{ name: "GRP", files: 2 }]);
    expect(r.storage).toMatchObject({
      free_bytes: 1000,
      total_bytes: 2000,
      growth_bytes_per_week: 400,
      series_share: 0.4,
    });
    expect(r.storage.disks).toHaveLength(2);
    expect(storageOf([], 0, 7, 0, 0).growth_bytes_per_week).toBeNull();
  });

  test("Requests are done once every resolution asked for holds a file", () => {
    const { store, run } = rig();
    const request = (id: number, who: string, filled: (number | null)[]) => {
      run(
        "INSERT INTO requests (id, source, source_request_id, requester_id, requester_name, outcome, created_at) VALUES (?1, 'plex', ?1, ?2, ?2, 'accepted', ?3)",
        id,
        who,
        at(-2),
      );
      filled.forEach((f, i) =>
        run(
          "INSERT INTO request_versions (request_id, resolution, filled_at) VALUES (?, ?, ?)",
          id,
          i ? "uhd" : "hd",
          f,
        ),
      );
    };
    request(1, "ann", [at(-2, 1), at(-2, 2)]);
    request(2, "ben", [at(-1), null]);
    request(3, "ann", []);
    expect(compute(store, now, 30, []).requests).toEqual({
      total: 3,
      searching: 2,
      median_fulfil_seconds: 7200,
      requesters: [
        { name: "ann", source: "Plex", requests: 2, done: 1 },
        { name: "ben", source: "Plex", requests: 1, done: 0 },
      ],
    });
  });

  test("time to fill runs from Wanted to the Import of the Grab, leaving Upgrades and Adopted files out", () => {
    const { store, run, grab, title, file } = rig();
    title(1, "movie");
    title(2, "series");
    run(
      "INSERT INTO title_release_dates (title_id, country, type, date) VALUES (1, 'US', 4, '2015-01-01')",
    );
    run("INSERT INTO seasons (title_id, number) VALUES (2, 1)");
    run(
      "INSERT INTO episodes (id, title_id, season, number, air_date) VALUES (1, 2, 1, 1, '2026-10-30')",
    );
    file(1, 1, at(-9), { grab: grab(1, "imported", at(-9), { version: 1 }) });
    file(1, 1, at(-8), {
      grab: grab(1, "imported", at(-8), { version: 1, upgrade: true }),
    });
    file(1, 1, at(-7));
    file(2, 1, at(0), { grab: grab(1, "imported", at(0), { version: 2 }) });
    run(
      "INSERT INTO file_episodes (file_id, version_id, episode_id) SELECT max(id), 2, 1 FROM files",
    );
    // The Movie was Wanted since its Version was added; the episode since it aired.
    expect(
      fillTimes(store, "US", at(-30), at(1)).sort((a, b) => a - b),
    ).toEqual([day, at(0) - Date.UTC(2026, 9, 30)].sort((a, b) => a - b));
  });
});
