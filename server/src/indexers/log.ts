/**
 * The Log hears of an indexer when its state changes, not at each request: `changes` compares the conditions an indexer
 * is in now with those it last told the Log of, and gives one event per difference. The request that made the
 * difference supplies the trigger; a condition that merely runs out is noticed by the next request or sweep check.
 */
import type { EventKind } from "../api/contract/events.ts";
import type { NewEvent } from "../history/history.ts";
import { triggerNow } from "../history/trigger.ts";
import type { Instance } from "../plugins/instances.ts";
import {
  budget,
  type Condition,
  gapOf,
  overShare,
  slowFactor,
  type State,
  sweepShare,
} from "./state.ts";

const conditions: Condition[] = [
  "paused",
  "backed_off",
  "slow",
  "sweep_stopped",
];
const clock = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC`;
const duration = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  if (seconds % 3600 === 0 && seconds) return `${seconds / 3600}h`;
  return seconds % 60 === 0 && seconds ? `${seconds / 60}m` : `${seconds}s`;
};

function recovered(state: State, was: Condition): string {
  if (state.configChanged)
    return "recovered: the indexer's connection settings were changed";
  if (was === "paused") return "recovered: the pause ended";
  if (was === "backed_off")
    return state.failures === 0
      ? "recovered: it answered a search"
      : "recovered: the back-off ended";
  if (was === "slow")
    return "recovered: answers came quickly again, so the gap is back to the configured one";
  return "recovered: the daily budget rolled over or the indexer reported a fresh count";
}

export function changes(
  instance: Instance,
  state: State,
  now: number,
): NewEvent[] {
  const trigger = triggerNow() ?? {
    kind: "job" as const,
    actor: null,
    via: "indexers",
  };
  const perDay = instance.config.api_requests_per_day;
  const spent = budget(state, now, typeof perDay === "number" ? perDay : 0);
  const isIn: Record<Condition, boolean> = {
    paused: state.searchUntil > now || state.grabUntil > now,
    backed_off: state.backoffUntil > now && state.last !== null,
    slow: state.widened > 0,
    sweep_stopped: overShare(spent),
  };
  const events: NewEvent[] = [];
  for (const condition of conditions) {
    if (isIn[condition] === state.shown.has(condition)) continue;
    const data: Record<string, unknown> = {
      indexer_id: instance.id,
      indexer_name: instance.name,
    };
    const add = (kind: EventKind, message: string, reason: string) =>
      events.push({ kind, message, reason, trigger, data });
    const name = instance.name;
    if (!isIn[condition]) {
      state.shown.delete(condition);
      data.was = condition;
      add(
        "indexer_recovered",
        `${name} recovered`,
        recovered(state, condition),
      );
      continue;
    }
    state.shown.add(condition);
    if (condition === "paused") {
      const searches = state.searchUntil > now;
      const grabs = state.grabUntil > now;
      const scope =
        searches && grabs ? "searches and Grabs" : grabs ? "Grabs" : "searches";
      const until = Math.max(
        searches ? state.searchUntil : 0,
        grabs ? state.grabUntil : 0,
      );
      Object.assign(data, { scope, until: new Date(until).toISOString() });
      add(
        "indexer_paused",
        `${name} paused: ${scope} wait`,
        `limit: the indexer's request limit was reached; ${scope} wait until ${clock(until)}`,
      );
    } else if (condition === "backed_off") {
      const wait = duration(state.backoffUntil - now);
      Object.assign(data, {
        failures: state.failures,
        until: new Date(state.backoffUntil).toISOString(),
      });
      add(
        "indexer_backed_off",
        `${name} backed off for ${wait}`,
        `error: ${state.last!.message} (failure ${state.failures} in a row); left alone for ${wait}`,
      );
    } else if (condition === "slow") {
      const gap = gapOf(state, instance);
      data.gap_seconds = gap / 1000;
      add(
        "indexer_slow",
        `${name} is slow: searches ${duration(gap)} apart`,
        `slow: an answer took over ${slowFactor} times the usual ${Math.round(state.usual)}ms; the gap between searches is now ${duration(gap)}`,
      );
    } else {
      Object.assign(data, { used: spent.used, budget: spent.max });
      add(
        "indexer_sweep_stopped",
        `Sweeps stopped for ${name}`,
        `budget: ${spent.used} of ${spent.max} searches used today, and sweeps stop at ${sweepShare} %`,
      );
    }
  }
  state.configChanged = false;
  return events;
}
