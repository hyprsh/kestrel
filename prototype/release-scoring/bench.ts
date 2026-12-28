// The same work as the Go benchmarks in internal/release and internal/scoring.
//
//	bun bench.ts [hybrid|native|own]
import { readFileSync } from "node:fs";
import { byName, UNKNOWN } from "./src/language";
import { parse } from "./src/release";
import { config, type EngineName } from "./src/rx";
import { evaluate, loadSnapshot, matchAll, profile, type Release, type Title } from "./src/scoring";
import type { Kind } from "./src/types";

config.engine = (process.argv[2] ?? "hybrid") as EngineName;
const root = `${import.meta.dir}/../../internal`;
const json = (p: string) => JSON.parse(readFileSync(`${root}/${p}`, "utf8"));

let t = performance.now();
const snap = loadSnapshot(`${root}/scoring/trash`);
console.log("load snapshot", (performance.now() - t).toFixed(1), "ms");

function bench(name: string, size: number, run: () => void) {
  t = performance.now();
  run();
  const cold = performance.now() - t;
  for (let i = 0; i < 4; i++) run();
  let n = 0;
  t = performance.now();
  while (performance.now() - t < (config.engine === "own" ? 6000 : 3000)) {
    run();
    n++;
  }
  const us = ((performance.now() - t) * 1000) / (n * size);
  console.log(name.padEnd(16), us.toFixed(1).padStart(8), "us/release, first pass", cold.toFixed(0), "ms");
}

const titles = (f: string): string[] => json(`release/testdata/golden/${f}`).cases.map((c: any) => c.title);
for (const [name, kind, file] of [
  ["ParseMovie", "movie", "radarr-parse.json"],
  ["ParseSeries", "series", "sonarr-parse.json"],
] as const) {
  const list = titles(file);
  bench(name, list.length, () => list.forEach((n) => parse(n, kind as Kind)));
}

const german = profile(snap, { rule: "primary", primary: "German" })!;
for (const [label, kind, app] of [
  ["Movies", "movie", "radarr"],
  ["Series", "series", "sonarr"],
] as const) {
  const g = json(`scoring/testdata/golden/${app}-cf.json`);
  const items: [Release, Title][] = g.cases.map((c: any) => {
    const x = g.titles.find((y: any) => y.key === c.title);
    const title = { name: x.name, year: x.year, originalLanguage: byName.get(x.originalLanguage.name) ?? UNKNOWN };
    return [{ parsed: parse(c.name, kind)! }, title];
  });
  bench(`MatchAll${label}`, items.length, () => items.forEach(([r, x]) => matchAll(snap, r, x)));
  bench(`Evaluate${label}`, items.length, () => items.forEach(([r, x]) => evaluate(r, x, german)));
}
if (config.timeouts) console.log("timeouts", config.timeouts);
