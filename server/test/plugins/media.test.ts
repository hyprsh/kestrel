import { describe, expect, test } from "bun:test";
import { jellyfin } from "../../src/plugins/adapters/jellyfin.ts";
import { plex } from "../../src/plugins/adapters/plex.ts";
import { silo } from "../../src/plugins/adapters/silo.ts";
import type { Change } from "../../src/plugins/media-server.ts";
import type { Connection } from "../../src/plugins/plugin.ts";
import { deadUrl, serve } from "../fakes.ts";

const fixture = (name: string) =>
  Bun.file(`${import.meta.dir}/testdata/${name}`);

interface Call {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Headers;
  body: unknown;
}
let calls: Call[] = [];
let answer: (call: Call) => Response = () => new Response();
const url = serve(async (request, at) => {
  const text = await request.text();
  const call = {
    method: request.method,
    path: at.pathname,
    query: Object.fromEntries(at.searchParams),
    headers: request.headers,
    body: text ? JSON.parse(text) : null,
  };
  calls.push(call);
  return answer(call);
});
const serving = (next: typeof answer) => {
  answer = next;
  calls = [];
};
const conn = (config: Record<string, unknown>): Connection => ({
  id: 1,
  config: { url, ...config },
});
const changes: Change[] = [
  { path: "/media/movies/A (2020)", kind: "created" },
  { path: "/media/tv/B", kind: "deleted" },
];

describe("jellyfin", () => {
  const c = conn({ api_key: "jf-secret" });

  test("tests with the key and sends each change’s type", async () => {
    serving((call) =>
      call.path === "/System/Info"
        ? new Response(fixture("jellyfin/system_info.json"))
        : new Response(null, { status: 204 }),
    );
    expect((await jellyfin.test(c)).message).toStartWith("Jellyfin ");
    await jellyfin.refresh(c, [...changes, { path: "/x", kind: "modified" }]);
    expect(calls[1]!.headers.get("Authorization")).toBe(
      'MediaBrowser Token="jf-secret"',
    );
    expect(calls[1]!.body).toEqual({
      Updates: [
        { Path: "/media/movies/A (2020)", UpdateType: "Created" },
        { Path: "/media/tv/B", UpdateType: "Deleted" },
        { Path: "/x", UpdateType: "Modified" },
      ],
    });
  });

  test.each([
    [401, "auth"],
    [429, "rate_limited"],
    [500, "unavailable"],
  ])("HTTP %i is %s", async (status, code) => {
    serving(() => new Response("", { status }));
    await expect(jellyfin.test(c)).rejects.toMatchObject({ code });
  });

  test("something else, or nothing, is unavailable", async () => {
    serving(() => new Response("<html>"));
    await expect(jellyfin.test(c)).rejects.toMatchObject({
      code: "unavailable",
    });
    await expect(
      jellyfin.test(conn({ url: deadUrl(), api_key: "k" })),
    ).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("plex", () => {
  const c = conn({ token: "plex-secret" });
  const sections = (call: Call) =>
    call.path === "/library/sections"
      ? new Response(fixture("plex/sections.json"))
      : new Response();

  test("counts the sections", async () => {
    serving(sections);
    expect((await plex.test(c)).message).toMatch(
      /^Plex \(\d+ library sections?\)$/,
    );
    expect(calls[0]!.headers.get("X-Plex-Token")).toBe("plex-secret");
  });

  test("scans the section holding each folder, and names the ones none holds", async () => {
    const { MediaContainer } = await fixture("plex/sections.json").json();
    const [first] = MediaContainer.Directory;
    const inside = `${first.Location[0].path}/Title`;
    serving(sections);
    await expect(
      plex.refresh(c, [
        { path: "/nowhere/x", kind: "created" },
        { path: inside, kind: "created" },
        { path: `${first.Location[0].path}-other/x`, kind: "created" },
      ]),
    ).rejects.toMatchObject({
      code: "not_found",
      message: `no Plex library section contains /nowhere/x, ${first.Location[0].path}-other/x`,
    });
    expect(calls.slice(1).map((call) => [call.path, call.query.path])).toEqual([
      [`/library/sections/${first.key}/refresh`, inside],
    ]);
  });
});

describe("silo", () => {
  const c = conn({ api_key: "sa_secret" });

  test("proves the key by scanning a path no library holds", async () => {
    serving(() => new Response("", { status: 404 }));
    expect((await silo.test(c)).message).toBe("Silo accepted the API key");
    expect(calls[0]).toMatchObject({
      method: "POST",
      path: "/api/v2/scan",
      body: { path: "/kestrel-connection-test" },
    });
    serving(() => new Response("", { status: 403 }));
    await expect(silo.test(c)).rejects.toMatchObject({ code: "auth" });
  });

  test("scans once per folder, and a rate limit ends the batch", async () => {
    serving(() => new Response(fixture("silo/scan.json")));
    await silo.refresh(c, changes);
    expect(calls.map((call) => call.body)).toEqual(
      changes.map(({ path }) => ({ path })),
    );
    serving(
      () => new Response("", { status: 429, headers: { "Retry-After": "5" } }),
    );
    await expect(silo.refresh(c, changes)).rejects.toMatchObject({
      code: "rate_limited",
      retryAfterMs: 5000,
    });
    expect(calls).toHaveLength(1);
  });

  const history = (profiles: unknown) => (call: Call) => {
    if (call.path === "/api/v2/profiles")
      return profiles
        ? Response.json(profiles)
        : new Response(fixture("silo/profiles.json"));
    if (call.path === "/api/v2/admin/playback-history")
      return new Response(
        fixture(`silo/history_page${call.query.cursor ? 2 : 1}.json`),
      );
    const id = call.path.split("/").at(-1)!;
    if (id.includes("gone")) return new Response("", { status: 404 });
    return new Response(
      fixture(
        id.startsWith("series") || id.startsWith("show")
          ? "silo/show.json"
          : "silo/episode.json",
      ),
    );
  };

  test("pages the history and lists every play oldest first", async () => {
    serving(history(null));
    const plays = await silo.plays(c, Date.UTC(2026, 0, 1));
    expect(plays.items.map((p) => p.endedAt)).toEqual(
      plays.items.map((p) => p.endedAt).toSorted((a, b) => a - b),
    );
    expect(plays.through).toBeGreaterThanOrEqual(plays.items.at(-1)!.endedAt);
    expect(plays.items.find((p) => p.kind === "movie")).toMatchObject({
      ref: "s4",
      account: "u1",
      profile: "p1",
      profileName: "Ann",
      itemKey: "movie-1",
      season: null,
      completed: true,
      playedSeconds: 9000,
      fileKey: "f9",
    });
    const reads = calls.filter(
      (call) => call.path === "/api/v2/admin/playback-history",
    );
    // Unfinished plays are read too.
    expect(
      reads.map((call) => [
        call.query.limit,
        call.query.completed,
        call.query.ended_after,
        !!call.query.cursor,
      ]),
    ).toEqual([
      ["200", undefined, "2026-01-01T00:00:00Z", false],
      ["200", undefined, "2026-01-01T00:00:00Z", true],
    ]);
    serving(history(null));
    await silo.plays(c, 0);
    expect(calls[0]!.query.ended_after).toBeUndefined();
  });

  test("lists what each profile of the key's account marked or imported", async () => {
    const row = (media_item_id: string) => ({
      media_item_id,
      updated_at: "2026-02-01T00:00:00Z",
      completed: true,
    });
    serving((call) => {
      if (call.path === "/api/v2/profiles")
        return Response.json({
          items: [{ id: "a", name: "Ann" }, { id: "b" }],
        });
      return Response.json(
        call.query.cursor
          ? { items: [row("older")] }
          : {
              items: [
                row("film"),
                { media_item_id: "unseen", updated_at: "2026-02-01T00:00:00Z" },
              ],
              page: { has_more: true, next_cursor: "2" },
            },
      );
    });
    const marks = await silo.marks(c);
    expect(marks.map((m) => m.ref)).toEqual([
      "mark:a:film",
      "mark:a:older",
      "mark:b:film",
      "mark:b:older",
    ]);
    expect(marks[0]).toMatchObject({ profileName: "Ann", completed: true });
    expect(
      calls
        .filter((call) => call.path === "/api/v2/progress")
        .map((call) => call.headers.get("X-Profile-Id")),
    ).toEqual(["a", "a", "b", "b"]);
  });

  test("lists what is on the watchlist of every profile on every account", async () => {
    const base = "/api/v2/admin/users";
    const last = { has_more: false };
    const pages: Record<string, unknown> = {
      [base]: {
        items: [{ id: "1" }],
        page: { has_more: true, next_cursor: "2" },
      },
      [`${base}?2`]: { items: [{ id: "7" }], page: last },
      [`${base}/1/profiles`]: { items: [{ id: "a" }, { id: "b" }], page: last },
      [`${base}/7/profiles`]: { items: [{ id: "c" }], page: last },
      [`${base}/1/profiles/a/catalog`]: {
        items: [{ type: "movie", tmdb_id: "603" }],
        page: { has_more: true, next_cursor: "2" },
      },
      [`${base}/1/profiles/a/catalog?2`]: {
        items: [{ type: "series", tvdb_id: "81189", tmdb_id: "1396" }],
        page: last,
      },
      [`${base}/1/profiles/b/catalog`]: { items: [], page: last },
      [`${base}/7/profiles/c/catalog`]: {
        items: [{ type: "movie", tmdb_id: "27205" }],
        page: last,
      },
    };
    const keyOf = (call: Call) =>
      call.path + (call.query.cursor ? `?${call.query.cursor}` : "");
    serving((call) => Response.json(pages[keyOf(call)]));
    expect(await silo.watchlist(c)).toEqual([
      { kind: "movie", tmdbId: 603, tvdbId: null },
      { kind: "series", tmdbId: 1396, tvdbId: 81189 },
      { kind: "movie", tmdbId: 27205, tvdbId: null },
    ]);
    const asked = calls.find((call) => call.path.endsWith("/a/catalog"))!;
    expect(asked.query.type).toBe("video");
    expect(JSON.parse(asked.query.groups!)).toEqual([
      {
        match: "all",
        rules: [{ field: "in_watchlist", op: "is", value: true }],
      },
    ]);

    // Nothing that stops short may read as a shorter watchlist.
    const all = { ...pages };
    for (const key of Object.keys(all))
      for (const broken of [
        new Response("", { status: 404 }),
        Response.json({}),
        Response.json({ items: [] }),
        Response.json({ items: [], page: { has_more: true } }),
      ]) {
        serving((call) =>
          keyOf(call) === key ? broken : Response.json(all[keyOf(call)]),
        );
        await expect(silo.watchlist(c)).rejects.toMatchObject({
          code: "unavailable",
        });
      }
    serving((call) =>
      Response.json(
        call.path.endsWith("/a/catalog")
          ? { items: [{ tmdb_id: "603" }], page: last }
          : all[keyOf(call)],
      ),
    );
    await expect(silo.watchlist(c)).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  test("looks items up as a profile that sees everything", async () => {
    serving(history({ items: [{ id: "kid", is_child: true }, { id: "all" }] }));
    await silo.catalog(c)("show-1");
    expect(calls.at(-1)!.headers.get("X-Profile-Id")).toBe("all");
    serving(history({ items: [{ id: "kid", is_child: true }] }));
    await expect(silo.catalog(c)("show-1")).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  test("waits out a rate limit and carries on reading", async () => {
    const answer = history(null);
    let limited = 0;
    serving((call) =>
      limited++ % 2 === 0
        ? new Response("", { status: 429, headers: { "Retry-After": "1" } })
        : answer(call),
    );
    expect(await silo.catalog(c)("ep-1")).toMatchObject({
      showKey: "show-1",
    });
  });

  test("names an item’s ids, and says when it is gone", async () => {
    serving(history(null));
    const lookup = silo.catalog(c);
    expect(await lookup("show-1")).toMatchObject({ showKey: null });
    expect((await lookup("ep-1"))!.showKey).toBeTruthy();
    expect(await lookup("gone")).toBeNull();
    // The profile is asked for once.
    expect(
      calls.filter((call) => call.path === "/api/v2/profiles"),
    ).toHaveLength(1);
  });
});
