// How long hostile names keep a parser busy, and whether JavaScript then still
// agrees with Go. RegExp cannot be interrupted, so the length is the guard.
//
//	bun stress.ts names 250 > /tmp/hostile.json   then gen/dump.go and compare.ts
//	bun stress.ts time 250
import { parse } from "./src/release";

const units = [
  "a.",
  "1.",
  "a ",
  " ",
  "-",
  "_",
  ".",
  "[a]",
  "[",
  "(",
  "a-",
  "S01E01.",
  "E01",
  "x01",
  "1x",
  "2020.",
  "2020.01.01.",
  "German.",
  "AKA ",
  "Part.",
  "- 01 ",
  "01 - ",
  "a.b-c ",
  "[Group] ",
  "1080p.",
  "DL.",
  "é.",
  "第1话",
  "Web-",
  "S01 ",
  "(2020) ",
  "-1",
  " - ",
  "9",
  "a",
  "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ",
];
const shells: ((s: string) => string)[] = [
  (s) => s,
  (s) => `Title.${s}.2020.1080p-GRP`,
  (s) => `[SubGroup] ${s}!`,
  (s) => `Show S01E01 ${s}`,
  (s) => `${s} [ABCD1234].mkv`,
];
const length = Number(process.argv[3] ?? 250);
const names = units.flatMap((u) => shells.map((f) => f(u.repeat(Math.ceil(length / u.length)).slice(0, length - 30))));

if (process.argv[2] === "names") console.log(JSON.stringify(names));
else {
  const budget = Number(process.argv[4] ?? 90_000);
  const times: [number, string, string][] = [];
  const start = performance.now();
  for (const kind of ["movie", "series"] as const) {
    for (const name of names) {
      if (performance.now() - start > budget) break;
      const t = performance.now();
      parse(name, kind);
      times.push([performance.now() - t, kind, name.slice(0, 40)]);
    }
  }
  times.sort((a, b) => b[0] - a[0]);
  console.log(
    `length ${length}: ${times.length}/${names.length * 2} parsed, median ${times[times.length >> 1]![0].toFixed(1)} ms,`,
    `over 100 ms: ${times.filter((x) => x[0] > 100).length}, over 1 s: ${times.filter((x) => x[0] > 1000).length}`,
  );
  for (const [ms, kind, name] of times.slice(0, 5))
    console.log(ms.toFixed(0).padStart(7), "ms", kind, JSON.stringify(name));
}
