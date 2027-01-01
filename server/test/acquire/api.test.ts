// The acquire routes against a server with the real Newznab and SABnzbd adapters, pointed at stand-ins.
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { fakeTmdb, stopFakes, tmdbKey } from "../metadata/fake.ts";
import { startApp } from "../support.ts";
import { startProviders } from "./providers.ts";

const running: { stop(): unknown }[] = [];
afterEach(async () => {
  for (const app of running.splice(0).reverse()) await app.stop();
  await stopFakes();
});

const bluray = "Paddington.2014.1080p.BluRay.x264-GRP";
const web = "Paddington.2014.1080p.WEB-DL.DD5.1.H264-GRP";

async function start() {
  const tmdb = fakeTmdb();
  const providers = startProviders([bluray, web]);
  const app = startApp({
    config: {
      tmdbApiKey: tmdbKey,
      tmdbApiUrl: tmdb.apiBase,
      tmdbImageUrl: tmdb.imageBase,
    },
  });
  running.push(providers, app);
  const call = await app.admin();
  await call("PATCH", "/settings/version-defaults", {
    movie: { hd: "hd-primary" },
  });
  for (const [plugin_id, config] of [
    ["newznab", { url: providers.url, api_key: "k", search_gap_seconds: 0 }],
    ["sabnzbd", { url: `${providers.url}/sab/`, api_key: "k" }],
  ] as const) {
    const made = await call("POST", "/plugin-instances", {
      plugin_id,
      name: plugin_id,
      config,
    });
    if (made.status !== 201) throw new Error(JSON.stringify(made.body));
  }
  return { ...app, call, providers };
}

async function until<T>(
  get: () => Promise<T>,
  done: (value: T) => boolean,
): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = await get();
    if (done(value)) return value;
    await Bun.sleep(10);
  }
  throw new Error("timed out");
}

describe("the acquire API", () => {
  test("a manual search says when it was made and how many indexers it asked, and ends when the person leaves", async () => {
    const { call, providers } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    const path = `/titles/${movie.id}/versions/hd/releases`;
    let searches = 0;
    providers.hooks.search = async () => void searches++;
    const first = await call("GET", path);
    expect(first.body).toMatchObject({ failures: [], indexers_asked: 1 });
    const again = await call("GET", path);
    expect(again.body.searched_at).toBe(first.body.searched_at);
    expect(searches).toBe(1);

    const { id } = first.body.items[0];
    expect(first.body.items[0].grab_id).toBeNull();
    const grabbed = await call("POST", `${path}/${id}/grab`, {});
    expect((await call("GET", path)).body.items[0].grab_id).toBe(
      grabbed.body.grab_id,
    );
    expect(searches).toBe(1);

    const reached = Promise.withResolvers<void>();
    const dropped = Promise.withResolvers<void>();
    providers.hooks.search = async (request) => {
      reached.resolve();
      await new Promise<void>((resolve) =>
        request.signal.addEventListener("abort", () => resolve()),
      );
      dropped.resolve();
    };
    const leave = new AbortController();
    const left = call(
      "GET",
      `${path}?fresh=true`,
      undefined,
      {},
      leave.signal,
    ).catch(() => "left");
    await reached.promise;
    leave.abort();
    expect(await left).toBe("left");
    await dropped.promise;
  });

  test("lists Releases, grabs one, shows it in the queue and cancels it onto the Blocklist", async () => {
    const { call, providers } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;

    const found = await call("GET", `/titles/${movie.id}/versions/hd/releases`);
    expect(found.status).toBe(200);
    expect(found.body.items.map((i: { name: string }) => i.name)).toEqual([
      bluray,
      web,
    ]);
    expect(found.body.items[0]).toMatchObject({
      fits: "this_version",
      rejections: [],
      series: null,
      covers: [{ episode: null, state: "wanted", file_score: null }],
    });

    const grabbed = await call(
      "POST",
      `/titles/${movie.id}/versions/hd/releases/${found.body.items[1].id}/grab`,
      {},
    );
    expect(grabbed.status).toBe(201);
    expect(providers.added).toEqual([web]);
    expect(
      (
        await call(
          "POST",
          `/titles/${movie.id}/versions/hd/releases/${found.body.items[1].id}/grab`,
          {},
        )
      ).status,
    ).toBe(409);
    expect(
      (await call("GET", `/titles/${movie.id}`)).body.versions.hd.state,
    ).toBe("downloading");

    const queue = await call("GET", "/queue");
    expect(queue.body.items).toMatchObject([
      {
        grab: {
          id: grabbed.body.grab_id,
          title: "Paddington",
          resolution: "hd",
          release_name: web,
        },
        stuck: null,
      },
    ]);

    expect(
      (await call("GET", `/grabs/${grabbed.body.grab_id}/steps`)).body,
    ).toMatchObject({
      grab_id: grabbed.body.grab_id,
      grabbed_by: "by_hand",
      ended_at: null,
      files: [],
      quality: "WEBDL-1080p",
      video_codec: "H.264",
      hdr: null,
      release_group: "GRP",
      blocklist_id: null,
      why: { covers_wanted: 1, replaces_files: 0, score_delta: 0 },
      replaced: null,
    });
    expect((await call("GET", "/grabs/99/steps")).status).toBe(404);

    expect(
      (
        await call("POST", `/grabs/${grabbed.body.grab_id}/cancel`, {
          blocklist: true,
        })
      ).status,
    ).toBe(204);
    // The next best Release is grabbed at once.
    await until(
      async () => providers.added,
      (added) => added.length === 2,
    );
    expect(providers.added).toEqual([web, bluray]);
    const blocked = await call("GET", "/blocklist");
    expect(blocked.body.items).toMatchObject([
      { release_name: web, title: "Paddington", grab_id: null },
    ]);
    expect(
      (await call("DELETE", `/blocklist/${blocked.body.items[0].id}`)).status,
    ).toBe(204);
    expect((await call("GET", "/blocklist")).body.items).toEqual([]);
    expect((await call("GET", "/grabs")).body.items).toMatchObject([
      { release_name: bluray, state: "sent" },
    ]);
  });

  test("narrows the Grab history and counts it", async () => {
    const { call, store } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    const found = await call("GET", `/titles/${movie.id}/versions/hd/releases`);
    const { grab_id } = (
      await call(
        "POST",
        `/titles/${movie.id}/versions/hd/releases/${found.body.items[1].id}/grab`,
        {},
      )
    ).body;
    const ended = Date.parse("2026-03-04T12:00:00Z");
    store.db.run(
      "UPDATE grabs SET state = 'failed', failure = 'download_failed', updated_at = ?",
      [ended],
    );
    store.db.run(
      "INSERT INTO blocklist (release_name, guid, published_at, size, reason, grab_id, created_at) VALUES ('x', 'g', 0, 1, 'download failed', ?, 0)",
      [grab_id],
    );

    const ids = async (query: string) =>
      (await call("GET", `/grabs?${query}`)).body.items.map(
        (g: { id: number }) => g.id,
      );
    const indexer = store.db
      .query<{ id: number }, []>("SELECT indexer_id AS id FROM grabs")
      .get()!.id;
    const match = [
      "state=failed&state=imported",
      "q=paddington+web-dl",
      "kind=movie",
      "resolution=hd",
      `grab=${grab_id}`,
      `indexer=${indexer}`,
      "day=2026-03-04",
      "from=2026-03-01&to=2026-03-04",
    ];
    for (const query of match)
      expect([query, await ids(query)]).toEqual([query, [grab_id]]);
    const miss = [
      "state=imported",
      "q=paddington+nothing",
      "kind=series",
      "resolution=uhd",
      "grab=999",
      "indexer=999",
      "day=2026-03-05",
      "to=2026-03-03",
      "from=2026-03-05",
    ];
    for (const query of miss)
      expect([query, await ids(query)]).toEqual([query, []]);
    expect((await call("GET", "/grabs")).body.items).toMatchObject([
      { blocklist_reason: "download failed" },
    ]);

    expect((await call("GET", "/grabs/summary")).body).toEqual({
      imported: 0,
      failed: 1,
      oldest: "2026-03-04T12:00:00.000Z",
    });
    expect((await call("GET", "/grabs/summary?resolution=uhd")).body).toEqual({
      imported: 0,
      failed: 0,
      oldest: null,
    });
  });

  test("a retried Import starts at once, and a bad date in the history filter is refused", async () => {
    const { app, call, store } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    const found = await call("GET", `/titles/${movie.id}/versions/hd/releases`);
    const { grab_id } = (
      await call(
        "POST",
        `/titles/${movie.id}/versions/hd/releases/${found.body.items[1].id}/grab`,
        {},
      )
    ).body;
    store.db.run(
      "UPDATE grabs SET state = 'importing', stalled_reason = 'disk full', stalled_since = 1",
    );
    const kick = spyOn(app.jobs, "kick");
    expect((await call("POST", `/grabs/${grab_id}/retry-import`)).status).toBe(
      204,
    );
    expect(kick).toHaveBeenCalledWith("import");

    for (const query of ["day=foo", "from=2026-3-4", "to=2026-13-01"])
      expect([query, (await call("GET", `/grabs?${query}`)).status]).toEqual([
        query,
        422,
      ]);

    store.db.run(
      "INSERT INTO blocklist (release_name, guid, published_at, size, reason, grab_id, created_at) VALUES ('x', 'g', 0, 1, 'r', ?, 0)",
      [grab_id],
    );
    const [blocked] = (await call("GET", "/blocklist")).body.items;
    expect((await call("DELETE", `/blocklist/${blocked.id}`)).status).toBe(204);
    expect(
      (await call("GET", "/events?kind=blocklist_removed")).body.items,
    ).toMatchObject([{ grab_id }]);
  });

  test("says what the search sweep found due, did and will do", async () => {
    const { app, call } = await start();
    await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 });
    expect((await call("GET", "/search/status")).body).toMatchObject({
      pass: null,
      last_pass: null,
      due: { versions: 0, episodes: 0, upgrades: 0 },
      upgrades_per_pass: 5,
    });

    await app.jobs.pass("search");
    const status = (await call("GET", "/search/status")).body;
    expect(status).toMatchObject({
      pass: null,
      due: { versions: 0 },
      last_pass: { searched: 1, grabbed: 1, releases_seen: 2, upgrades: 0 },
    });
    expect(status.indexers).toMatchObject([
      {
        name: "newznab",
        search_used: 1,
        search_max: null,
        gap_widened: false,
        held: null,
      },
    ]);
  });

  test("Search now runs in the background, and Pause Grabs holds it back", async () => {
    const { app, call, providers, store } = await start();
    expect(
      (await call("PATCH", "/settings/pause-grabs", { paused: true })).body,
    ).toEqual({ paused: true, from_config_file: false });
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    expect(
      (await call("POST", `/titles/${movie.id}/versions/hd/search`, {})).status,
    ).toBe(202);
    const searched = () =>
      call("GET", "/events?routine=true").then(
        (r) =>
          r.body.items.map((e: { message: string }) => e.message) as string[],
      );
    await until(searched, (messages) =>
      messages.includes(
        "Searched by hand in HD: nothing to grab while Grabs are paused",
      ),
    );
    const event = (await call("GET", "/events?routine=true&kind=search")).body
      .items[0];
    expect(event.data).toEqual({
      scope: "",
      resolution: "hd",
      releases: 2,
      grabbed: 0,
      held_back: true,
      result: "nothing_fit",
    });
    expect(providers.added).toEqual([]);

    await call("PATCH", "/settings/pause-grabs", { paused: false });
    // Switching it off made the Version due again; the loops do not run in a test.
    await app.jobs.pass("search");
    // Asked again for what it is, it says nothing new.
    await call("PATCH", "/settings/pause-grabs", { paused: false });
    const switched = (await call("GET", "/events")).body.items.filter(
      (e: { kind: string }) => /grabs_|settings/.test(e.kind),
    );
    expect(
      switched
        .slice(0, 2)
        .map((e: { kind: string; message: string }) => [e.kind, e.message]),
    ).toEqual([
      ["grabs_resumed", "Grabs resumed"],
      ["grabs_paused", "Grabs paused"],
    ]);
    expect(switched[0].trigger).toMatchObject({ kind: "person" });
    expect(JSON.stringify(switched)).not.toContain("pause_grabs");
    expect(providers.added).toEqual([bluray]);
    expect(store.db.query("SELECT count(*) AS n FROM grabs").get()).toEqual({
      n: 1,
    });
    expect((await call("POST", "/wanted/search", undefined)).status).toBe(202);
  });

  test("says on the stream what a Search now came to, under the id it answered with", async () => {
    const { app, call } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    const { key } = (await call("POST", "/api-key", {})).body;
    const stream = await fetch(new URL("/api/v2/stream", app.server.url), {
      headers: { "X-Api-Key": key },
    });
    const reader = stream
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let seen = (await reader.read()).value!;
    const { search_id } = (
      await call("POST", `/titles/${movie.id}/versions/hd/search`, {})
    ).body;
    while (!/event: search_finished\ndata: .*\n\n/.test(seen))
      seen += (await reader.read()).value;
    await reader.cancel();
    const frame = JSON.parse(
      /event: search_finished\ndata: (.*)\n/.exec(seen)![1]!,
    );
    expect(frame).toEqual({
      search_id,
      title_id: movie.id,
      version_id: movie.versions.hd.id,
      title: "Paddington",
      upgrade: false,
      outcome: "grabbed",
      grabbed: [bluray],
      error: null,
    });
  });

  test("says a Search now with no indexer to ask failed, not that it found nothing", async () => {
    const { app, call, store } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    store.db.run(
      "UPDATE plugin_instances SET enabled = 0 WHERE plugin_id = 'newznab'",
    );
    const { key } = (await call("POST", "/api-key", {})).body;
    const stream = await fetch(new URL("/api/v2/stream", app.server.url), {
      headers: { "X-Api-Key": key },
    });
    const reader = stream
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let seen = (await reader.read()).value!;
    await call("POST", `/titles/${movie.id}/versions/hd/search`, {});
    while (!/event: search_finished\ndata: .*\n\n/.test(seen))
      seen += (await reader.read()).value;
    await reader.cancel();
    expect(
      JSON.parse(/event: search_finished\ndata: (.*)\n/.exec(seen)![1]!),
    ).toMatchObject({ outcome: "failed", error: "No indexer is enabled" });
  });

  test("tells an Upgrade search with nothing to upgrade from one that found nothing better", async () => {
    const { app, call, store } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    const { key } = (await call("POST", "/api-key", {})).body;
    const upgrade = async () => {
      const stream = await fetch(new URL("/api/v2/stream", app.server.url), {
        headers: { "X-Api-Key": key },
      });
      const reader = stream
        .body!.pipeThrough(new TextDecoderStream())
        .getReader();
      let seen = (await reader.read()).value!;
      await call("POST", `/titles/${movie.id}/versions/hd/search`, {
        upgrade: true,
      });
      while (!/event: search_finished\ndata: .*\n\n/.test(seen))
        seen += (await reader.read()).value;
      await reader.cancel();
      return JSON.parse(/event: search_finished\ndata: (.*)\n/.exec(seen)![1]!);
    };
    const nothing = {
      upgrade: true,
      outcome: "nothing_to_upgrade",
      grabbed: [],
      error: null,
    };
    // Not filled yet, so there is no file to upgrade.
    expect(await upgrade()).toMatchObject(nothing);

    store.db.run(
      `INSERT INTO files (version_id, path, size, release_name, score, imported_at) VALUES (${movie.versions.hd.id}, '/p.mkv', 1, 'p', 1000000, 1)`,
    );
    expect(await upgrade()).toMatchObject({ upgrade: true, outcome: "none" });

    // At its Cutoff, and with no indexer to ask: there was nothing to upgrade, which is no failure.
    const limit = { min: null, max: null };
    const unset = { qualities: null, cutoff: null };
    await call("PATCH", "/profiles/hd-primary", {
      overlay: {
        min_score: null,
        upgrade_until: 1000,
        movies: unset,
        series: unset,
        movie_size: limit,
        episode_size: limit,
      },
    });
    store.db.run(
      "UPDATE plugin_instances SET enabled = 0 WHERE plugin_id = 'newznab'",
    );
    expect(await upgrade()).toMatchObject(nothing);
  });

  test("counts Search now as the Version’s search", async () => {
    const { call, store } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    await call("POST", `/titles/${movie.id}/versions/hd/search`, {});
    await until(
      async () =>
        store.db
          .query<{ fresh: number }, []>("SELECT fresh FROM search_state")
          .get()!.fresh,
      (fresh) => fresh === 0,
    );
  });

  test("refuses what it cannot find", async () => {
    const { call } = await start();
    expect((await call("GET", "/titles/99/versions/hd/releases")).status).toBe(
      404,
    );
    expect((await call("GET", "/grabs/99")).status).toBe(404);
    expect((await call("POST", "/grabs/99/cancel", {})).status).toBe(404);
    // A button in Needs attention with nothing to say sends no body.
    expect((await call("POST", "/grabs/99/cancel")).status).toBe(404);
    expect((await call("POST", "/grabs/99/discard", undefined)).status).toBe(
      404,
    );
    expect((await call("DELETE", "/blocklist/99")).status).toBe(404);
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    const gone = await call(
      "POST",
      `/titles/${movie.id}/versions/hd/releases/nothing/grab`,
      {},
    );
    expect([gone.status, gone.body.code]).toEqual([409, "release_expired"]);
  });
});

describe("Needs attention and bulk changes", () => {
  test("one row per reason Imports stall, with a way to retry or discard them", async () => {
    const { call, store, providers } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    const found = await call("GET", `/titles/${movie.id}/versions/hd/releases`);
    await call(
      "POST",
      `/titles/${movie.id}/versions/hd/releases/${found.body.items[0].id}/grab`,
      {},
    );
    store.db.run(
      "UPDATE grabs SET state = 'importing', stalled_reason = 'disk full', stalled_since = 1000",
    );

    const attention = (await call("GET", "/attention")).body;
    expect(attention.originals).toEqual({ count: 0, items: [] });
    const row = attention.rows.find(
      (r: { kind: string }) => r.kind === "stalled_imports",
    );
    expect(row).toMatchObject({
      id: "stalled-disk full",
      count: 1,
      message: `Import of ${providers.added[0]} stalled · disk full`,
    });
    expect(row.actions.map((a: { key: string }) => a.key)).toEqual([
      "retry",
      "discard",
      "log",
    ]);

    expect(
      (await call("POST", "/stalled-imports/retry", { reason: "disk full" }))
        .status,
    ).toBe(204);
    expect(
      store.db
        .query<{ next_import_at: number }, []>(
          "SELECT next_import_at FROM grabs",
        )
        .get()!.next_import_at,
    ).toBeGreaterThan(0);
    expect((await call("POST", "/stalled-imports/discard", {})).status).toBe(
      204,
    );
    expect(store.db.query("SELECT state, failure FROM grabs").get()).toEqual({
      state: "failed",
      failure: "discarded",
    });
  });

  test("changes many Titles, answering for each", async () => {
    const { call } = await start();
    const movie = (
      await call("POST", "/titles", { kind: "movie", tmdb_id: 116149 })
    ).body;
    const bulk = async (body: Record<string, unknown>) =>
      (
        await call("POST", "/titles/bulk", {
          title_ids: [movie.id, 99],
          ...body,
        })
      ).body.items;

    expect(await bulk({ action: "monitor", monitored: false })).toMatchObject([
      { outcome: "changed" },
      { outcome: "skipped", reason: "not_found" },
    ]);
    expect(await bulk({ action: "monitor", monitored: false })).toMatchObject([
      { reason: "unchanged" },
      {},
    ]);
    expect(await bulk({ action: "search" })).toMatchObject([
      { reason: "nothing_wanted" },
      {},
    ]);
    expect(
      await bulk({
        action: "add_version",
        resolution: "hd",
        profile_key: "hd-primary",
      }),
    ).toMatchObject([{ reason: "slot_taken" }, {}]);
    expect(await bulk({ action: "freeze", frozen: true })).toMatchObject([
      { outcome: "changed" },
      {},
    ]);
    expect(await bulk({ action: "refresh" })).toMatchObject([
      { reason: "frozen" },
      {},
    ]);
    expect(await bulk({ action: "remove" })).toMatchObject([
      { outcome: "changed" },
      {},
    ]);
    expect((await call("GET", `/titles/${movie.id}`)).status).toBe(404);
    expect(
      (
        await call("POST", "/titles/bulk", {
          title_ids: [movie.id],
          action: "add_version",
          resolution: "hd",
          profile_key: "nope",
        })
      ).status,
    ).toBe(422);
  });
});
