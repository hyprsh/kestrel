import { expect, spyOn, test } from "bun:test";
import { start } from "./harness.ts";

test("a change of plan rows is not cut off by the idle timeout: it can plan the whole library anew", async () => {
  const h = await start();
  h.movie("Paddington.2014.1080p/Paddington.2014.1080p.mkv");
  await h.scan();
  const [row] = await h.rows();
  const timeout = spyOn(h.app.server, "timeout");
  await h.call("POST", "/adoption/rows/bulk", {
    action: "untick",
    filter: "all",
  });
  await h.call("PATCH", `/adoption/rows/${row.id}`, { ticked: true });
  expect(timeout.mock.calls.map((c) => c[1])).toEqual([0, 0]);
});
