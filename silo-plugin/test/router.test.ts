import { describe, expect, test } from "bun:test";
import type { createRequest } from "../../server/src/api/contract/requests.ts";
import type { Body, Reply } from "../../server/src/api/contract/route.ts";
import { RequestRouter } from "../src/gen/silo/plugin/v1/request_router_pb.ts";
import { apiKey, client, fakeKestrel, problem } from "./fake.ts";

type Request = Reply<typeof createRequest>;
type Version = Request["resolutions"][number];

const router = client(RequestRouter);

const version = (
  resolution: Version["resolution"],
  more: Partial<Version> = {},
): Version => ({
  resolution,
  profile_key: "hd-primary",
  version_id: 1,
  status: "queued",
  status_label: "Searching",
  stalled: false,
  download: null,
  ...more,
});

const stored = (more: Partial<Request> = {}): Request => ({
  id: 5,
  source: "silo",
  source_request_id: "x",
  requester: { id: "7", name: "anna" },
  outcome: "accepted",
  reject_reason: null,
  title_id: 1,
  title: "Paddington",
  has_poster: false,
  seasons: [],
  created_at: "2026-01-01T00:00:00Z",
  resolutions: [version("hd"), version("uhd")],
  ...more,
});

const movie = {
  mediaType: "movie",
  title: "Paddington",
  requesterUserId: 7n,
  requesterUsername: "anna",
  externalIds: { tmdb: "116149", imdb: "tt1109624" },
};
const series = (seasons: number[] = []) => ({
  mediaType: "series",
  requesterUserId: 3n,
  requesterUsername: "ben",
  seasons,
  externalIds: { tvdb: "81189", tmdb: "1396" },
});

const tiers = (...ids: string[]) =>
  ids.map((id) => ({ id, is4k: id === "2160p" }));

function kestrel(request: Request = stored()) {
  return fakeKestrel({
    getVersionDefaults: () => ({
      movie: { hd: "hd-primary", uhd: "4k-primary" },
      series: { hd: "hd-primary", uhd: "4k-primary" },
      from_config_file: false,
    }),
    createRequest: () => request,
    listRequests: () => ({ items: [request], next_cursor: null, total: 1 }),
  });
}

function connection(
  url: string,
  config: Record<string, string> = {},
  key = apiKey,
) {
  return { id: "kestrel-1", baseUrl: url, apiKey: key, config };
}

const fulfill = (
  url: string,
  d: ReturnType<typeof series> | typeof movie,
  qualities: string[],
  config?: Record<string, string>,
) =>
  router.fulfill({
    request: d,
    qualities: tiers(...qualities),
    connections: [connection(url, config)],
  });

const sent = (fake: ReturnType<typeof fakeKestrel>) =>
  fake.calls.at(-1)!.body as Body<typeof createRequest>;

describe("fulfill", () => {
  test("asks for HD and UHD in one Kestrel Request, with a Target per tier", async () => {
    const fake = kestrel();
    const answer = await fulfill(fake.url, movie, ["1080p", "2160p"]);

    expect(sent(fake)).toEqual({
      source: "silo",
      source_request_id: "u7/movie/tmdb:116149/s[]/hd,uhd",
      requester: { id: "7", name: "anna" },
      title: { kind: "movie", tmdb_id: 116149, imdb_id: "tt1109624" },
      resolutions: [{ resolution: "hd" }, { resolution: "uhd" }],
    });
    expect(
      answer.targets.map((t) => [
        t.quality,
        t.externalId,
        t.status,
        t.connectionId,
      ]),
    ).toEqual([
      ["1080p", "5", "queued", "kestrel-1"],
      ["2160p", "5", "queued", "kestrel-1"],
    ]);
  });

  test("asks for HD for the 2160p tier where Kestrel has UHD off", async () => {
    const fake = fakeKestrel({
      createRequest: () => stored({ resolutions: [version("hd")] }),
    });
    const only = await fulfill(fake.url, movie, ["2160p"]);
    expect(sent(fake).resolutions).toEqual([{ resolution: "hd" }]);
    expect(only.targets).toMatchObject([
      { quality: "2160p", status: "queued" },
    ]);

    const both = await fulfill(fake.url, movie, ["2160p", "1080p"], {
      "1080p_profile": "hd-a",
    });
    expect(sent(fake).resolutions).toEqual([
      { resolution: "hd", profile_key: "hd-a" },
    ]);
    expect(both.targets.map((t) => t.status)).toEqual(["queued", "queued"]);
  });

  test("asks for UHD where the connection names its Profile", async () => {
    const fake = fakeKestrel({ createRequest: () => stored() });
    await fulfill(fake.url, movie, ["2160p"], { "2160p_profile": "uhd-a" });
    expect(sent(fake).resolutions).toEqual([
      { resolution: "uhd", profile_key: "uhd-a" },
    ]);
  });

  test("the same asks in another order land on the same Request", async () => {
    const fake = kestrel();
    await fulfill(fake.url, series([2, 1]), ["2160p", "1080p"]);
    const first = sent(fake).source_request_id;
    await fulfill(fake.url, series([1, 2]), ["1080p", "2160p"]);
    expect(sent(fake).source_request_id).toBe(first);
  });

  test("asks for HD when Silo names no tier", async () => {
    const fake = kestrel();
    await fulfill(fake.url, movie, []);
    expect(sent(fake).resolutions).toEqual([{ resolution: "hd" }]);
  });

  test("sends each tier's Profile and the Root folder", async () => {
    const fake = kestrel();
    await fulfill(fake.url, movie, ["1080p", "2160p"], {
      "1080p_profile": "hd-a",
      "2160p_profile": "uhd-a",
      root_folder: "/media/kids",
    });
    expect(sent(fake)).toMatchObject({
      resolutions: [
        { resolution: "hd", profile_key: "hd-a" },
        { resolution: "uhd", profile_key: "uhd-a" },
      ],
      root_folder: "/media/kids",
      source_request_id:
        "u7/movie/tmdb:116149/s[]/hd=hd-a,uhd=uhd-a/r:/media/kids",
    });
  });

  test("picking Kestrel default sends what an unset field does", async () => {
    const fake = kestrel();
    await fulfill(fake.url, movie, ["1080p"], {
      "1080p_profile": "default",
      root_folder: "default",
      watch_ahead: "default",
    });
    const picked = sent(fake);
    await fulfill(fake.url, movie, ["1080p"]);
    expect(sent(fake)).toEqual(picked);
  });

  test.each([
    ["on", [], true],
    ["off", [], false],
    ["default", [], undefined],
    ["on", [0, 2], undefined],
  ])(
    "watch-ahead %s with seasons %p sends %p",
    async (setting, seasons, want) => {
      const fake = kestrel();
      await fulfill(fake.url, series(seasons), ["1080p"], {
        watch_ahead: setting,
      });
      expect(sent(fake).watch_ahead).toBe(want);
      expect(sent(fake).seasons).toEqual(seasons.length ? seasons : undefined);
      expect(sent(fake).title).toEqual({
        kind: "series",
        tvdb_id: 81189,
        tmdb_id: 1396,
      });
    },
  );

  test("names a requester Silo sends no name for", async () => {
    const fake = kestrel();
    await fulfill(fake.url, { ...movie, requesterUsername: "" }, ["1080p"]);
    expect(sent(fake).requester.name).toBe("Silo user 7");
  });

  test("answers a tier Kestrel has no Version for as a failed Target", async () => {
    const fake = kestrel();
    const answer = await fulfill(fake.url, movie, ["720p"]);
    expect(answer.message).toBe("no tier Kestrel can serve");
    expect(answer.targets).toMatchObject([
      { quality: "720p", status: "failed" },
    ]);
    expect(fake.calls).toHaveLength(0);
  });

  test("says why Kestrel refused the Request", async () => {
    const fake = fakeKestrel({
      createRequest: () => problem(422, "validation", "no such Root folder"),
    });
    const answer = await fulfill(fake.url, movie, ["1080p"], {
      root_folder: "/nope",
    });
    expect(answer.message).toBe(
      "Kestrel refused the Request: no such Root folder",
    );
    expect(answer.targets).toHaveLength(0);
  });

  test.each([
    ["not_on_tvdb", "Kestrel could not find this Series on TheTVDB"],
    ["unknown_title", "Kestrel does not know this Title"],
    ["no_enabled_profile", "Kestrel has no enabled Profile for this tier"],
    [null, "Kestrel rejected the Request"],
    ["over_quota" as never, "Kestrel rejected the Request: over_quota"],
  ] as const)(
    "a rejection for %s is a failed Target",
    async (reason, message) => {
      const fake = kestrel(
        stored({ outcome: "rejected", reject_reason: reason }),
      );
      const answer = await fulfill(fake.url, movie, ["1080p"]);
      expect(answer.targets).toMatchObject([{ status: "failed", message }]);
    },
  );

  test("needs a connection", async () => {
    const answer = await router.fulfill({ request: movie });
    expect(answer.message).toBe("no Kestrel connection is configured");
  });
});

describe("checkStatus", () => {
  const check = async (
    request: Request,
    quality = "1080p",
    externalId = "5",
  ) => {
    const fake = kestrel(request);
    const answer = await router.checkStatus({
      connections: [connection(fake.url)],
      targets: [{ quality, connectionId: "kestrel-1", externalId }],
    });
    return answer.statuses[0]!;
  };

  test("reads each tier from its own Version", async () => {
    const request = stored({
      resolutions: [
        version("hd", { status: "completed", status_label: "In library" }),
        version("uhd"),
      ],
    });
    expect((await check(request, "1080p")).status).toBe("completed");
    expect((await check(request, "2160p")).status).toBe("queued");
    expect((await check(request, "720p")).status).toBe("completed");
  });

  test("reports download progress", async () => {
    const status = await check(
      stored({
        resolutions: [
          version("hd", {
            status: "downloading",
            status_label: "Downloading",
            download: {
              phase: "post_processing",
              bytes_total: 100,
              bytes_left: 40,
              eta: 60,
            },
          }),
        ],
      }),
    );
    expect(status.progress).toMatchObject({
      phase: "importing",
      bytesTotal: 100n,
      bytesLeft: 40n,
      downloads: 1,
    });
    const eta =
      Number(status.progress!.estimatedCompletion!.seconds) - Date.now() / 1000;
    expect(eta).toBeGreaterThan(50);
    expect(eta).toBeLessThanOrEqual(61);
  });

  test("says a stalled download takes longer than usual, with no detail", async () => {
    const status = await check(
      stored({
        resolutions: [version("hd", { status: "downloading", stalled: true })],
      }),
    );
    expect(status.wording).toMatchObject({
      label: "Taking longer than usual",
      detail: "",
    });
  });

  test("words a Title that is not out yet", async () => {
    const status = await check(
      stored({ resolutions: [version("hd", { status_label: "Not out yet" })] }),
    );
    expect(status.wording).toMatchObject({
      label: "Not out yet",
      detail: "Kestrel adds it once it is out.",
    });
  });

  test("fails a Version that is gone, and a Request that is gone", async () => {
    expect(
      (
        await check(
          stored({ resolutions: [version("hd", { status: "failed" })] }),
        )
      ).message,
    ).toBe("The Version was removed from Kestrel");
    expect(
      (await check(stored({ resolutions: [version("hd")] }), "2160p")).status,
    ).toBe("queued");
    expect((await check(stored({ resolutions: [] }))).message).toBe(
      "Kestrel has no 1080p Version for this Request",
    );
    expect((await check(stored(), "1080p", "99")).message).toBe(
      "Kestrel no longer has this Request",
    );
  });

  test("reads more than 100 Requests in several calls", async () => {
    const fake = kestrel();
    await router.checkStatus({
      connections: [connection(fake.url)],
      targets: Array.from({ length: 150 }, (_, i) => ({
        quality: "1080p",
        connectionId: "kestrel-1",
        externalId: String(i + 1),
      })),
    });
    expect(
      fake.calls.map((c) => [
        c.query.getAll("id").length,
        c.query.get("limit"),
      ]),
    ).toEqual([
      [100, "100"],
      [50, "50"],
    ]);
  });
});

describe("connection", () => {
  const profile = (key: string, resolution: "hd" | "uhd", enabled = true) => ({
    key,
    name: key.toUpperCase(),
    release_family: "web" as const,
    resolution,
    any: false,
    language_rule: "primary" as const,
    original_language: "offer" as const,
    enabled,
    custom: false,
    kinds: ["movie" as const],
  });

  test("lists each tier's Profiles and the Root folders", async () => {
    const fake = fakeKestrel({
      listProfiles: () => ({
        from_config_file: false,
        items: [
          profile("hd-a", "hd"),
          profile("hd-off", "hd", false),
          profile("uhd-a", "uhd"),
        ],
      }),
      getVersionDefaults: () => ({
        movie: { hd: "hd-a", uhd: null },
        series: { hd: "hd-a", uhd: "uhd-a" },
        from_config_file: false,
      }),
    });
    const { optionsByField } = await router.listConfigOptions({
      connection: connection(fake.url),
    });
    const options = (field: string) =>
      optionsByField[field]!.options.map((o) => [o.value, o.label]);
    expect(options("1080p_profile")).toEqual([
      ["default", "Kestrel default (HD-A)"],
      ["hd-a", "HD-A"],
    ]);
    expect(options("2160p_profile")).toEqual([
      ["default", "Kestrel default (Movies none, Series UHD-A)"],
      ["uhd-a", "UHD-A"],
    ]);
    expect(options("root_folder")).toEqual([
      ["default", "Kestrel default"],
      ["/media/movies", "/media/movies"],
      ["/media/series", "/media/series"],
    ]);
  });

  // The phrases Silo's options probe looks for.
  test.each([
    ["no base URL", "", apiKey, "base URL is required"],
    ["no host", "http://", apiKey, "base URL is required"],
    [
      "not an http URL",
      "ftp://kestrel.lan",
      apiKey,
      "unsupported protocol scheme",
    ],
    ["no API key", "http://kestrel.lan", "", "API key is required"],
    ["a rejected key", "fake", "wrong", "HTTP 401"],
    ["no Kestrel API there", "fake/elsewhere", apiKey, "HTTP 404"],
  ])("options from %s say so", async (_, base, key, phrase) => {
    const url = base.replace("fake", fakeKestrel().url);
    await expect(
      router.listConfigOptions({ connection: connection(url, {}, key) }),
    ).rejects.toThrow(phrase);
  });

  test("options from a web page say so", async () => {
    const fake = fakeKestrel({
      getSystem: () => new Response("<!doctype html>"),
    });
    await expect(
      router.listConfigOptions({ connection: connection(fake.url) }),
    ).rejects.toThrow("decode response: invalid character '<'");
  });

  test("another API major is refused", async () => {
    const fake = fakeKestrel({
      getSystem: () => ({
        version: "9.0.0",
        commit: "",
        api_major: 9,
        base_url: "",
      }),
    });
    const message =
      "Kestrel 9.0.0 speaks API v9 but this plugin speaks v2; install the plugin release that matches Kestrel";
    await expect(
      router.listConfigOptions({ connection: connection(fake.url) }),
    ).rejects.toThrow(message);
    expect(
      await router.testConnection({ connection: connection(fake.url) }),
    ).toMatchObject({ ok: false, message });
  });

  test("testConnection says how it went", async () => {
    const { url } = fakeKestrel();
    const test = async (base: string, key = apiKey) => {
      const { ok, message } = await router.testConnection({
        connection: connection(base, {}, key),
      });
      return [ok, message];
    };
    expect(await test(`${url}/`)).toEqual([true, "Connected to Kestrel 1.0.0"]);
    expect(await test(url, "wrong")).toEqual([
      false,
      "Kestrel rejected the API key (HTTP 401)",
    ]);
    expect(await test("")).toEqual([false, "base URL is required"]);
    const [ok, message] = await test("http://127.0.0.1:1");
    expect(ok).toBe(false);
    expect(message).toStartWith(
      "Could not reach Kestrel: connection refused: ",
    );
  });
});
