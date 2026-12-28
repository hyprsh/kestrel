import { expect, test } from "bun:test";
import { generate, out } from "../../scripts/gen-trash.ts";
import { embeddedSnapshot } from "../../src/scoring/snapshot.ts";

test("the compiled-in TRaSH list is up to date (bun scripts/gen-trash.ts)", async () => {
  expect(await Bun.file(out).text()).toBe(await generate());
});

test("the compiled-in snapshot records its TRaSH commit", () => {
  const snap = embeddedSnapshot();
  expect(snap.commit).toMatch(/^[0-9a-f]{40}$/);
  expect(Number.isNaN(Date.parse(snap.committedAt))).toBeFalse();
});
