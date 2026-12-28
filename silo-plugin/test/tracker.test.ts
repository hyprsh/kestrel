import { describe, expect, test } from "bun:test";
import type { createReport } from "../../server/src/api/contract/reports.ts";
import type { Reply } from "../../server/src/api/contract/route.ts";
import { IssueTracker } from "../src/gen/silo/plugin/v1/issue_tracker_pb.ts";
import { apiKey, client, fakeKestrel, problem } from "./fake.ts";

type Report = Reply<typeof createReport>;

const tracker = client(IssueTracker);

const report = (more: Partial<Report> = {}): Report => ({
  id: 3,
  source: "silo",
  source_ref: "ref",
  title_id: 1,
  version_id: 2,
  resolution: "uhd",
  target: "episode",
  season: 1,
  episode: 2,
  category: "audio",
  reporter: "anna",
  message: "",
  status: "open",
  note: "Searching",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...more,
});

const connection = (baseUrl: string, key = apiKey) => ({
  baseUrl,
  apiKey: key,
});

const issue = {
  siloIssueId: "issue-1",
  filingRef: "ref",
  targetKind: "episode",
  ids: { tvdb: "81189" },
  seasonNumber: 0,
  episodeNumber: 2,
  episodeIds: { tvdb: "349232" },
  episodeAirDate: "2018-10-01",
  numbering: "tvdb",
  category: "audio",
  message: "no sound",
  reporter: { displayName: "anna", email: "anna@example.com" },
  version: { resolution: "2160p" },
};

describe("createIssue", () => {
  test("files a Report, without the reporter's email", async () => {
    const fake = fakeKestrel({
      createReport: () => Response.json(report(), { status: 201 }),
    });
    const answer = await tracker.createIssue({
      connection: connection(fake.url),
      issue,
    });
    expect(answer).toMatchObject({
      outcome: "created",
      externalId: "3",
      status: "open",
    });
    expect(fake.calls[0]!.body).toEqual({
      source: "silo",
      source_ref: "ref",
      title: { kind: "series", tvdb_id: 81189 },
      target: "episode",
      season: 0,
      episode: 2,
      numbering: "tvdb",
      episode_tvdb_id: 349232,
      episode_air_date: "2018-10-01",
      played_resolution: "2160p",
      category: "audio",
      reporter: "anna",
      message: "no sound",
    });
  });

  test("a Report already stored is found", async () => {
    const fake = fakeKestrel({ createReport: () => report() });
    const answer = await tracker.createIssue({
      connection: connection(fake.url),
      issue,
    });
    expect(answer.outcome).toBe("found");
  });

  test.each([
    [422, "unsupported_target", "unsupported_target", false],
    [422, "validation", "held", true],
    [409, "conflict", "retry", true],
    [500, "internal", "retry", false],
  ])("a %d %s answer is %s", async (status, code, outcome, nothingFiled) => {
    const fake = fakeKestrel({
      createReport: () => problem(status, code, "why"),
    });
    const answer = await tracker.createIssue({
      connection: connection(fake.url),
      issue,
    });
    expect(answer).toMatchObject({ outcome, nothingFiled });
    expect(answer.message).toContain("why");
  });

  test("an unusable connection files nothing", async () => {
    const answer = await tracker.createIssue({
      connection: connection(""),
      issue,
    });
    expect(answer).toMatchObject({
      outcome: "retry",
      message: "base URL is required",
      nothingFiled: true,
    });
  });
});

describe("reading and closing", () => {
  test("findIssue finds only a Report filed for the reference", async () => {
    let items = [report()];
    const fake = fakeKestrel({ listReports: () => ({ items }) });
    const find = () =>
      tracker.findIssue({ connection: connection(fake.url), issue });
    expect(await find()).toMatchObject({ outcome: "found", externalId: "3" });
    expect(Object.fromEntries(fake.calls[0]!.query)).toEqual({
      source: "silo",
      source_ref: "ref",
    });
    items = [];
    expect(await find()).toMatchObject({ outcome: "not_found" });
  });

  test("getIssues tells found, gone and foreign ids apart", async () => {
    const fake = fakeKestrel({ listReports: () => ({ items: [report()] }) });
    const { states } = await tracker.getIssues({
      connection: connection(fake.url),
      externalIds: ["3", "4", "abc"],
    });
    expect(states).toMatchObject([
      { externalId: "3", outcome: "found", status: "open", note: "Searching" },
      { externalId: "4", outcome: "missing" },
      {
        externalId: "abc",
        outcome: "error",
        message: "not a Kestrel Report id",
      },
    ]);
  });

  test("getIssues fails with the reason when Kestrel does", async () => {
    const fake = fakeKestrel();
    await expect(
      tracker.getIssues({
        connection: connection(fake.url, "wrong"),
        externalIds: ["3"],
      }),
    ).rejects.toThrow("HTTP 401");
  });

  test("setIssueStatus resolves a Report", async () => {
    const fake = fakeKestrel({
      patchReport: ({ body }) =>
        report({ status: (body as { status: Report["status"] }).status }),
    });
    const answer = await tracker.setIssueStatus({
      connection: connection(fake.url),
      externalId: "3",
      status: "resolved",
    });
    expect(answer).toMatchObject({ outcome: "done", status: "resolved" });
    expect(fake.calls[0]).toMatchObject({
      id: 3,
      body: { status: "resolved" },
    });
  });

  test("setIssueStatus on a Report that is gone is missing", async () => {
    const fake = fakeKestrel({
      patchReport: () => problem(404, "not_found", "no Report"),
    });
    const set = (externalId: string) =>
      tracker.setIssueStatus({
        connection: connection(fake.url),
        externalId,
        status: "open",
      });
    expect((await set("3")).outcome).toBe("missing");
    expect((await set("abc")).outcome).toBe("missing");
  });

  test("validate names Kestrel's address as the tracker namespace", async () => {
    const answer = await tracker.validate({
      connection: connection("HTTP://Kestrel.LAN:7676/base/"),
    });
    expect(answer.trackerNamespace).toBe("http://kestrel.lan:7676/base");
    expect(
      (await tracker.validate({ connection: connection("") })).formError,
    ).toBe("base URL is required");
  });
});
