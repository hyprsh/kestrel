// What seed.ts and seed_big.ts share.
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const GB = 1 << 30;

/** A repeatable random number generator (mulberry32). */
export function random(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (min: number, max: number) => min + next() * (max - min);
  /** A whole number from `min` to `max`, both included. */
  const int = (min: number, max: number) => Math.floor(between(min, max + 1));
  const pick = <T>(list: readonly T[]) => list[int(0, list.length - 1)]!;
  return { next, between, int, pick };
}

/** `--name value` from the command line; all of them are required. */
export function options<K extends string>(...names: K[]): Record<K, string> {
  return Object.fromEntries(
    names.map((name) => {
      const value = Bun.argv[Bun.argv.indexOf(`--${name}`) + 1];
      if (!Bun.argv.includes(`--${name}`) || !value)
        throw new Error(`--${name} is missing`);
      return [name, value];
    }),
  ) as Record<K, string>;
}

/** A day, `days` from today, as YYYY-MM-DD. */
export const dayFrom = (days: number) =>
  new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
