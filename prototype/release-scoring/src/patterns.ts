import { lists as rawLists, one as rawOne } from "./patterns.gen";
import { type Pattern, Rx } from "./rx";

const map = <T extends object, V>(o: T, f: (v: T[keyof T]) => V) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v as T[keyof T])])) as { [K in keyof T]: V };

export const re = map(rawOne, (p: Pattern) => new Rx(p));
export const res = map(rawLists, (l: Pattern[]) => l.map((p) => new Rx(p)));

export const allPatterns = (): Rx[] => [...Object.values(re), ...Object.values(res).flat()];
