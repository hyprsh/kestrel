// What the Library says of a Version's next search and of its Upgrades, held against what the searches really do.
import { expect, test } from "bun:test";
import type { Store } from "../../src/db/store.ts";
import { createDue, nextSearch } from "../../src/library/due.ts";
import type { Unit } from "../../src/library/rules.ts";
import { createProfiles } from "../../src/profiles/service.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";
import { startAcquire } from "./rig.ts";

const hour = 3_600_000;
const day = 24 * hour;

const parsed = (quality: string) =>
  JSON.stringify({ quality: { quality: { name: quality } } });

/** A file of the Version, for an episode or for the Movie. */
function file(
  { db }: Store,
  version: number,
  episode: number | null,
  score: number | null,
  { quality = "WEBDL-1080p", original = 0, misfit = 0 } = {},
): number {
  const id = Number(
    db
      .query(
        "INSERT INTO files (version_id, path, size, release_name, parsed_release, score, original_only, misfit, imported_at) VALUES (?, 'f.mkv', 1, 'f', ?, ?, ?, ?, 1000)",
      )
      .run(version, parsed(quality), score, original, misfit).lastInsertRowid,
  );
  if (episode !== null)
    db.query("INSERT INTO file_episodes VALUES (?, ?, ?)").run(
      id,
      version,
      episode,
    );
  return id;
}

function report({ db }: Store, version: number, file: number, episode: number) {
  db.query(
    "INSERT INTO reports (id, source, source_ref, version_id, target, category, reporter, message, status, note, created_at, updated_at) VALUES (1, 's', 'r', ?, 'episode', 'video', 'x', '', 'open', '', 0, 0)",
  ).run(version);
  db.query("INSERT INTO report_units VALUES (1, ?, ?)").run(episode, file);
}

/** Good enough at WEBDL-1080p, and from Score 100 on. */
const withCutoff = ({ db }: Store) =>
  db.run(
    "UPDATE profiles SET movie_cutoff = 'WEBDL-1080p', series_cutoff = 'WEBDL-1080p', upgrade_until = 100",
  );

test("the episodes below the Cutoff are the ones an Upgrade search looks for", async () => {
  const { acquire, add, call, store } = await startAcquire();
  const series = await add("series", 1396);
  const version: number = series.versions.hd.id;
  const path = `/titles/${series.id}`;
  const episodes = async () => {
    const { items } = (await call("GET", `${path}/episodes`)).body;
    return items as {
      id: number;
      season: number;
      number: number;
      versions: { hd: { cutoff: string | null } };
    }[];
  };
  const id = Object.fromEntries(
    (await episodes()).map((e) => [`${e.season}x${e.number}`, e.id]),
  );
  withCutoff(store);
  store.db.run("UPDATE episodes SET monitored = 1");
  file(store, version, id["1x1"]!, 100);
  file(store, version, id["1x2"]!, 99);
  file(store, version, id["1x3"]!, null);
  file(store, version, id["2x1"]!, 500, { original: 1 });
  report(store, version, file(store, version, id["2x2"]!, 500), id["2x2"]!);
  file(store, version, id["2x3"]!, 5);
  file(store, version, id["0x1"]!, 5);
  store.db
    .query("UPDATE episodes SET monitored = 0 WHERE id = ?")
    .run(id["2x3"]!);
  const cutoffs = async () =>
    Object.fromEntries(
      (await episodes()).map((e) => [
        `${e.season}x${e.number}`,
        e.versions.hd.cutoff,
      ]),
    );
  const ofVersion = async () => {
    const [row] = (await call("GET", "/titles")).body.items;
    const { hd } = (await call("GET", path)).body.versions;
    expect(row.versions.hd.cutoff).toBe(hd.cutoff);
    return hd.cutoff;
  };

  expect(await cutoffs()).toEqual({
    "0x1": null, // a Special is not searched on its own
    "1x1": "at",
    "1x2": "below",
    "1x3": "below",
    "2x1": "below",
    "2x2": "below",
    "2x3": null, // not monitored
    "3x1": null, // no file
  });
  expect(await ofVersion()).toBe("below");
  const out = await acquire.search(series.id, [version], { upgrade: true });
  expect(
    out.wanted[0]!.units.filter((u) => u.season > 0).map(
      (u) => `${u.season}x${u.episode}`,
    ),
  ).toEqual(["1x2", "1x3", "2x1", "2x2"]);

  // Only the unmonitored one and the Special are below now: nothing is left for an Upgrade search to ask for.
  store.db.run("UPDATE reports SET status = 'resolved'");
  store.db
    .query(
      "UPDATE files SET score = 100, original_only = 0 WHERE id NOT IN (SELECT file_id FROM file_episodes WHERE episode_id IN (?, ?))",
    )
    .run(id["2x3"]!, id["0x1"]!);
  expect(await ofVersion()).toBe("at");

  // What is Wanted is searched first, so no Upgrade is promised meanwhile.
  store.db.run("UPDATE files SET score = 5");
  store.db
    .query(
      "UPDATE files SET misfit = 1 WHERE id = (SELECT file_id FROM file_episodes WHERE episode_id = ?)",
    )
    .run(id["1x1"]!);
  expect((await cutoffs())["1x1"]).toBeNull();
  expect((await cutoffs())["1x2"]).toBe("below");
  expect(await ofVersion()).toBeNull();
  expect(
    (await acquire.search(series.id, [version], { upgrade: true })).searched,
  ).toEqual([]);
});

test("a Movie's file is below its Cutoff, at it, or neither", async () => {
  const { acquire, add, call, store } = await startAcquire();
  const { id, versions } = await add("movie", 116149);
  const version: number = versions.hd.id;
  const cutoff = async () => {
    const [row] = (await call("GET", "/titles")).body.items;
    const { hd } = (await call("GET", `/titles/${id}`)).body.versions;
    expect(row.versions.hd.cutoff).toBe(hd.cutoff);
    return hd.cutoff;
  };
  const looksFor = async () =>
    (await acquire.search(id, [version], { upgrade: true })).wanted.length > 0;
  expect(await cutoff()).toBeNull();

  file(store, version, null, 100);
  // Without a Cutoff Upgrades never stop, so there is none to be below.
  expect(await cutoff()).toBeNull();
  expect(await looksFor()).toBeTrue();

  withCutoff(store);
  expect([await cutoff(), await looksFor()]).toEqual(["at", false]);
  store.db
    .query("UPDATE files SET parsed_release = ?")
    .run(parsed("WEBDL-720p"));
  expect([await cutoff(), await looksFor()]).toEqual(["below", true]);

  store.db.run("UPDATE titles SET monitored = 0");
  expect(await cutoff()).toBeNull();
  store.db.run("UPDATE titles SET monitored = 1");
  store.db.run("UPDATE files SET misfit = 1");
  expect([await cutoff(), await looksFor()]).toEqual([null, false]);
});

test("a Version says when it is next searched, which is when the schedule has it due", async () => {
  const { add, app, call, store } = await startAcquire();
  const { id } = await add("movie", 116149);
  const due = createDue({
    store,
    profiles: createProfiles({
      store,
      history: app.history,
      snapshot: embeddedSnapshot,
    }),
  });
  const next = async () => {
    const [row] = (await call("GET", "/titles")).body.items;
    const { hd } = (await call("GET", `/titles/${id}`)).body.versions;
    expect(row.versions.hd.next_search_at).toBe(hd.next_search_at);
    return hd.next_search_at && Date.parse(hd.next_search_at);
  };
  const at = Date.now() + 4 * hour;
  const set = (value: number | null) =>
    store.db.query("UPDATE search_state SET next_missing_at = ?").run(value);

  set(at);
  expect(await next()).toBe(at);
  expect(due.missing(at - 1)).toEqual([]);
  expect(due.missing(at)).toHaveLength(1);
  set(null);
  expect(await next()).toBeNull();
  expect(due.missing(at)).toEqual([]);

  set(at);
  store.db.run("UPDATE titles SET monitored = 0");
  expect(await next()).toBeNull();
  store.db.run("UPDATE titles SET monitored = 1");
  store.db.run(
    "INSERT INTO grabs (title_id, version_id, release_guid, release_name, indexer_name, size, published_at, score, parsed, verdict, client_job_id, state, created_at, updated_at) SELECT title_id, id, 'x', 'x', 'x', 1, 0, 0, '{}', '{}', 'x', 'downloading', 0, 0 FROM versions",
  );
  expect(await next()).toBeNull();
  store.db.run("DELETE FROM grabs");
  expect(await next()).toBe(at);
  store.db.run("UPDATE title_release_dates SET date = '2999-01-01'");
  expect(await next()).toBeNull();
});

test("a Series Version's next search is the earliest of the seasons with something Wanted", () => {
  const now = 1000 * day;
  const unit = (season: number, over: Partial<Unit> = {}) => ({
    season,
    monitored: true,
    hasFile: false,
    released: now - 200 * day,
    addedAt: now - 100 * day,
    special: season === 0,
    ...over,
  });
  const row = (season: number, next: number | null, last = now - hour) => ({
    season,
    next_missing_at: next,
    last_missing_at: last,
  });
  const states = [
    row(1, now + 5 * hour),
    row(2, now + 9 * hour),
    row(3, now + hour),
  ];
  const filled = unit(3, { hasFile: true });
  const at = (...units: ReturnType<typeof unit>[]) =>
    nextSearch(states, units, now);

  expect(at(unit(1), unit(2), filled)).toBe(now + 5 * hour);
  expect(at(unit(2), filled)).toBe(now + 9 * hour);
  expect(at(filled, unit(1, { monitored: false }))).toBeNull();
  expect(at(unit(1, { released: now + day }))).toBeNull();
  // Specials have no search of their own.
  expect(at(unit(0))).toBeNull();
  // A Grab is fetching all that is Wanted; with more Wanted, the season it is in still brings the search for the rest.
  expect(at(unit(1, { grabbing: true }))).toBeNull();
  expect(at(unit(1, { grabbing: true }), unit(2))).toBe(now + 5 * hour);
  // One that aired after the last search is searched a day later, not when the old schedule says.
  expect(
    nextSearch(
      [row(1, now + 20 * day, now - 10 * day)],
      [unit(1, { released: now - hour })],
      now,
    ),
  ).toBe(now + 23 * hour);
  expect(nextSearch([row(1, null)], [unit(1)], now)).toBeNull();
});
