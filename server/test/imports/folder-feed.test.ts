import { expect, test } from "bun:test";
import { createFolderFeed } from "../../src/imports/folder-feed.ts";
import { testStore } from "../fakes.ts";

test("a marker answers what changed after it, in pages, until it is pruned away", () => {
  let now = Date.UTC(2026, 0, 1);
  const feed = createFolderFeed(testStore(), () => now);
  const start = feed.changes();
  expect(start).toEqual({
    changes: [],
    next_marker: "fc1:0",
    more: false,
    expired: false,
  });
  feed.record("/a", true);
  feed.record("/a", true);
  feed.record("/a", false);
  feed.record("/a", true);
  const page = feed.changes(start.next_marker, 3);
  expect(page.changes.map((c) => c.kind)).toEqual([
    "created",
    "modified",
    "deleted",
  ]);
  expect(page).toMatchObject({ next_marker: "fc1:3", more: true });
  expect(feed.changes(page.next_marker).changes).toMatchObject([
    { path: "/a", kind: "created" },
  ]);
  for (const marker of ["nonsense", "fc1:99"])
    expect(feed.changes(marker)).toMatchObject({ expired: true, changes: [] });

  now += 31 * 24 * 3_600_000;
  feed.prune();
  // The newest row stays, so a reader that was up to date still is.
  expect(feed.changes("fc1:4")).toMatchObject({ expired: false, changes: [] });
  expect(feed.changes("fc1:1")).toMatchObject({ expired: true });
});
