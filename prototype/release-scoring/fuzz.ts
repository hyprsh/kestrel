// Writes names spliced from the recorded ones, so both languages can be asked
// about names nobody recorded. Seeded, so a run repeats.
//
//	bun fuzz.ts /tmp/go.json > /tmp/names.json
import { readFileSync } from "node:fs";

const names: string[] = JSON.parse(readFileSync(process.argv[2]!, "utf8")).names;
let seed = Number(process.argv[3] ?? 1);
const random = (n: number) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};
const pick = <T>(a: readonly T[]) => a[random(a.length)]!;
const tokens = names.flatMap((n) => n.split(/(?<=[ ._\-[\]()])/)).filter(Boolean);
const odd = [
  "ä",
  "é",
  "ß",
  "İ",
  "字幕",
  "第",
  "话",
  "１",
  "０２",
  "🎬",
  "【",
  "】",
  " - ",
  "..",
  "~",
  "|",
  "/",
  "%",
  "'",
  "S01E02",
  "1x03",
  "2019",
  "2020.01.02",
  "German",
  "DL",
  "ML",
  "MULTi",
  "REPACK",
  "v2",
  "REAL",
  "PROPER",
  "Remux",
  "BluRay",
  "WEB",
  "1080p",
  "2160p",
  "DTS-HD.MA.5.1",
  "-GRP",
  "[GRP]",
  "{tmdb-12}",
  "tt1234567",
];
const out = new Set<string>();
while (out.size < 30000) {
  const parts = pick(names).split(/(?<=[ ._\-[\]()])/);
  for (let k = random(4); k >= 0; k--) {
    const at = random(parts.length + 1);
    const how = random(4);
    if (how === 0) parts.splice(at, 1);
    else if (how === 1) parts.splice(at, 0, pick(tokens));
    else if (how === 2) parts.splice(at, 0, pick(odd) + pick([".", " ", "", "-"]));
    else if (parts[at])
      parts[at] = pick([parts[at]!.toUpperCase(), parts[at]!.toLowerCase(), parts[at]!.replace(/[._]/g, " ")]);
  }
  out.add(parts.join("").slice(0, 250));
}
console.log(JSON.stringify([...out]));
