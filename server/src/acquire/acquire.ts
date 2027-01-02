// Getting Releases for what is Wanted. What other pieces call is here.
import type { Store } from "../db/store.ts";
import type { Downloads } from "../downloads/downloads.ts";
import type { History } from "../history/history.ts";
import { withTrigger } from "../history/trigger.ts";
import type { Indexers } from "../indexers/indexers.ts";
import type { Loop } from "../jobs/runner.ts";
import { createDue } from "../library/due.ts";
import type { Library } from "../library/service.ts";
import type { Profiles, Resolution } from "../profiles/service.ts";
import { createBlocklist } from "./blocklist.ts";
import { createCooldown } from "./cooldown.ts";
import { isNarrow, type Scope } from "./episodes.ts";
import { createFacts, searchEnd, searchFailure } from "./facts.ts";
import { createGather } from "./gather.ts";
import { createSender, ReleaseExpired } from "./grab.ts";
import { createSearchLog, type Searched } from "./searchlog.ts";
import { type AlbumEnds, createImporting, type Retry } from "./importing.ts";
import { createOffers } from "./offers.ts";
import { createBlocked, createCache } from "./releases.ts";
import { createRss } from "./rss.ts";
import { createSearch, type Outcome } from "./search.ts";
import { createSubjects } from "./subject.ts";
import { createSweep } from "./sweep.ts";
import {
  createTracking,
  isOwn,
  type OwnDownloads,
  type Tracked,
} from "./track.ts";
import { createPlaceholders } from "./unlisted.ts";

export interface AcquireDeps {
  store: Store;
  history: History;
  downloads: Pick<Downloads, "add" | "list" | "remove">;
  indexers: Indexers;
  profiles: Profiles;
  library: {
    addPlaceholders(
      titleId: number,
      places: { season: number; number: number }[],
    ): void;
    markReleaseSeen(titleId: number): void;
    monitorEpisodes(
      titleId: number,
      episodeIds: number[],
      change: { uhd: boolean },
    ): void;
    wantCopy: Library["wantCopy"];
  };
  /** The search for Albums, which runs with that for Titles. */
  albums?: AlbumEnds & { run(signal?: AbortSignal): Promise<void> };
  /** The Albums Kestrel downloads itself. */
  own?: OwnDownloads;
  grabsPaused?: () => boolean;
  /** Told when the search status moved. */
  searchMoved?: () => void;
  /** Told when the queue moved without an event. */
  queueMoved?: () => void;
  /** Cuts off a manual search that starts now. */
  manualDeadline?: () => AbortSignal;
  now?: () => number;
}

export function createAcquire({
  store,
  history,
  downloads,
  indexers,
  profiles,
  library,
  albums,
  own,
  grabsPaused = () => false,
  searchMoved = () => {},
  queueMoved,
  manualDeadline,
  now = Date.now,
}: AcquireDeps) {
  const { db } = store;
  const blocklist = createBlocklist({ store, history, now });
  const cooldown = createCooldown({ store, now });
  const cache = createCache(now);
  const blocked = createBlocked(store);
  const subjectOf = createSubjects({ store, profiles, now });
  const send = createSender({
    store,
    history,
    indexers,
    downloads,
    cache,
    blocked,
    now,
  });
  const offers = createOffers({
    store,
    history,
    profiles,
    subjectOf,
    send,
    blocked,
    now,
  });
  const searches = createSearch({
    store,
    indexers,
    gather: createGather({
      indexers,
      cache,
      blocked,
      markReleaseSeen: library.markReleaseSeen,
      now,
    }),
    send,
    noteOffers: offers.note,
    recordFacts: createFacts({
      store,
      enabledIndexers: indexers.enabledCount,
      now,
    }),
    cache,
    placeholders: createPlaceholders({ library, history }),
    takeIn(titleId, resolution, episodeIds) {
      library.wantCopy(titleId, resolution, { episodeIds });
      if (resolution === "uhd" && episodeIds.length)
        library.monitorEpisodes(titleId, episodeIds, { uhd: true });
    },
    subjectOf,
    blocked,
    grabsPaused,
    manualDeadline,
    now,
  });

  /** Retries running, so that shutting down can wait for them. */
  const running = new Set<Promise<unknown>>();
  const stopped = new AbortController();

  /** The season or episodes a Grab was for; all of the Title for a Movie. */
  function scopeOf(grabId: number): Scope {
    const rows = db
      .query<{ id: number; season: number }, [number]>(
        "SELECT e.id, e.season FROM grab_episodes ge JOIN episodes e ON e.id = ge.episode_id WHERE ge.grab_id = ?",
      )
      .all(grabId);
    if (!rows.length) return {};
    const [season, other] = new Set(rows.map((r) => r.season));
    return {
      episodeIds: rows.map((r) => r.id),
      season: other === undefined ? season : undefined,
    };
  }

  /**
   * Counts a completed search that asked the indexers, from another trigger than the sweep, as the Version's search, so
   * that the sweep does not ask again. A narrowed one counts for the seasons it looked at.
   */
  function markSearched(
    versionId: number,
    titleId: number,
    at: number,
    out: Outcome,
    scope: Scope,
    upgrade: boolean,
  ): void {
    // One made while Grabs are paused could grab nothing, so it does not count.
    if (
      !out.queried ||
      upgrade ||
      grabsPaused() ||
      out.errors.length ||
      out.failures.length
    )
      return;
    const seasons = isNarrow(scope)
      ? [...new Set(out.wanted.flatMap((v) => v.units.map((u) => u.season)))]
      : undefined;
    schedule.searchedMissing(versionId, titleId, at, false, seasons);
  }

  /** Takes the next best Release from what the last search saw. One that finds nothing leaves the Version Wanted. */
  const retry: Retry = ({ id, titleId, versionId, upgrade }, why, canceled) => {
    const scope = scopeOf(id);
    const run = withTrigger(
      { kind: "retry", actor: null, via: null },
      async () => {
        const at = now();
        let out = await searches.search(titleId, [versionId], {
          scope,
          fromCache: true,
          upgrade,
          why,
          how: { signal: stopped.signal },
        });
        // A person who canceled asked for the next best: where the last search has none left, the indexers are asked.
        if (canceled && !out.grabbed.length && !out.queried)
          out = await searches.search(titleId, [versionId], {
            scope,
            upgrade,
            why,
            how: { manual: true, signal: stopped.signal },
          });
        markSearched(versionId, titleId, at, out, scope, upgrade);
        return out;
      },
    )
      .then((out) => {
        for (const error of out.errors)
          console.warn(`acquire: retry of Version ${versionId}: ${error}`);
      })
      .catch((error) => {
        if (!stopped.signal.aborted)
          console.warn(`acquire: retry of Version ${versionId}: ${error}`);
      })
      .finally(() => running.delete(run));
    running.add(run);
  };
  const importing = createImporting({
    store,
    history,
    downloads,
    own,
    blocklist,
    cooldown,
    retry,
    albums,
    queueMoved,
    now,
  });

  const grab = (id: number) =>
    db.query<Tracked, [number]>("SELECT * FROM grabs WHERE id = ?").get(id);

  /** Puts the Release of a Grab on the Blocklist; false for a Grab there is none of. */
  function blockGrab(grabId: number, reason: string): boolean {
    const g = grab(grabId);
    if (!g) return false;
    blocklist.block({
      releaseName: g.release_name,
      indexerId: g.indexer_id,
      guid: g.release_guid,
      publishedAt: g.published_at,
      size: g.size,
      reason,
      titleId: g.title_id ?? undefined,
      versionId: g.version_id ?? undefined,
      albumId: g.album_id ?? undefined,
      grabId: g.id,
    });
    return true;
  }

  const tracking = createTracking({
    store,
    history,
    downloads,
    own,
    blockGrab,
    retry: (g, why, canceled) => {
      if (g.album_id !== null)
        return canceled
          ? albums?.next(g.album_id)
          : albums?.failed({ id: g.id, album_id: g.album_id });
      if (g.title_id === null || g.version_id === null) return;
      // A canceled Release that was blocklisted waits like a rejected one; a failed download does not.
      if (canceled && !cooldown.note(g.version_id)) return;
      retry(
        {
          id: g.id,
          titleId: g.title_id,
          versionId: g.version_id,
          upgrade: g.is_upgrade === 1,
        },
        why,
        canceled,
      );
    },
    now,
  });

  const syncRss = createRss({
    store,
    indexers,
    searches,
    cache,
    subjectOf,
    noteOffers: offers.note,
    blocked,
    markReleaseSeen: library.markReleaseSeen,
    grabsPaused,
    now,
  });
  const schedule = createDue({ store, profiles, now });
  const logSearch = createSearchLog({ store, history });
  const sweep = createSweep({
    schedule,
    search: searches.search,
    albums: async (signal) => albums?.run(signal),
    indexers,
    logSearch,
    history,
    grabsPaused,
    describe: (titleId) => {
      const t = db
        .query<{ title: string; poster_path: string | null }, [number]>(
          "SELECT title, poster_path FROM titles WHERE id = ?",
        )
        .get(titleId);
      return {
        title_id: titleId,
        title: t?.title ?? "",
        has_poster: !!t?.poster_path,
      };
    },
    resolutionOf: (versionId) =>
      db
        .query<{ resolution: "hd" | "uhd" }, [number]>(
          "SELECT resolution FROM versions WHERE id = ?",
        )
        .get(versionId)?.resolution ?? null,
    changed: searchMoved,
    now,
  });

  const loops: Loop[] = [
    {
      name: "downloads",
      run: (pass) => tracking.poll(pass.signal),
      everyMs: 5 * 60_000,
      busyEveryMs: 10_000,
      busy: tracking.downloading,
    },
    {
      name: "rss",
      async run(pass) {
        const out = await syncRss(pass.signal);
        for (const f of out.failures)
          console.warn(
            `acquire: the RSS feed of ${f.indexerName} could not be read: ${f.message}`,
          );
        if (out.errors.length)
          throw new AggregateError(
            out.errors,
            out.errors.map(String).join("; "),
          );
      },
      everyMs: 15 * 60_000,
      runnable: true,
      trigger: { kind: "rss", actor: null, via: "rss" },
    },
    {
      name: "search",
      run: (pass) => sweep.run(pass.signal),
      everyMs: 5 * 60_000,
      runnable: true,
      trigger: { kind: "sweep", actor: null, via: "search" },
    },
  ];

  /** A Title's HD or UHD Version, or null when it has none. */
  const versionOf = (titleId: number, resolution: Resolution) =>
    db
      .query<
        { titleId: number; resolution: Resolution; versionId: number },
        [number, string]
      >(
        "SELECT title_id AS titleId, resolution, id AS versionId FROM versions WHERE title_id = ? AND resolution = ?",
      )
      .get(titleId, resolution);

  const byHand = { said: "Searched by hand", why: "by hand: Search now" };

  /** Search now: the automatic search for one Version, started by hand (or by a Report) and run in the background. */
  function searchNow(
    versionId: number,
    titleId: number,
    scope: Scope,
    upgrade: boolean,
    { said, why } = byHand,
    finished?: (grabbed: string[], error?: string, asked?: boolean) => void,
  ): void {
    // Not a sweep, so the 80 % budget stop does not apply. The Log names whoever asked.
    const at = now();
    const say = (
      end: Omit<Searched, "said" | "titleId" | "versionId" | "scope" | "why">,
    ) => logSearch({ said, titleId, versionId, scope, why, ...end });
    const run = searches
      .search(titleId, [versionId], {
        scope,
        upgrade,
        why,
        how: { manual: true, signal: stopped.signal },
      })
      .then((out) => {
        markSearched(versionId, titleId, at, out, scope, upgrade);
        const names = out.grabbed.map((s) => s.releaseName);
        finished?.(
          names,
          searchFailure(versionId, out, indexers.enabledCount()),
          out.asked,
        );
        const grabbed = out.grabbed.length;
        const nothing = upgrade
          ? out.asked
            ? "no better Release found"
            : "nothing to upgrade"
          : "nothing to grab";
        const failed = out.errors.length
          ? `; ${out.errors.length} could not be sent: ${out.errors[0]}`
          : "";
        const silent = out.failures.length
          ? `; ${out.failures.length} indexer${out.failures.length > 1 ? "s" : ""} did not answer`
          : "";
        say({
          tail: `${grabbed ? `grabbed ${grabbed} Release${grabbed > 1 ? "s" : ""}` : nothing}${grabsPaused() && !grabbed ? " while Grabs are paused" : ""}${silent}${failed}`,
          releases: out.entries.length,
          grabbed,
          heldBack: out.heldBack.includes(versionId),
          result: searchEnd(versionId, out, indexers.enabledCount()),
        });
      })
      .catch((error) => {
        if (stopped.signal.aborted) return;
        console.warn(`acquire: Search now for Version ${versionId}: ${error}`);
        const message = error instanceof Error ? error.message : String(error);
        say({ failure: message, grabbed: 0, result: "error" });
        finished?.([], message);
      })
      .finally(() => running.delete(run));
    running.add(run);
  }

  /**
   * Puts the Release behind a file on the Blocklist and returns its name: the Grab's Release where it is known, else
   * the file's release name. One already there is left alone.
   */
  function blockFile(
    titleId: number,
    versionId: number,
    fileId: number,
    reason: string,
  ): string {
    const file = db
      .query<{ release_name: string; grab_id: number | null }, [number]>(
        "SELECT release_name, grab_id FROM files WHERE id = ?",
      )
      .get(fileId)!;
    const g = file.grab_id === null ? null : grab(file.grab_id);
    const releaseName = g?.release_name ?? file.release_name;
    const guid = g?.release_guid ?? "";
    // Already listed only if that entry keeps this very Release away: the same name posted another time does not.
    const listed = g
      ? blocked({
          indexerId: g.indexer_id!,
          guid,
          title: releaseName,
          publishDate: g.published_at,
          size: g.size,
        } as Parameters<typeof blocked>[0])
      : !!db
          .query(
            "SELECT 1 FROM blocklist WHERE release_name = ? AND indexer_id IS NULL AND published_at = 0 AND size = 0",
          )
          .get(releaseName);
    if (!listed) {
      blocklist.block({
        releaseName,
        indexerId: g?.indexer_id ?? null,
        guid,
        publishedAt: g?.published_at ?? 0,
        size: g?.size ?? 0,
        reason,
        titleId,
        versionId,
        grabId: g?.id,
      });
    }
    return releaseName;
  }

  /**
   * Search now for an Upgrade of what is filled within scope, as a Report asks. False when nothing there can be
   * upgraded (unmonitored, at its Cutoff, not filled or being downloaded): then no search runs. `finished` gets the
   * names of what was grabbed.
   */
  function startUpgradeSearch(
    versionId: number,
    titleId: number,
    scope: Scope,
    finished: (grabbed: string[]) => void,
  ): boolean {
    if (!searches.upgradable(titleId, versionId, scope)) return false;
    const reported = {
      said: "Searched for a replacement",
      why: "a Report named the file",
    };
    searchNow(versionId, titleId, scope, true, reported, finished);
    return true;
  }

  /** Puts a Release a search listed on the Blocklist. */
  function blockRelease(
    versionId: number,
    releaseId: string,
    reason: string,
  ): void {
    const version = db
      .query<{ titleId: number }, [number]>(
        "SELECT title_id AS titleId FROM versions WHERE id = ?",
      )
      .get(versionId);
    const entry = cache.get(releaseId);
    if (!version || entry?.titleId !== version.titleId)
      throw new ReleaseExpired();
    const r = entry.release;
    blocklist.block({
      releaseName: r.title,
      indexerId: r.indexerId,
      guid: r.guid,
      publishedAt: r.publishDate,
      size: r.size,
      reason,
      titleId: version.titleId,
      versionId,
    });
  }

  /** Whether what a Grab was for is Wanted now: the Movie's Version, or any episode it covered. */
  function stillWanted(
    titleId: number,
    versionId: number,
    grabId: number,
  ): boolean {
    const subject = subjectOf(titleId);
    const version = subject?.versions.find((v) => v.id === versionId);
    if (!subject || !version) return false;
    if (subject.title.kind === "movie") return version.state === "wanted";
    const covered = new Set(
      db
        .query<{ id: number }, [number]>(
          "SELECT episode_id AS id FROM grab_episodes WHERE grab_id = ?",
        )
        .all(grabId)
        .map((e) => e.id),
    );
    // One another Grab is still fetching is looked after, not Wanted.
    const running = db
      .query<{ id: number }, [number]>(
        "SELECT ge.episode_id AS id FROM grab_episodes ge JOIN grabs g ON g.id = ge.grab_id WHERE g.version_id = ? AND g.state NOT IN ('imported', 'failed')",
      )
      .all(versionId);
    for (const e of running) covered.delete(e.id);
    return subject.episodes.some(
      (e) =>
        covered.has(e.id) && e.cells[version.resolution]?.state === "wanted",
    );
  }

  /** A person gives up on a Grab: once that is done, its Album is not searched for again right away. */
  async function giveUp(
    grabId: number,
    how: (grabId: number) => Promise<boolean>,
  ): Promise<boolean> {
    // A canceled Grab has no row any more.
    const albumId = grab(grabId)?.album_id;
    const done = await how(grabId);
    if (done && albumId) albums?.rest(albumId);
    return done;
  }

  /** Cancels what searching runs in the background and waits for it. */
  async function stop(): Promise<void> {
    stopped.abort();
    await Promise.all(running);
  }

  /** Scoring changed: what searches saw was judged by the old rules. */
  const rescored = () => cache.clear();

  return {
    ...importing,
    blocklist,
    blockGrab,
    search: searches.search,
    releases: searches.releases,
    grab: searches.grab,
    active: tracking.active,
    // What came from YouTube is no Release that the Blocklist could keep off.
    cancel: (grabId: number, blocklist: boolean) =>
      blocklist && !isOwn(grab(grabId) ?? { protocol: "" })
        ? tracking.cancel(grabId, true)
        : giveUp(grabId, (id) => tracking.cancel(id, false)),
    cancelDownloads: tracking.cancelDownloads,
    cancelAlbum: tracking.cancelAlbum,
    stalled: tracking.stalled,
    retryImport: tracking.retryImport,
    discard: (grabId: number) => giveUp(grabId, tracking.discard),
    versionOf,
    searchNow,
    blockFile,
    startUpgradeSearch,
    offers,
    blockRelease,
    stillWanted,
    sweepStatus: sweep.status,
    searchWanted: schedule.searchWanted,
    searchedSince: schedule.searchedSince,
    loops,
    rescored,
    stop,
  };
}

export type Acquire = ReturnType<typeof createAcquire>;
