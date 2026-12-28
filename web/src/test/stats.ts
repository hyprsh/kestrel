import { server } from "./server";
import { stats, type Stats } from "./statsData";
import { getStats } from "@contract/stats.ts";
import { on } from "./v2";

/** GET /stats serving `make(range)`, and the ranges it was asked for. */
export function fakeStats(
  make: (range: Stats["range"]) => Stats = () => stats(),
) {
  const asked: string[] = [];
  server.use(
    on(getStats, ({ request, response }) => {
      const range = (new URL(request.url).searchParams.get("range") ??
        "30d") as Stats["range"];
      asked.push(range);
      return response(200).json(make(range));
    }),
  );
  return asked;
}
