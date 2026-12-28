import { lists as rawLists, one as rawOne } from "./regexes.ts";
import { type Pattern, Rx } from "./rx.ts";

const map = <T extends object, V>(o: T, f: (v: T[keyof T]) => V) =>
  Object.fromEntries(
    Object.entries(o).map(([k, v]) => [k, f(v as T[keyof T])]),
  ) as { [K in keyof T]: V };

export const re = map(rawOne, (p: Pattern) => new Rx(p));
export const res = map(rawLists, (l: Pattern[]) => l.map((p) => new Rx(p)));

// On a crafted name these backtrack for seconds in RegExp, which cannot be
// stopped. They run on engine.ts instead, which gives up after its deadline, as
// Go does. test/release/limits.test.ts fails if a hostile name gets slow.
const slow = [
  res.reportMovieTitleRegex[2],
  ...[11, 26, 27, 32].map((i) => res.reportTitleRegexSeries[i]),
];
for (const rx of slow) rx!.bounded = true;

export const allPatterns = (): Rx[] => [
  ...Object.values(re),
  ...Object.values(res).flat(),
];
