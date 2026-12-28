/**
 * Budgets, pacing and pauses: what the host remembers of one indexer, and the rules that decide when it may be asked.
 *
 * - A `rate_limited` error with limit "search" pauses searches, the feed included; "grab" pauses Grabs; without a limit
 *   both. A pause lasts for the retry-after the indexer gave, else an hour.
 * - An indexer that reports grabCurrent >= grabMax has its Grabs paused.
 * - A sweep stops at 80 % of the daily search budget: the indexer's own limits when it reports them, else the instance's
 *   api_requests_per_day. With neither, a sweep keeps 10 s between requests. The feed, Grabs and manual searches ignore
 *   the 80 % rule.
 * - Every search request but the feed keeps a minimum gap from the one before it to the same indexer:
 *   search_gap_seconds, 2 s when it has none. A manual search uses half the gap, never under 1 s. An indexer that
 *   answers much slower than usual gets the gap doubled, up to 30 s, and it halves again with each quick answer.
 * - Any other error backs the indexer off, escalating with each failure in a row.
 * - grabs_per_day caps the NZBs handed over per UTC day, counted in the database (see `indexers.ts`). A current quota
 *   the indexer reports decides on its own instead.
 *
 * Apart from that count the state lives in memory: a restart forgets pauses, and the indexer simply says so again.
 */
import type { Limits, Release } from "../plugins/indexer.ts";
import type { PluginError } from "../plugins/plugin.ts";
import type { Instance } from "../plugins/instances.ts";

/** The share of the daily search budget a sweep may use, in percent. */
export const sweepShare = 80;
export const defaultPauseMs = 3_600_000;
export const sweepGapMs = 10_000;
export const defaultSearchGapMs = 2000;
const manualGapFloorMs = 1000;
/** An answer is slow when it takes longer than `slowFactor` times the usual one, and longer than `slowFloorMs`. */
export const slowFactor = 3;
const slowFloorMs = 5000;
const maxGapMs = 30_000;
/** How many answers the usual time is learned from before one can be called slow. */
const usualSamples = 3;
/** How long an indexer's reported quota is believed; the feed refreshes it every 15 min. */
const reportTtlMs = 3_600_000;

const minute = 60_000;
const hour = 60 * minute;
/** How long an indexer is left alone after its n-th failure in a row (Radarr's escalation). */
export const errorBackoffMs = [
  0,
  minute,
  5 * minute,
  15 * minute,
  30 * minute,
  hour,
  3 * hour,
  6 * hour,
  12 * hour,
  24 * hour,
];

/** What the Log has been told of: paused, backed off, slow, sweeps stopped. */
export type Condition = "paused" | "backed_off" | "slow" | "sweep_stopped";

export interface State {
  /** The config the rest was learned under. */
  config: string;
  searchUntil: number;
  grabUntil: number;
  /** The UTC day of `used`, counted from the epoch. */
  day: number;
  used: number;
  reported: Limits | null;
  reportedAt: number;
  /** When the latest search request was let go, or is queued to go. */
  lastStart: number;
  /** The gap slow answers asked for; 0 when none. */
  widened: number;
  /** The usual answer time, a moving average over `answers`. */
  usual: number;
  answers: number;
  seasons: SeasonMemory;
  failures: number;
  backoffUntil: number;
  last: PluginError | null;
  shown: Set<Condition>;
  /** The connection changed since the Log was last told. */
  configChanged: boolean;
}

export interface SeasonMemory {
  ignores: boolean;
  /** By Series, the latest season answer. */
  probes: Map<string, { season: string; print: string }>;
  /** By query, a whole-Series answer. */
  memo: Map<string, { at: number; releases: Release[] }>;
}

const forget = (): SeasonMemory => ({
  ignores: false,
  probes: new Map(),
  memo: new Map(),
});

export const newState = (config: string): State => ({
  config,
  searchUntil: 0,
  grabUntil: 0,
  day: 0,
  used: 0,
  reported: null,
  reportedAt: 0,
  lastStart: 0,
  widened: 0,
  usual: 0,
  answers: 0,
  seasons: forget(),
  failures: 0,
  backoffUntil: 0,
  last: null,
  shown: new Set(),
  configChanged: false,
});

/** The admin changed the connection: what failed or was learned of the old one is forgotten, budgets and pauses stay. */
export function reconfigure(state: State, config: string): void {
  Object.assign(state, {
    config,
    seasons: forget(),
    failures: 0,
    backoffUntil: 0,
    last: null,
    configChanged: true,
  });
}

export const utcDay = (at: number): number => Math.floor(at / 86_400_000);

/** The daily search budget in force; `max` is 0 when there is none to know. */
export function budget(
  state: State,
  now: number,
  configured: number,
): { used: number; max: number } {
  if (utcDay(now) !== state.day)
    Object.assign(state, { day: utcDay(now), used: 0 });
  if (
    state.reported &&
    state.reported.apiMax > 0 &&
    now - state.reportedAt < reportTtlMs
  )
    return { used: state.reported.apiCurrent, max: state.reported.apiMax };
  return { used: state.used, max: configured };
}

export const overShare = ({
  used,
  max,
}: {
  used: number;
  max: number;
}): boolean => max > 0 && used * 100 >= max * sweepShare;

/** The indexer's own download quota while it is current, else null. */
export function reportedGrabs(
  state: State | undefined,
  now: number,
): { used: number; max: number } | null {
  const limits = state?.reported;
  return limits && limits.grabMax > 0 && now - state.reportedAt < reportTtlMs
    ? { used: limits.grabCurrent, max: limits.grabMax }
    : null;
}

export function grabQuotaSpent(state: State | undefined, now: number): boolean {
  const quota = reportedGrabs(state, now);
  return quota !== null && quota.used >= quota.max;
}

/** The gap the instance sets between its search requests. */
export function searchGapMs(instance: Instance): number {
  const set = instance.config.search_gap_seconds;
  return typeof set === "number"
    ? Math.max(Math.trunc(set) * 1000, 0)
    : defaultSearchGapMs;
}

export const gapOf = (state: State, instance: Instance): number =>
  Math.max(searchGapMs(instance), state.widened);

export const manualGap = (gap: number): number =>
  gap <= 0 ? 0 : Math.max(gap / 2, manualGapFloorMs);

/** A slow answer widens the gap and doesn't count towards the usual time; each other one narrows it again. */
export function noteAnswerTime(
  state: State,
  took: number,
  configured: number,
): void {
  if (
    state.answers >= usualSamples &&
    took > slowFloorMs &&
    took > slowFactor * state.usual
  ) {
    state.widened = Math.min(
      Math.max(state.widened, configured, 1000) * 2,
      maxGapMs,
    );
    return;
  }
  if (state.widened > 0) {
    state.widened /= 2;
    if (state.widened <= configured) state.widened = 0;
  }
  state.usual =
    state.answers === 0 ? took : state.usual + (took - state.usual) / 5;
  state.answers++;
}

/** Applies a `rate_limited` error to the kinds of request it covers. */
export function pause(state: State, error: PluginError, now: number): void {
  const until =
    now + (error.retryAfterMs > 0 ? error.retryAfterMs : defaultPauseMs);
  if (error.limit !== "grab") state.searchUntil = until;
  if (error.limit !== "search") state.grabUntil = until;
}
