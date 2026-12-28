import { expect, test } from "bun:test";
import { generate, out } from "../scripts/gen-notices.ts";

test("the third-party notices are up to date (bun scripts/gen-notices.ts)", async () => {
  expect(await Bun.file(out).text()).toBe(await generate());
});
