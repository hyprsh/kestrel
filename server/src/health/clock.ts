// How far the server's clock is from TMDB's: a skewed clock mis-dates releases, Upcoming days and sessions.

/** The reference is an HTTP Date header, whole seconds, so a smaller difference says nothing. */
export const clockToleranceMs = 60_000;

export interface ClockSample {
  /** The server's clock less the reference: positive when the server is ahead. */
  offsetMs: number;
  /** When the comparison was made, by the server's clock. */
  at: number;
  source: string;
}

export const drifting = (sample: ClockSample) =>
  Math.abs(sample.offsetMs) > clockToleranceMs;

/** "3 min behind" or "2.0 h ahead of" for an offset; "in sync with" within a second. */
export function offsetWords(offsetMs: number): string {
  const seconds = Math.abs(offsetMs) / 1000;
  if (seconds < 1) return "in sync with";
  const amount =
    seconds < 60
      ? `${Math.floor(seconds)} s`
      : seconds < 3600
        ? `${Math.round(seconds / 60)} min`
        : seconds < 48 * 3600
          ? `${(seconds / 3600).toFixed(1)} h`
          : `${Math.round(seconds / 86_400)} days`;
  return `${amount} ${offsetMs < 0 ? "behind" : "ahead of"}`;
}
