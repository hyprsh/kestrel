/**
 * The host of the indexer.v1 plugins. It owns what a plugin leaves to its host: which indexers are asked, one lane per
 * enabled indexer and all in parallel (or only those of one priority, for a caller that asks the groups in turn); paging
 * through a result; falling back from an ID search to a text search; caching each indexer's caps; and the budgets,
 * pacing and pauses of `state.ts`, which every request and every NZB fetch goes through.
 */
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import { debug } from "../log.ts";
import type {
  Caps,
  Indexer,
  Media,
  Release,
  SearchCaps,
  SearchQuery,
} from "../plugins/indexer.ts";
import {
  connectionOf,
  type Instance,
  type Instances,
} from "../plugins/instances.ts";
import {
  asPluginError,
  type ErrorCode,
  type Limit,
  numberOf,
  PluginError,
} from "../plugins/plugin.ts";
import { isIndexer } from "../plugins/registry.ts";
import { changes } from "./log.ts";
import { noteSeasonAnswer, recall, remember } from "./seasons.ts";
import * as rules from "./state.ts";
import type { State } from "./state.ts";

/** The id names no indexer instance. */
export class NoSuchIndexer extends Error {
  override name = "NoSuchIndexer";
  constructor() {
    super("no such indexer");
  }
}

const capsTtlMs = 7 * 24 * 3_600_000; // Radarr keeps caps for a week
const defaultPage = 100;
const maxPages = 10;
/** How long indexer_searches rows are kept: a little more than the longest Overview range. */
const searchKeepMs = 100 * 24 * 3_600_000;

/** What an indexer is assumed to offer when it will not say. */
const defaultCaps: Caps = {
  pageSize: defaultPage,
  maxPageSize: 0,
  text: { available: true, params: ["q"] },
  movie: { available: true, params: ["q", "imdbid"] },
  tv: { available: true, params: ["q", "tvdbid", "season", "ep"] },
  categories: [],
};

/** What to look for, whichever way each indexer can be asked. */
export interface Query {
  media: Media;
  /** An indexer is asked by ID first, when it supports any of these. */
  imdbId?: string;
  tmdbId?: number;
  tvdbId?: number;
  /** Tried as text, in order, when an ID search finds nothing or cannot be made; `year` narrows a Movie's. */
  titles?: string[];
  year?: number;
  season?: string;
  episode?: string;
}

export interface How {
  /** A sweep: stops at 80 % of the daily budget and keeps the sweep's longer gap. */
  sweep?: boolean;
  /** The admin is waiting: half the gap, and never answered from what an earlier whole-Series request returned. */
  manual?: boolean;
  /** A manual search that asks a whole Series and then each season: they share the one whole-Series answer. */
  spread?: boolean;
  /** Asks only the indexer with this id. */
  only?: number;
  signal?: AbortSignal;
  /** Gets the id of each indexer a search request really went to. */
  asked?: Set<number>;
  /** Gets what each indexer returned as soon as it is done, while the others are still being asked. */
  answered?: (releases: Found[]) => void;
}

export interface Found extends Release {
  indexerId: number;
  indexerName: string;
  indexerPriority: number;
  /** The feed it came from; null for a search. */
  media: Media | null;
  /** True when an ID search found it; false for a text hit, which the caller should match against the Title's names. */
  byId: boolean;
}

/** One indexer that could not answer fully. */
export interface Failure {
  indexerId: number;
  indexerName: string;
  code: ErrorCode;
  message: string;
  retryAfterMs: number;
  limit?: Limit;
}

export interface Result {
  /** A failing indexer's partial answer is kept next to its failure. */
  releases: Found[];
  failures: Failure[];
  /** An indexer's id to the row recording its lane of a search (see `markFit`); empty for the feed. */
  searches: Map<number, number>;
}

export interface IndexerStatus {
  /** `searchMax` is 0 when there is no budget to know. */
  searchUsed: number;
  searchMax: number;
  /** The indexer's own download quota, else the configured one and today's count; 0 when neither. */
  grabUsed: number;
  grabMax: number;
  /** 0 when not paused. A spent quota the indexer reported pauses Grabs with no end. */
  searchPausedUntil: number;
  grabsPausedUntil: number;
  grabsPaused: boolean;
  backoffUntil: number;
  gapMs: number;
  /** Slow answers have made the gap longer than the configured one. */
  widened: boolean;
  /** When the last search request queued on the gap is let go; 0 when none waits. */
  waitUntil: number;
  sweepsStopped: boolean;
}

export interface IndexersDeps {
  instances: Instances;
  store: Store;
  history: History;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });

const supports = (caps: SearchCaps, param: string) =>
  !caps.params.length || caps.params.includes(param);

/** The ID search the indexer can serve, if any. */
function idQuery(query: Query, caps: Caps): SearchQuery | null {
  if (query.media === "music") return null;
  const can = query.media === "tv" ? caps.tv : caps.movie;
  if (!can.available) return null;
  const out: SearchQuery = {
    media: query.media,
    mode: "ids",
    season: query.season,
    episode: query.episode,
  };
  if (query.imdbId && supports(can, "imdbid")) out.imdbId = query.imdbId;
  // tmdbid is rare enough that an indexer must name it.
  if (query.tmdbId && can.params.includes("tmdbid")) out.tmdbId = query.tmdbId;
  if (query.tvdbId && supports(can, "tvdbid")) out.tvdbId = query.tvdbId;
  return out.imdbId || out.tmdbId || out.tvdbId ? out : null;
}

/** What a request asks for, in words for the debug lines. */
const asks = (q: SearchQuery): string =>
  [
    { tv: "Series", movie: "Movies", music: "Music" }[q.media],
    q.mode === "rss" && "feed",
    q.text && JSON.stringify(q.text),
    q.imdbId && `imdb=${q.imdbId}`,
    q.tmdbId && `tmdb=${q.tmdbId}`,
    q.tvdbId && `tvdb=${q.tvdbId}`,
    q.season && `season=${q.season}`,
    q.episode && `episode=${q.episode}`,
    q.offset && `offset=${q.offset}`,
  ]
    .filter(Boolean)
    .join(" ");

/** The free-text searches for the titles, without repeats. */
function textQueries({ media, titles = [], year }: Query): string[] {
  const out = new Map<string, string>();
  for (const title of titles) {
    let text = title.split(/\s+/).filter(Boolean).join(" ");
    if (!text) continue;
    if (media === "movie" && year) text = `${text} ${year}`;
    if (!out.has(text.toLowerCase())) out.set(text.toLowerCase(), text);
  }
  return [...out.values()];
}

const pageSize = (caps: Caps) =>
  caps.maxPageSize || caps.pageSize || defaultPage;

const failureOf = (
  instance: Instance,
  error: unknown,
  signal?: AbortSignal,
): Failure => {
  const e = signal?.aborted
    ? new PluginError("unavailable", "did not finish in time")
    : asPluginError(error);
  return {
    indexerId: instance.id,
    indexerName: instance.name,
    code: e.code,
    message: e.message,
    retryAfterMs: e.retryAfterMs,
    limit: e.limit,
  };
};

/** A rate limit is a pause, not a failure of the indexer. */
const rateLimited = (failure: Failure | null) =>
  failure !== null &&
  (failure.limit !== undefined || failure.code === "rate_limited");

const paused = (limit: Limit, retryAfterMs: number, message: string) =>
  new PluginError("rate_limited", message, { retryAfterMs, limit });

const utcDate = (at: number) => new Date(at).toISOString().slice(0, 10);
const nextUtcMidnight = (at: number) => (rules.utcDay(at) + 1) * 86_400_000;

export function createIndexers({
  instances,
  store: { db },
  history,
  now = Date.now,
  sleep = wait,
}: IndexersDeps) {
  const capsCache = new Map<
    number,
    { caps: Caps; at: number; config: string }
  >();
  const states = new Map<number, State>();

  function stateOf(instance: Instance): State {
    const config = JSON.stringify(instance.config);
    let state = states.get(instance.id);
    if (!state) states.set(instance.id, (state = rules.newState(config)));
    else if (state.config !== config) rules.reconfigure(state, config);
    return state;
  }

  const tell = (instance: Instance, state: State, at: number) => {
    for (const event of changes(instance, state, at)) history.record(event);
  };

  function pluginOf(instance: Instance): Indexer | null {
    const plugin = instances.registry.get(instance.pluginId);
    return plugin && isIndexer(plugin) ? plugin : null;
  }

  const enabled = () => instances.enabled("indexer.v1");

  // Whether a search request may go out now: throws saying why not, else how long it must hold back first. The wait is
  // reserved, so the next request queues behind it. The feed keeps no gap.
  function gate(instance: Instance, query: SearchQuery, how: How): number {
    const at = now();
    const state = stateOf(instance);
    try {
      if (state.searchUntil > at)
        throw paused(
          "search",
          state.searchUntil - at,
          "searches are paused: the indexer's request limit was reached",
        );
      if (state.backoffUntil > at && state.last)
        throw new PluginError(state.last.code, state.last.message);
      let gap = rules.gapOf(state, instance);
      if (how.sweep) {
        const spent = rules.budget(
          state,
          at,
          numberOf(connectionOf(instance), "api_requests_per_day"),
        );
        if (rules.overShare(spent)) {
          throw paused(
            "search",
            0,
            `sweeps stop at ${rules.sweepShare} % of the daily search budget (${spent.used} of ${spent.max} used)`,
          );
        }
        if (!spent.max) gap = Math.max(gap, rules.sweepGapMs);
      } else if (how.manual) {
        gap = rules.manualGap(gap);
      }
      if (query.mode === "rss") return 0;
      state.lastStart = Math.max(state.lastStart + gap, at);
      return state.lastStart - at;
    } finally {
      tell(instance, state, at);
    }
  }

  // Records how one search request went.
  function note(
    instance: Instance,
    limits: rules.State["reported"],
    error: unknown,
    took: number,
    signal?: AbortSignal,
  ): void {
    const at = now();
    const state = stateOf(instance);
    rules.budget(state, at, 0); // rolls the day over
    state.used++;
    if (limits) Object.assign(state, { reported: limits, reportedAt: at });
    if (error === undefined) {
      Object.assign(state, { failures: 0, backoffUntil: 0, last: null });
      rules.noteAnswerTime(state, took, rules.searchGapMs(instance));
    } else if (!signal?.aborted) {
      const e = asPluginError(error);
      if (e.code === "rate_limited") rules.pause(state, e, at);
      else if (e.code !== "not_found") {
        state.failures++;
        state.backoffUntil =
          at +
          rules.errorBackoffMs[
            Math.min(state.failures, rules.errorBackoffMs.length) - 1
          ]!;
        state.last = e;
      }
    }
    tell(instance, state, at);
  }

  /** One search request to an indexer, if the host lets it. */
  async function ask(
    plugin: Indexer,
    instance: Instance,
    query: SearchQuery,
    how: How,
  ) {
    how.signal?.throwIfAborted();
    let hold: number;
    try {
      hold = gate(instance, query, how);
    } catch (error) {
      debug(
        () =>
          `indexers: ${instance.name} not asked for ${asks(query)}: ${failureOf(instance, error).message}`,
      );
      throw error;
    }
    if (hold > 0) await sleep(hold, how.signal);
    how.asked?.add(instance.id);
    const start = now();
    try {
      const result = await plugin.search(
        connectionOf(instance),
        query,
        how.signal,
      );
      const took = now() - start;
      note(instance, result.limits, undefined, took);
      debug(
        () =>
          `indexers: ${instance.name} asked for ${asks(query)}: ${result.releases.length} Releases in ${took} ms`,
      );
      return result;
    } catch (error) {
      const took = now() - start;
      note(instance, null, error, took, how.signal);
      debug(
        () =>
          `indexers: ${instance.name} asked for ${asks(query)}: failed in ${took} ms: ${failureOf(instance, error, how.signal).message}`,
      );
      throw error;
    }
  }

  // Cached until a week old or the config changes. An indexer whose caps cannot be read is searched with the usual
  // defaults; the search itself reports a real problem.
  async function capsOf(
    plugin: Indexer,
    instance: Instance,
    signal?: AbortSignal,
  ): Promise<Caps> {
    const config = JSON.stringify(instance.config);
    const kept = capsCache.get(instance.id);
    if (kept && kept.config === config && now() - kept.at < capsTtlMs)
      return kept.caps;
    try {
      const caps = await plugin.caps(connectionOf(instance), signal);
      capsCache.set(instance.id, { caps, at: now(), config });
      return caps;
    } catch {
      return defaultCaps;
    }
  }

  /** Runs `query` until the indexer has no more, handing each page to `keep`. */
  async function pages(
    plugin: Indexer,
    instance: Instance,
    query: SearchQuery,
    caps: Caps,
    how: How,
    keep: (releases: Release[]) => void,
  ): Promise<void> {
    const limit = pageSize(caps);
    let count = 0;
    for (let i = 0; i < maxPages; i++) {
      const result = await ask(
        plugin,
        instance,
        { ...query, limit, offset: count },
        how,
      );
      keep(result.releases);
      count += result.releases.length;
      if (
        result.releases.length < limit ||
        (result.total > 0 && count >= result.total)
      )
        break;
    }
  }

  // One query's releases, the partial ones kept when a later page fails. `collapsed` is set when the query was a season
  // search turned into the whole-Series one for an indexer that ignores the season.
  async function page(
    plugin: Indexer,
    instance: Instance,
    query: SearchQuery,
    caps: Caps,
    how: How,
    collapsed: boolean,
    releases: Release[],
  ): Promise<void> {
    // Such an indexer is asked for the whole Series once in a while. A manual search wants a fresh answer, except that
    // the seasons of its own spread share the answer its whole-Series search just got.
    const memo =
      query.media === "tv" &&
      !query.season &&
      (!how.manual || how.spread) &&
      stateOf(instance).seasons.ignores;
    if (memo && (!how.manual || (how.spread && collapsed))) {
      const kept = recall(stateOf(instance).seasons, query, now());
      if (kept) return void releases.push(...kept);
    }
    await pages(plugin, instance, query, caps, how, (found) =>
      releases.push(...found),
    );
    if (memo) remember(stateOf(instance).seasons, query, releases, now());
  }

  const tag = (
    instance: Instance,
    releases: Release[],
    byId: boolean,
    media: Media | null,
  ): Found[] =>
    releases.map((r) => ({
      ...r,
      indexerId: instance.id,
      indexerName: instance.name,
      indexerPriority: instance.priority,
      media,
      byId,
    }));

  interface Lane {
    releases: Found[];
    failure: Failure | null;
  }

  /** One indexer's whole search. */
  async function searchLane(
    instance: Instance,
    plugin: Indexer,
    wanted: Query,
    how: How,
    out: Lane,
  ): Promise<void> {
    let query = wanted;
    const collapsed =
      query.media === "tv" &&
      !!query.season &&
      stateOf(instance).seasons.ignores;
    if (collapsed) query = { ...query, season: undefined, episode: undefined };

    const seen = new Set<string>();
    const run = async (search: SearchQuery, byId: boolean, caps: Caps) => {
      const releases: Release[] = [];
      try {
        await page(plugin, instance, search, caps, how, collapsed, releases);
      } finally {
        const fresh = releases.filter(
          (r) => !seen.has(r.guid) && seen.add(r.guid),
        );
        out.releases.push(...tag(instance, fresh, byId, null));
      }
      return releases;
    };

    const caps = await capsOf(plugin, instance, how.signal);
    const byId = idQuery(query, caps);
    if (byId) {
      const releases = await run(byId, true, caps);
      if (noteSeasonAnswer(stateOf(instance).seasons, byId, releases)) {
        console.log(
          `indexers: ${instance.name} returns the same Releases for different seasons; asking it once for the whole Series`,
        );
      }
      if (releases.length) return;
    }
    for (const text of textQueries(query)) {
      await run(
        {
          media: query.media,
          mode: "text",
          text,
          season: query.season,
          episode: query.episode,
        },
        false,
        caps,
      );
    }
  }

  /** One indexer's feed: one request per kind of media and no paging. A feed that fails does not stop the other. */
  async function rssLane(
    instance: Instance,
    plugin: Indexer,
    how: How,
    out: Lane,
  ): Promise<void> {
    const caps = await capsOf(plugin, instance, how.signal);
    for (const media of ["movie", "tv"] as const) {
      try {
        const result = await ask(
          plugin,
          instance,
          { media, mode: "rss", limit: pageSize(caps) },
          how,
        );
        out.releases.push(...tag(instance, result.releases, false, media));
      } catch (error) {
        out.failure ??= failureOf(instance, error, how.signal);
      }
    }
  }

  // Keeps how one indexer's lane of a search went. A database that cannot write loses the row, not the search.
  function recordSearch(
    instance: Instance,
    releases: number,
    ok: boolean,
    took: number,
  ): number | null {
    try {
      const { lastInsertRowid } = db
        .query(
          "INSERT INTO indexer_searches (indexer_id, indexer_name, at, ok, releases, duration_ms) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(instance.id, instance.name, now(), ok, releases, Math.round(took));
      db.query("DELETE FROM indexer_searches WHERE at < ?").run(
        now() - searchKeepMs,
      );
      return Number(lastInsertRowid);
    } catch (error) {
      console.warn(
        `indexers: cannot record a search of ${instance.name}:`,
        error,
      );
      return null;
    }
  }

  // One lane per indexer, in parallel. With `record`, each lane that really asked its indexer is kept in
  // indexer_searches (the Overview's Hit and Answer columns).
  async function fan(
    asked: Instance[],
    record: boolean,
    how: How,
    run: (instance: Instance, plugin: Indexer, lane: Lane) => Promise<void>,
  ): Promise<Result> {
    const lanes = await Promise.all(
      asked.map(async (instance) => {
        const lane: Lane = { releases: [], failure: null };
        const start = now();
        const plugin = pluginOf(instance);
        if (!plugin) {
          lane.failure = {
            indexerId: instance.id,
            indexerName: instance.name,
            code: "invalid",
            message: "the indexer's plugin is not installed",
            retryAfterMs: 0,
          };
        } else {
          try {
            await run(instance, plugin, lane);
          } catch (error) {
            lane.failure = failureOf(instance, error, how.signal);
          }
        }
        const took = now() - start;
        how.answered?.(lane.releases);
        return { instance, ...lane, took };
      }),
    );
    const out: Result = { releases: [], failures: [], searches: new Map() };
    for (const { instance, releases, failure, took } of lanes) {
      out.releases.push(...releases);
      if (failure) out.failures.push(failure);
      // A search the caller cancelled says nothing about the indexer.
      if (rateLimited(failure) || (failure && how.signal?.aborted)) continue;
      instances.observe(
        instance.id,
        failure ? new PluginError(failure.code, failure.message) : undefined,
      );
      if (record && !how.signal?.aborted) {
        const id = recordSearch(instance, releases.length, !failure, took);
        if (id !== null) out.searches.set(instance.id, id);
      }
    }
    return out;
  }

  // False when the day's limit is used up, null when the database cannot write: the Grab then goes ahead uncounted.
  function takeGrab(id: number, day: string, limit: number): boolean | null {
    try {
      const { changes: taken } = db
        .query(
          `INSERT INTO indexer_grab_counts (indexer_id, day, grabs) SELECT ?1, ?2, 1
           WHERE coalesce((SELECT grabs FROM indexer_grab_counts WHERE indexer_id = ?1 AND day = ?2), 0) < ?3
           ON CONFLICT (indexer_id, day) DO UPDATE SET grabs = grabs + 1`,
        )
        .run(id, day, limit || Number.MAX_SAFE_INTEGER);
      if (!taken) return false;
      db.query(
        "DELETE FROM indexer_grab_counts WHERE indexer_id = ? AND day < ?",
      ).run(id, day);
      return true;
    } catch (error) {
      console.warn("indexers: cannot count a Grab:", error);
      return null;
    }
  }

  // Gives the slot back after a fetch that returned no NZB.
  function giveBackGrab(id: number, day: string): void {
    try {
      db.query(
        "UPDATE indexer_grab_counts SET grabs = max(grabs - 1, 0) WHERE indexer_id = ? AND day = ?",
      ).run(id, day);
    } catch (error) {
      console.warn("indexers: cannot give back a Grab:", error);
    }
  }

  const grabsToday = (id: number, at: number) =>
    db
      .query<{ grabs: number }, [number, string]>(
        "SELECT grabs FROM indexer_grab_counts WHERE indexer_id = ? AND day = ?",
      )
      .get(id, utcDate(at))?.grabs ?? 0;

  // The grabs_per_day in force: 0 when blank, or when a current quota the indexer reports decides instead.
  const configuredGrabs = (id: number, perDay: number, at: number) =>
    perDay > 0 && !rules.reportedGrabs(states.get(id), at) ? perDay : 0;

  function status(
    id: number,
    apiRequestsPerDay: number,
    grabsPerDay: number,
    gap: number,
  ): IndexerStatus {
    const at = now();
    const state = states.get(id) ?? rules.newState(""); // nothing learned yet; not kept
    const search = rules.budget(state, at, apiRequestsPerDay);
    const limit = configuredGrabs(id, grabsPerDay, at);
    const grabs = limit
      ? { used: grabsToday(id, at), max: limit }
      : (rules.reportedGrabs(state, at) ?? { used: 0, max: 0 });
    let grabsPausedUntil = state.grabUntil > at ? state.grabUntil : 0;
    if (limit && grabs.used >= limit) grabsPausedUntil ||= nextUtcMidnight(at);
    return {
      searchUsed: search.used,
      searchMax: search.max,
      grabUsed: grabs.used,
      grabMax: grabs.max,
      searchPausedUntil: state.searchUntil > at ? state.searchUntil : 0,
      grabsPausedUntil,
      grabsPaused: grabsPausedUntil > 0 || rules.grabQuotaSpent(state, at),
      backoffUntil: state.backoffUntil > at ? state.backoffUntil : 0,
      gapMs: Math.max(gap, state.widened),
      widened: state.widened > gap,
      waitUntil: state.lastStart > at ? state.lastStart : 0,
      sweepsStopped: rules.overShare(search),
    };
  }

  // Why a sweep would leave an indexer alone now, or null.
  function blocked(
    instance: Instance,
    state: State,
    at: number,
  ): "paused" | "backed off" | "80 % of budget" | null {
    if (state.searchUntil > at) return "paused";
    if (state.backoffUntil > at && state.last) return "backed off";
    return rules.overShare(
      rules.budget(
        state,
        at,
        numberOf(connectionOf(instance), "api_requests_per_day"),
      ),
    )
      ? "80 % of budget"
      : null;
  }

  return {
    /** Every enabled indexer, in parallel. Lanes cut off by the signal report an `unavailable` failure. */
    search: (query: Query, how: How = {}) =>
      fan(
        enabled().filter((i) => how.only === undefined || i.id === how.only),
        true,
        how,
        (i, p, lane) => searchLane(i, p, query, how, lane),
      ),

    /** `search` over the enabled indexers of one priority group. */
    searchGroup: (query: Query, priority: number, how: How = {}) =>
      fan(
        enabled().filter((i) => i.priority === priority),
        true,
        how,
        (i, p, lane) => searchLane(i, p, query, how, lane),
      ),

    /** The priorities of the enabled indexers, lowest first and each once: the groups an automatic search asks in turn. */
    priorities: (): number[] =>
      [...new Set(enabled().map((i) => i.priority))].sort((a, b) => a - b),

    /** The newest releases of every enabled indexer. */
    rss: (how: How = {}) =>
      fan(enabled(), false, how, (i, p, lane) => rssLane(i, p, how, lane)),

    enabledCount: () => enabled().length,

    /** The indexers a search asks, with what decides how they are asked. */
    enabled: () =>
      enabled().map(({ id, priority, config }) => ({ id, priority, config })),

    /** Says which indexers' lanes of a search returned a Release that fit. */
    markFit(searches: Map<number, number>, fitting: Set<number>): void {
      const ids = [...searches]
        .filter(([indexer]) => fitting.has(indexer))
        .map(([, row]) => row);
      if (ids.length)
        db.query(
          "UPDATE indexer_searches SET fit = 1 WHERE id IN (SELECT value FROM json_each(?))",
        ).run(JSON.stringify(ids));
    },

    /** A release's NZB from the indexer it came from. */
    async fetch(
      indexerId: number,
      downloadUrl: string,
      signal?: AbortSignal,
    ): Promise<Uint8Array> {
      const instance = instances.find(indexerId);
      const plugin =
        instance?.contract === "indexer.v1" ? pluginOf(instance) : null;
      if (!instance || !plugin) throw new NoSuchIndexer();
      const at = now();
      const state = stateOf(instance);
      if (state.grabUntil > at)
        throw paused(
          "grab",
          state.grabUntil - at,
          "Grabs are paused: the indexer's download limit was reached",
        );
      if (rules.grabQuotaSpent(state, at))
        throw paused(
          "grab",
          0,
          "Grabs are paused: the indexer's download quota is spent",
        );
      const limit = configuredGrabs(
        instance.id,
        numberOf(connectionOf(instance), "grabs_per_day"),
        at,
      );
      // Every Grab is counted, limit or not, so a limit set later applies to today's count. The slot is taken before
      // the plugin is asked, so two fetches cannot both take the last one.
      const day = utcDate(at);
      const counted = takeGrab(instance.id, day, limit);
      if (counted === false)
        throw paused(
          "grab",
          nextUtcMidnight(at) - at,
          "Grabs are paused: the indexer's Grabs per day are used up",
        );
      try {
        return await plugin.fetch(connectionOf(instance), downloadUrl, signal);
      } catch (error) {
        if (counted) giveBackGrab(instance.id, day);
        const e = asPluginError(error);
        if (!signal?.aborted && e.code === "rate_limited")
          rules.pause(stateOf(instance), e, now());
        throw error;
      }
    },

    /** Whether the host has seen the indexer return the same Releases for different seasons of one Series. */
    ignoresSeason: (indexerId: number): boolean =>
      states.get(indexerId)?.seasons.ignores ?? false,

    /** Whether a sweep could search at all now. True with no enabled indexer, so the sweep says that itself. */
    canSweep(): boolean {
      const all = enabled();
      const at = now();
      let free = all.length === 0;
      for (const instance of all) {
        const state = stateOf(instance);
        tell(instance, state, at);
        if (!blocked(instance, state, at)) free = true;
      }
      return free;
    },

    /**
     * Why a sweep cannot search: `budget` when only the 80 % stop blocks it, `names` the indexers with the cause.
     * `all` when none is blocked by that stop alone, so that a search which is not a sweep is refused too.
     */
    sweepBlock(): { budget: boolean; all: boolean; names: string[] } {
      const at = now();
      let budget = true;
      let all = true;
      const names: string[] = [];
      for (const instance of enabled()) {
        const why = blocked(instance, stateOf(instance), at);
        if (!why) continue;
        if (why === "80 % of budget") all = false;
        else budget = false;
        names.push(`${instance.name} (${why})`);
      }
      return { budget: budget && names.length > 0, all, names };
    },

    /** Whether the indexer's Grabs are paused now. */
    grabsPaused(indexerId: number): boolean {
      const instance = instances.find(indexerId);
      const perDay = instance
        ? numberOf(connectionOf(instance), "grabs_per_day")
        : 0;
      return status(indexerId, 0, perDay, 0).grabsPaused;
    },

    /** Each enabled indexer's budget and pauses, for the search status. */
    statuses(): (IndexerStatus & { instanceId: number; name: string })[] {
      return enabled().map((instance) => {
        const connection = connectionOf(instance);
        const found = status(
          instance.id,
          numberOf(connection, "api_requests_per_day"),
          numberOf(connection, "grabs_per_day"),
          rules.searchGapMs(instance),
        );
        return { instanceId: instance.id, name: instance.name, ...found };
      });
    },

    /** An indexer's budget and pauses, from its api_requests_per_day, grabs_per_day and search gap settings. */
    status,
  };
}

export type Indexers = ReturnType<typeof createIndexers>;
