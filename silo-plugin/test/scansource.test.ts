import { describe, expect, test } from "bun:test";
import type { listFolderChanges } from "../../server/src/api/contract/imports.ts";
import type { Reply } from "../../server/src/api/contract/route.ts";
import {
  ScanSource,
  ScanSourceChangeScope as Scope,
} from "../src/gen/silo/plugin/v1/scan_source_pb.ts";
import { apiKey, client, fakeKestrel, problem, type Handlers } from "./fake.ts";

type Page = Reply<typeof listFolderChanges>;
type Change = Page["changes"][number];

const source = client(ScanSource);

const change = (path: string, kind: Change["kind"] = "created"): Change => ({
  path,
  kind,
  at: "2026-01-01T00:00:00Z",
});
const page = (changes: Change[], next: string, more = false): Page => ({
  changes,
  next_marker: next,
  expired: false,
  more,
});

/** A fake whose feed answers each marker with its page. */
const feed = (pages: Record<string, Page>, handlers: Handlers = {}) =>
  fakeKestrel({
    listFolderChanges: ({ query }) =>
      pages[query.get("marker")!] ?? problem(500, "internal", "no such page"),
    ...handlers,
  });

const poll = async (url: string, marker = "", key = apiKey) => {
  const answer = await source.pollChanges({
    marker,
    connection: { baseUrl: url, apiKey: key },
  });
  return {
    next: answer.nextMarker,
    changes: answer.changes.map((c) => [c.sourcePath, c.scope]),
  };
};

describe("pollChanges", () => {
  test("the first poll starts from now", async () => {
    const fake = feed({ "": page([], "m1") });
    expect(await poll(fake.url)).toEqual({ next: "m1", changes: [] });
    expect(fake.calls[0]!.query.get("limit")).toBe("1000");
  });

  test("a folder that exists is scanned as a subtree, a deleted one left to AUTO", async () => {
    const fake = feed({
      m: page(
        [
          change("/m/A/"),
          change("/m/B", "modified"),
          change("/m/C", "deleted"),
        ],
        "n",
      ),
    });
    expect((await poll(fake.url, "m")).changes).toEqual([
      ["/m/A", Scope.SUBTREE],
      ["/m/B", Scope.SUBTREE],
      ["/m/C", Scope.AUTO],
    ]);
  });

  test("pages are read with each new marker, and a path's last kind wins", async () => {
    const fake = feed({
      a: page([change("/m/A"), change("/m/B")], "b", true),
      b: page([change("/m/A", "deleted")], "c"),
    });
    expect(await poll(fake.url, "a")).toEqual({
      next: "c",
      changes: [
        ["/m/A", Scope.AUTO],
        ["/m/B", Scope.SUBTREE],
      ],
    });
  });

  test("a later page that fails leaves the pages read", async () => {
    const fake = feed({ a: page([change("/m/A")], "b", true) });
    expect(await poll(fake.url, "a")).toEqual({
      next: "b",
      changes: [["/m/A", Scope.SUBTREE]],
    });
  });

  test("paging stops at ten pages", async () => {
    const pages = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [
        `m${i}`,
        page([change(`/m/T${i}`)], `m${i + 1}`, true),
      ]),
    );
    const answer = await poll(feed(pages).url, "m0");
    expect(answer.next).toBe("m10");
    expect(answer.changes).toHaveLength(10);
  });

  test("an expired marker rescans every Root folder", async () => {
    const fake = feed({ old: { ...page([], "new"), expired: true } });
    expect(await poll(fake.url, "old")).toEqual({
      next: "new",
      changes: [
        ["/media/movies/", Scope.AUTO],
        ["/media/series/", Scope.AUTO],
      ],
    });
  });

  // Silo stores an error's text on the source, for the operator.
  test.each([
    ["an empty next_marker", { m: page([], "") }, apiKey, "empty marker"],
    ["a wrong API key", {}, "wrong", "rejected the API key"],
    [
      "a server error",
      {},
      apiKey,
      "could not list its folder changes: kestrel answered HTTP 500",
    ],
    ["no connection", {}, "", "no Kestrel connection is bound to this source"],
  ])("%s says so", async (_, pages, key, message) => {
    await expect(poll(feed(pages).url, "m", key)).rejects.toThrow(message);
  });

  test("a Kestrel without the feed names its version", async () => {
    const fake = fakeKestrel();
    await expect(poll(fake.url)).rejects.toThrow(
      "the Kestrel server (version 1.0.0) has no folder-change feed (HTTP 404); update Kestrel",
    );
  });

  test("an unreachable Kestrel says so", async () => {
    await expect(poll("http://127.0.0.1:1")).rejects.toThrow(
      "could not reach Kestrel: connection refused",
    );
  });
});
