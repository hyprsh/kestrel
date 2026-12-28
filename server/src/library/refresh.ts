// Keeps Titles' metadata current: every day those a provider reports changed, and any not refreshed for 30 days.
import { withTrigger } from "../history/trigger.ts";
import type { History } from "../history/history.ts";
import type { Loop, Pass } from "../jobs/runner.ts";
import { MetadataError } from "../metadata/error.ts";
import type { Posters } from "../metadata/posters.ts";
import type { TmdbProvider } from "../metadata/tmdb.ts";
import { seriesIn, type TvdbProvider } from "../metadata/tvdb.ts";
import type { Profiles } from "../profiles/service.ts";
import type { Documents } from "../settings/documents.ts";
import type { Library } from "./service.ts";

const hour = 60 * 60 * 1000;
const day = 24 * hour;
/** How stale a Title may get before it is refreshed whether or not a change is reported (TMDB's terms: under six months). */
const fullRefreshAfter = 30 * day;
/** How far back the changes feeds are asked. */
// The query runs to tomorrow, and TMDB takes at most 14 days of it.
const changesWindow = 13 * day;
/** How many Titles refresh at once. */
const workers = 2;
/** The settings key holding when the last daily pass ran. */
const lastRunKey = "metadata_refresh";

export interface RefresherDeps {
  library: Library;
  tmdb: Pick<TmdbProvider, "movie" | "series" | "changes">;
  tvdb: TvdbProvider;
  posters: Posters;
  history: History;
  profiles: Profiles;
  documents: Documents;
  /** Told of a Title whose English title or year a refresh changed, so that its folder and files follow. */
  renamed?: (titleId: number) => Promise<void>;
  /** A Title the provider no longer has, and one a refresh could read again. */
  gone?: (titleId: number) => void;
  found?: (titleId: number) => void;
  now?: () => number;
}

type Ref = ReturnType<Library["refreshable"]>[number];

export function createRefresher({
  library,
  tmdb,
  tvdb,
  posters,
  history,
  profiles,
  documents,
  renamed,
  gone,
  found,
  now = Date.now,
}: RefresherDeps) {
  const stopping = new AbortController();
  const running = new Set<Promise<void>>();
  const waiting: number[] = [];

  const report = (id: number, message: (title: string) => string) =>
    history.record({
      kind: "title_refreshed",
      titleId: id,
      message: message(library.detail(id).title),
      reason: "a metadata refresh ran",
    });

  /** Refreshes one Title and says why nothing was written, if so: a frozen Title and one gone upstream keep what is stored. */
  async function one(
    { id, kind, tmdbId, tvdbId }: Ref,
    signal: AbortSignal,
  ): Promise<string | null> {
    const named = () => JSON.stringify(library.naming(id));
    const before = named();
    try {
      let written: boolean;
      if (kind === "movie") {
        written = library.refreshMovie(id, await tmdb.movie(tmdbId, signal));
      } else {
        const details = await tmdb.series(tmdbId, signal);
        written = library.refreshSeries(
          id,
          details,
          await seriesIn(tvdb, tvdbId!, profiles.primaryLanguage(), signal),
        );
      }
      if (!written) return "it is frozen or was removed";
    } catch (error) {
      if (!(error instanceof MetadataError) || error.code !== "not_found")
        throw error;
      console.warn(`title ${id} is gone upstream: ${error.message}`);
      gone?.(id);
      return "the metadata provider no longer has it";
    }
    found?.(id);
    // The refresh stands whether or not the files could follow.
    if (named() !== before)
      await renamed?.(id).catch((error) =>
        console.warn(
          `renaming title ${id} failed:`,
          error instanceof Error ? error.message : error,
        ),
      );
    report(id, (title) => `Refreshed "${title}" from the metadata providers`);
    return null;
  }

  const failed = (id: number, error: unknown) => {
    const why = error instanceof Error ? error.message : String(error);
    console.warn(`refreshing title ${id} failed:`, why);
    return why;
  };

  /** One asked for by hand: it is reported whatever happens, so that whoever asked sees it end. */
  async function byHand(id: number, signal: AbortSignal): Promise<void> {
    const ref = library.refreshable().find((r) => r.id === id);
    const why = ref
      ? await one(ref, signal).catch((error) => failed(id, error))
      : "it is frozen";
    // Removed meanwhile, there is nothing left to say it about.
    if (why && !signal.aborted && library.has(id))
      report(id, (title) => `Could not refresh "${title}": ${why}`);
  }

  function drain(): void {
    while (
      running.size < workers &&
      waiting.length &&
      !stopping.signal.aborted
    ) {
      const id = waiting.shift()!;
      const task: Promise<void> = withTrigger(
        { kind: "job", actor: null, via: "refresh" },
        () => byHand(id, stopping.signal),
      ).finally(() => {
        running.delete(task);
        drain();
      });
      running.add(task);
    }
  }

  async function daily(pass: Pass): Promise<void> {
    const started = now();
    const last = documents.get<number>(lastRunKey);
    if (last !== undefined && started - last < day) return;
    await posters
      .sweep()
      .catch((error) =>
        console.warn("sweeping the poster cache failed:", error),
      );

    const since = new Date(Math.max(last ?? 0, started - changesWindow));
    const titles = library.refreshable();
    // A feed that cannot be read fails the whole pass, which is tried again at the next hourly check.
    const has = (kind: Ref["kind"]) => titles.some((t) => t.kind === kind);
    const movies = new Set(
      has("movie") ? await tmdb.changes("movie", since, pass.signal) : [],
    );
    const series = new Set(
      has("series") ? await tmdb.changes("series", since, pass.signal) : [],
    );
    const onTvdb = new Set(
      has("series") ? await tvdb.updates(since, pass.signal) : [],
    );
    const due = titles.filter(
      (t) =>
        started - t.refreshedAt > fullRefreshAfter ||
        (t.kind === "movie"
          ? movies.has(t.tmdbId)
          : series.has(t.tmdbId) || onTvdb.has(t.tvdbId!)),
    );

    let done = 0;
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(workers, due.length) }, async () => {
        while (next < due.length && !pass.signal.aborted) {
          const ref = due[next++]!;
          await one(ref, pass.signal).catch(
            (error) => pass.signal.aborted || failed(ref.id, error),
          );
          pass.progress(++done, due.length);
        }
      }),
    );
    if (!pass.signal.aborted) documents.put(lastRunKey, started);
  }

  const loop: Loop = {
    name: "refresh",
    run: daily,
    everyMs: hour,
    runsEveryMs: day,
  };

  return {
    loop,
    /** Refreshes a Title in the background. */
    enqueue(id: number): void {
      if (!waiting.includes(id)) waiting.push(id);
      drain();
    },
    /** Waits for what was enqueued. */
    async idle(): Promise<void> {
      while (running.size) await Promise.all(running);
    },
    /** Aborts what is in flight and waits for it. */
    async stop(): Promise<void> {
      stopping.abort();
      await Promise.all(running);
    },
  };
}

export type Refresher = ReturnType<typeof createRefresher>;
