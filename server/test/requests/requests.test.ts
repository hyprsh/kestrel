import { afterEach, describe, expect, test } from "bun:test";
import {
  fakeTmdb,
  fakeTvdb,
  stopFakes,
  tmdbKey,
  tvdbKey,
} from "../metadata/fake.ts";
import { startApp } from "../support.ts";

const running: { stop(): Promise<void> }[] = [];
afterEach(async () => {
  for (const app of running.splice(0)) await app.stop();
  await stopFakes();
});

async function start() {
  const tmdb = fakeTmdb();
  const tvdb = fakeTvdb();
  const app = startApp({
    config: {
      tmdbApiKey: tmdbKey,
      tvdbApiKey: tvdbKey,
      tmdbApiUrl: tmdb.apiBase,
      tmdbImageUrl: tmdb.imageBase,
      tvdbApiUrl: tvdb.apiBase,
    },
  });
  running.push(app);
  const call = await app.admin();
  await call("PATCH", "/settings/version-defaults", {
    movie: { hd: "hd-primary" },
    series: { hd: "hd-primary" },
  });
  return { ...app, call };
}

const movie = {
  source: "silo",
  source_request_id: "1",
  requester: { id: "u1", name: "Ada" },
  title: { kind: "movie", tmdb_id: 116149 },
};
const series = {
  source: "silo",
  source_request_id: "2",
  requester: { id: "u2", name: "Ben" },
  title: { kind: "series", tmdb_id: 1396 },
};

describe("requests", () => {
  test("asking again after the Title was removed adds it again", async () => {
    const { call } = await start();
    const first = (await call("POST", "/requests", movie)).body;
    await call("DELETE", `/titles/${first.title_id}`);

    const again = await call("POST", "/requests", movie);
    expect(again.status).toBe(201);
    expect(again.body.resolutions).toMatchObject([
      { resolution: "hd", status: "queued" },
    ]);
    const retry = await call("POST", "/requests", movie);
    expect([retry.status, retry.body.id]).toEqual([200, again.body.id]);
    expect((await call("GET", "/requests")).body.total).toBe(1);
  });

  test("a Movie is added and searched for, and a retry answers with the stored Request", async () => {
    const { call } = await start();
    const made = await call("POST", "/requests", movie);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      outcome: "accepted",
      title: "Paddington",
      has_poster: true,
      seasons: [],
    });
    // Silo keeps this id, and the Go version counted from 1: a new database must not give its ids out again.
    expect(made.body.id).toBeGreaterThan(1_000_000_000);
    expect(made.body.resolutions).toMatchObject([
      {
        resolution: "hd",
        profile_key: "hd-primary",
        status: "queued",
        status_label: "Searching",
        download: null,
      },
    ]);

    const again = await call("POST", "/requests", movie);
    expect([again.status, again.body.id]).toEqual([200, made.body.id]);

    const detail = await call("GET", `/titles/${made.body.title_id}`);
    expect(detail.body.requests).toMatchObject([
      { id: made.body.id, source: "silo", requester_name: "Ada" },
    ]);
    const log = await call("GET", "/events?kind=request");
    expect(log.body.items[0].message).toBe("Request from Ada via Silo");

    expect(
      (await call("GET", "/requests?status=open&requester=ADA")).body,
    ).toMatchObject({ total: 1, next_cursor: null });
    expect((await call("GET", "/requests?status=completed")).body.total).toBe(
      0,
    );
  });

  test("a filled Version reads completed, and stays so once the file is gone", async () => {
    const { call, store } = await start();
    const made = await call("POST", "/requests", movie);
    const version = made.body.resolutions[0].version_id;
    store.db.run(
      `INSERT INTO files (version_id, path, size, release_name, imported_at) VALUES (${version}, '/m.mkv', 1, 'r', 1)`,
    );
    expect(
      (await call("GET", `/requests/${made.body.id}`)).body.resolutions[0]
        .status,
    ).toBe("completed");
    store.db.run("DELETE FROM files");
    expect(
      (await call("GET", `/requests/${made.body.id}`)).body.resolutions[0]
        .status,
    ).toBe("completed");
    await call("DELETE", `/titles/${made.body.title_id}`);
    const gone = await call("GET", `/requests/${made.body.id}`);
    expect(gone.body).toMatchObject({
      title_id: null,
      title: "Paddington",
      resolutions: [
        { status: "failed", status_label: "Removed", version_id: null },
      ],
    });
  });

  test("what cannot be served is rejected, and evaluated again on a retry", async () => {
    const { call } = await start();
    const unknown = await call("POST", "/requests", {
      ...movie,
      title: { kind: "movie", tmdb_id: 424242 },
    });
    expect(unknown.body).toMatchObject({
      outcome: "rejected",
      reject_reason: "unknown_title",
      resolutions: [{ status: "failed", status_label: "Unknown title" }],
    });

    await call("PATCH", "/profiles/hd-original", { enabled: false });
    const asked = {
      ...movie,
      source_request_id: "3",
      resolutions: [{ resolution: "hd", profile_key: "hd-original" }],
    };
    const disabled = await call("POST", "/requests", asked);
    expect(disabled.body).toMatchObject({
      outcome: "rejected",
      reject_reason: "no_enabled_profile",
      title_id: null,
    });
    expect((await call("POST", "/requests", asked)).body.id).toBe(
      disabled.body.id,
    );
    await call("PATCH", "/profiles/hd-original", { enabled: true });
    const fixed = await call("POST", "/requests", asked);
    expect([fixed.status, fixed.body.outcome]).toEqual([201, "accepted"]);
    expect((await call("GET", "/requests?status=rejected")).body.total).toBe(1);
  });

  test("a Series asked a season at a time gets its first season, and a later ask only adds", async () => {
    const { call, store } = await start();
    const ahead = await call("POST", "/requests", {
      ...series,
      watch_ahead: true,
    });
    expect(ahead.body.seasons).toEqual([1]);
    const monitored = () =>
      store.db
        .query<{ number: number }, []>(
          "SELECT number FROM seasons WHERE monitored = 1 ORDER BY number",
        )
        .all()
        .map((s) => s.number);
    expect(monitored()).toEqual([1]);

    const later = await call("POST", "/requests", {
      ...series,
      source_request_id: "4",
      seasons: [2],
    });
    expect(later.body.seasons).toEqual([2]);
    expect(monitored()).toEqual([1, 2]);
    expect(
      (
        await call("POST", "/requests", {
          ...series,
          source_request_id: "5",
          seasons: [99],
        })
      ).status,
    ).toBe(422);

    const whole = await call("POST", "/requests", {
      ...series,
      source_request_id: "6",
    });
    expect(whole.body.seasons).toEqual([]);
    expect(monitored()).toContain(3);
  });

  test("Silo stops asking: Needs attention offers to dismiss or end the Request", async () => {
    const { call, store } = await start();
    const made = await call("POST", "/requests", movie);
    const rows = async () =>
      (await call("GET", "/attention")).body.rows.filter(
        (r: { kind: string }) => r.kind === "silo_silent",
      );
    expect(await rows()).toEqual([]);
    store.db.run(
      "UPDATE requests SET last_asked_at = last_asked_at - 25000000",
    );
    const [row] = await rows();
    expect(row).toMatchObject({
      id: `silo-silent-${made.body.id}`,
      message:
        "Silo stopped asking about the Request for Paddington for Ada. It may have been cancelled in Silo.",
    });

    // Reading it by id is Silo asking.
    await call("GET", `/requests?id=${made.body.id}`);
    expect(await rows()).toEqual([]);
    store.db.run(
      "UPDATE requests SET last_asked_at = last_asked_at - 25000000",
    );
    expect((await call("POST", `/attention/${row.id}/dismiss`)).status).toBe(
      204,
    );
    expect(await rows()).toEqual([]);

    expect((await call("POST", `/requests/${made.body.id}/end`)).status).toBe(
      204,
    );
    expect((await call("GET", `/requests/${made.body.id}`)).body).toMatchObject(
      { outcome: "rejected", reject_reason: null },
    );
    expect((await call("POST", `/requests/${made.body.id}/end`)).status).toBe(
      409,
    );
  });

  test("Watch-ahead needs a Silo instance", async () => {
    const { call } = await start();
    expect(
      (await call("PATCH", "/settings/silo", { watch_ahead: true })).status,
    ).toBe(422);
    expect(
      (await call("PATCH", "/settings/silo", { instance: "nothing" })).status,
    ).toBe(422);
    expect((await call("GET", "/settings/silo")).body).toEqual({
      watch_ahead: false,
      instance: null,
      from_config_file: false,
    });
  });

  test("a Title already here gets what it lacks: every episode for the whole Series, and monitoring for a Movie", async () => {
    const { call, store } = await start();
    const added = await call("POST", "/titles", {
      kind: "series",
      tmdb_id: 1396,
    });
    store.db.run(
      "UPDATE episodes SET monitored = 0 WHERE season = 2 AND number = 1",
    );
    const off = () =>
      store.db
        .query<{ n: number }, []>(
          "SELECT count(*) AS n FROM episodes WHERE season > 0 AND monitored = 0",
        )
        .get()!.n;
    // No seasons named, as null, is the whole Series.
    const whole = await call("POST", "/requests", { ...series, seasons: null });
    expect([whole.body.title_id, off()]).toEqual([added.body.id, 0]);

    const film = await call("POST", "/titles", {
      kind: "movie",
      tmdb_id: 116149,
    });
    await call("PATCH", `/titles/${film.body.id}`, { monitored: false });
    await call("POST", "/requests", movie);
    expect((await call("GET", `/titles/${film.body.id}`)).body.monitored).toBe(
      true,
    );
  });

  test("asking for UHD turns on the episodes a UHD Version had left out", async () => {
    const { call, store } = await start();
    const added = await call("POST", "/titles", {
      kind: "series",
      tmdb_id: 1396,
      versions: { hd: "hd-primary", uhd: "4k-primary" },
    });
    // As Adoption leaves a Series that is only partly in UHD.
    store.db.run("UPDATE episodes SET uhd = 0");
    store.db.run("UPDATE titles SET uhd_new_episodes = 0");
    const inUhd = () =>
      store.db
        .query<{ season: number }, []>(
          "SELECT DISTINCT season FROM episodes WHERE uhd = 1 ORDER BY season",
        )
        .all()
        .map((e) => e.season);
    const uhd = [{ resolution: "uhd" }];
    const title = async () =>
      (await call("GET", `/titles/${added.body.id}`)).body;

    await call("POST", "/requests", { ...series, source_request_id: "7" });
    expect(inUhd()).toEqual([]);
    // A Request that names no resolution does not ask for UHD, even where the default would add one.
    await call("PATCH", "/settings/version-defaults", {
      series: { hd: "hd-primary", uhd: "4k-primary" },
    });
    await call("POST", "/requests", { ...series, source_request_id: "10" });
    expect(inUhd()).toEqual([]);
    await call("POST", "/requests", {
      ...series,
      source_request_id: "8",
      resolutions: uhd,
      seasons: [2],
    });
    expect([inUhd(), (await title()).uhd_new_episodes]).toEqual([[2], false]);
    await call("POST", "/requests", {
      ...series,
      source_request_id: "9",
      resolutions: uhd,
    });
    expect([inUhd(), (await title()).uhd_new_episodes]).toEqual([
      [1, 2, 3],
      true,
    ]);
  });

  test("an empty list of seasons is the whole Series, and a rejection names no Title", async () => {
    const { call } = await start();
    const whole = await call("POST", "/requests", { ...series, seasons: [] });
    expect(whole.body).toMatchObject({ outcome: "accepted", seasons: [] });
    expect(
      (await call("GET", `/titles/${whole.body.title_id}`)).body.series_monitor,
    ).toBe("all");
    await call("PATCH", "/profiles/4k-original", { enabled: false });
    const rejected = await call("POST", "/requests", {
      ...series,
      source_request_id: "9",
      resolutions: [{ resolution: "uhd", profile_key: "4k-original" }],
    });
    expect(rejected.body).toMatchObject({
      outcome: "rejected",
      title_id: null,
    });
  });
});
