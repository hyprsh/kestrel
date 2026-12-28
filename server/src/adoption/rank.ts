// How the candidates of a needs-choice row are ranked and when the first may be accepted in bulk. A candidate scores on
// how its title reads like the name, how close its year is and how well its runtime fits the longest file. The first is
// `confident` when its year is within one of the name's, its title is near-exact (or close, with a runtime that fits
// every file) and it leads the runner-up, so two Movies that fit equally are left to the admin.
import { fold } from "../metadata/fold.ts";
import type { SearchResult } from "../metadata/types.ts";
import type { Candidate } from "./types.ts";

const maxCandidates = 8;
const nearExactTitle = 0.9;
const runtimeTitleFloor = 0.7;
const confidentLead = 0.12;
const weights = { title: 0.56, year: 0.24, runtime: 0.2 };
const offByOneYear = 0.6;
/** The runtime score of a candidate whose runtime is not known: neither for nor against it. */
export const unknownRuntime = 0.5;
/** How many of the best candidates by title and year are looked up for their runtime. */
const runtimeLookups = 3;
/** How far a file may be off the runtime, as a share of it, before it fits not at all. */
export const runtimeSlack = 0.5;

export interface RuntimeFit {
  close: number;
  /** Every file is long enough for the Movie. */
  plausible: boolean;
}

/** A title reduced to lower-case letters and digits, accents dropped and "&" read as "and". */
export const normalise = (s: string) => fold(s).replaceAll(" ", "");

/** How alike two titles read, 0 to 1: one less their edit distance over the longer one's length. */
export function similarity(a: string, b: string): number {
  const left = [...normalise(a)];
  const right = [...normalise(b)];
  const length = Math.max(left.length, right.length);
  if (!length) return 0;
  let previous = Array.from({ length: right.length + 1 }, (_, j) => j);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    for (let j = 1; j <= right.length; j++)
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (left[i - 1] === right[j - 1] ? 0 : 1),
      );
    previous = current;
  }
  return 1 - previous[right.length]! / length;
}

/** The search results as a row's candidates, best first; equal scores keep the provider's order. */
export async function rank(
  titles: string[],
  year: number | null,
  results: SearchResult[],
  runtimeOf?: (tmdbId: number) => Promise<RuntimeFit | null>,
): Promise<Candidate[]> {
  const scored = results.map((result) => {
    const title = Math.max(
      0,
      ...titles.flatMap((t) => [
        similarity(t, result.title),
        similarity(t, result.originalTitle),
      ]),
    );
    const off = year && result.year ? Math.abs(result.year - year) : Infinity;
    return {
      result,
      title,
      year: off === 0 ? 1 : off === 1 ? offByOneYear : 0,
      fit: null as RuntimeFit | null,
      score: 0,
    };
  });
  const sort = () => {
    for (const s of scored)
      s.score =
        weights.title * s.title +
        weights.year * s.year +
        weights.runtime * (s.fit?.close ?? unknownRuntime);
    scored.sort((a, b) => b.score - a.score);
  };
  sort();
  if (runtimeOf) {
    for (const s of scored.slice(0, runtimeLookups))
      s.fit = await runtimeOf(s.result.tmdbId);
    sort();
  }
  const [top, next] = scored;
  const confident =
    !!top &&
    top.year > 0 &&
    (!next || top.score - next.score >= confidentLead) &&
    (top.title >= nearExactTitle ||
      (top.title >= runtimeTitleFloor && !!top.fit?.plausible));
  return scored.slice(0, maxCandidates).map(({ result }, i) => ({
    tmdbId: result.tmdbId,
    title: result.title,
    year: result.year,
    suggested: i === 0,
    confident: i === 0 && confident,
  }));
}
