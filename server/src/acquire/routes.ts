import * as contract from "../api/contract/acquire.ts";
import type { Indexers } from "../indexers/indexers.ts";
import { upgradesPerPass } from "./sweep.ts";
import type { Query } from "../api/contract/route.ts";
import { pauseGrabs } from "../api/contract/settings.ts";
import type { SearchFinished } from "../api/contract/stream.ts";
import { cursorOf, readCursor } from "../api/cursor.ts";
import { conflict, invalidFields, notFound, Problem } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import type { Stream } from "../api/stream.ts";
import { iso } from "../api/system.ts";
import type { Store } from "../db/store.ts";
import { NoCategory, NoClient } from "../downloads/downloads.ts";
import type { History } from "../history/history.ts";
import { PluginError } from "../plugins/plugin.ts";
import { isAbsoluteNumbering } from "../release/index.ts";
import type { ConfigFile } from "../settings/config-file.ts";
import { sizeLimit } from "../scoring/profile.ts";
import { grabSteps } from "./steps.ts";
import type { Acquire } from "./acquire.ts";
import { overridable } from "./decide.ts";
import { episodesOf } from "./episodes.ts";
import { AlreadyGrabbed, ReleaseExpired, ReleaseGone } from "./grab.ts";
import { type Pause, recordPause } from "./pause.ts";
import { Rejected } from "./search.ts";
import { isOwn, type Tracked } from "./track.ts";

export interface AcquireRoutesDeps {
  store: Store;
  acquire: Acquire;
  pause: Pause;
  history: History;
  configFile: ConfigFile;
  /** Wakes the sweep. */
  kickSearch: () => void;
  /** Wakes the Import loop. */
  kickImport: () => void;
  /** When the next search pass starts; null while one runs and before the loops start. */
  nextSearchAt: () => number | null;
  indexers: Pick<Indexers, "statuses">;
  stream: Pick<Stream, "send">;
}

interface GrabRow extends Tracked {
  blocklist_reason: string | null;
  indexer_name: string;
  score: number;
  failure: string | null;
  failure_message: string | null;
  overridden: number;
  score_delta: number | null;
  replaces_files: number | null;
  title: string | null;
  kind: "movie" | "series" | "music" | null;
  year: number | null;
  poster_path: string | null;
  resolution: "hd" | "uhd" | null;
  album_artist: string | null;
  album_title: string | null;
}

const at = (ms: number) => (ms ? iso(ms) : null);

export function offerView(o: ReturnType<Acquire["offers"]["list"]>[number]) {
  return {
    version_id: o.versionId,
    title_id: o.titleId,
    title: o.title,
    has_poster: o.hasPoster,
    resolution: o.resolution,
    profile_key: o.profileKey,
    dismissed: o.dismissed,
    found_at: iso(o.foundAt),
    releases: o.releases.map(({ row, season, episodes }) => ({
      name: row.release_name,
      indexer: row.indexer_name,
      score: row.score,
      size: row.size,
      published_at: at(row.published_at),
      season,
      pack: row.pack === 1,
      episodes,
    })),
  };
}

/** What acquire refuses, as the API says it. */
export async function answered<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof ReleaseExpired)
      throw new Problem(
        409,
        "release_expired",
        "The search results are gone; search again",
      );
    if (error instanceof ReleaseGone)
      throw new Problem(
        409,
        "release_gone",
        "The indexer no longer has the release",
      );
    if (error instanceof AlreadyGrabbed)
      throw conflict(
        "An active Grab of this Version already fetches that release",
      );
    if (error instanceof NoCategory)
      throw new Problem(
        409,
        "no_category",
        `The download client has no category "${error.category}". Add it there first`,
      );
    if (error instanceof NoClient)
      throw conflict("No download client is set up");
    if (error instanceof Rejected) {
      throw new Problem(422, "release_rejected", "The release is rejected", {
        errors: error.rejections.map((code) => ({
          field: overridable(code) ? "override" : "release",
          code,
          message: code,
        })),
      });
    }
    if (error instanceof PluginError)
      throw new Problem(502, "upstream_unavailable", error.message);
    throw error;
  }
}

// A Grab of an Album that is gone is known by its empty `parsed`, which a Title's never is.
const kindOf =
  "coalesce(t.kind, iif(g.album_id IS NOT NULL OR g.parsed = '{}', 'music', NULL))";

export function acquireHandlers({
  store,
  acquire,
  pause,
  history,
  configFile,
  kickSearch,
  kickImport,
  nextSearchAt,
  indexers,
  stream,
}: AcquireRoutesDeps): Handler[] {
  const { db } = store;
  const grabs = (where: string, ...args: (number | string | null)[]) =>
    db
      .query<GrabRow, (number | string | null)[]>(
        `SELECT g.*, t.title, ${kindOf} AS kind, t.year, t.poster_path, v.resolution, a.artist AS album_artist, a.title AS album_title,
           (SELECT b.reason FROM blocklist b WHERE b.grab_id = g.id ORDER BY b.id DESC LIMIT 1) AS blocklist_reason
         FROM grabs g
         LEFT JOIN titles t ON t.id = g.title_id LEFT JOIN versions v ON v.id = g.version_id LEFT JOIN albums a ON a.id = g.album_id ${where}`,
      )
      .all(...args);

  /** The Grabs that pass `f`, newest first, those before `before`, at most `limit`. */
  function grabHistory(
    f: Query<typeof contract.listGrabs>,
    before = Number.MAX_SAFE_INTEGER,
    limit = Infinity,
  ): GrabRow[] {
    const set = (values: readonly unknown[] | undefined) =>
      values ? JSON.stringify(values) : null;
    const day = "date(g.updated_at / 1000, 'unixepoch')";
    const any = (column: string, param: number) =>
      `(?${param} IS NULL OR ${column} IN (SELECT value FROM json_each(?${param})))`;
    const rows = grabs(
      `WHERE g.id < ?1 AND (?2 IS NULL OR g.title_id = ?2) AND ${any("g.state", 3)} AND ${any(kindOf, 4)} AND ${any("v.resolution", 5)}
       AND ${any("g.id", 6)} AND ${any("g.indexer_id", 7)} AND ${any(day, 8)} AND (?9 IS NULL OR ${day} >= ?9) AND (?10 IS NULL OR ${day} <= ?10)
       ORDER BY g.id DESC`,
      before,
      f.title_id ?? null,
      set(f.state),
      set(f.kind),
      set(f.resolution),
      set(f.grab),
      set(f.indexer),
      set(f.day),
      f.from ?? null,
      f.to ?? null,
    );
    // Words are matched here: SQLite's lower() only knows ASCII.
    const words = f.q?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
    const texts = (g: GrabRow) =>
      [
        g.title ?? "",
        g.album_artist ?? "",
        g.album_title ?? "",
        g.release_name,
        g.indexer_name,
      ].map((text) => text.toLowerCase());
    return rows
      .filter((g) =>
        words.every((word) => texts(g).some((text) => text.includes(word))),
      )
      .slice(0, limit);
  }

  const view = (g: GrabRow) => ({
    id: g.id,
    title_id: g.title_id,
    version_id: g.version_id,
    title: g.title ?? "",
    kind: g.kind,
    year: g.year,
    has_poster: !!g.poster_path,
    resolution: g.resolution,
    album:
      g.album_id === null
        ? null
        : { id: g.album_id, artist: g.album_artist!, title: g.album_title! },
    episodes: db
      .query<{ id: number; season: number; episode: number }, [number]>(
        "SELECT e.id, e.season, e.number AS episode FROM grab_episodes ge JOIN episodes e ON e.id = ge.episode_id WHERE ge.grab_id = ? ORDER BY e.season, e.number",
      )
      .all(g.id),
    release_name: g.release_name,
    indexer: g.indexer_name,
    from_youtube: isOwn(g),
    size: g.size,
    score: g.score,
    state: g.state,
    failure: g.failure,
    failure_message: g.failure_message,
    overridden: g.overridden === 1,
    is_upgrade: g.is_upgrade === 1,
    score_delta: g.replaces_files ? g.score_delta : null,
    grabbed_at: iso(g.created_at),
    updated_at: iso(g.updated_at),
    blocklist_reason: g.blocklist_reason,
  });

  const one = (id: number) => {
    const found = grabs("WHERE g.id = ?", id)[0];
    if (!found) throw notFound("no such Grab");
    return found;
  };

  const versionOf = ({
    id,
    resolution,
  }: {
    id: number;
    resolution: "hd" | "uhd";
  }) => {
    const found = acquire.versionOf(id, resolution);
    if (!found) throw notFound("no such Version");
    return found;
  };

  /** A 422 for a season or episode the Series does not have. A Movie ignores both. */
  function scopeOf(
    titleId: number,
    season: number | undefined,
    episodeIds: number[] | undefined,
  ) {
    if (
      db
        .query<{ kind: string }, [number]>(
          "SELECT kind FROM titles WHERE id = ?",
        )
        .get(titleId)!.kind === "movie"
    )
      return {};
    const episodes = db
      .query<{ id: number; season: number }, [number]>(
        "SELECT id, season FROM episodes WHERE title_id = ?",
      )
      .all(titleId);
    if (season !== undefined && !episodes.some((e) => e.season === season)) {
      throw invalidFields([
        {
          field: "season",
          code: "unknown",
          message: "The Series has no such season",
        },
      ]);
    }
    if (
      episodeIds?.some(
        (id) =>
          !episodes.some(
            (e) => e.id === id && (season === undefined || e.season === season),
          ),
      )
    ) {
      throw invalidFields([
        {
          field: "episode_ids",
          code: "unknown",
          message: "The Series has no such episode",
        },
      ]);
    }
    // An episode names its season.
    return {
      season:
        season ??
        (episodeIds?.length === 1
          ? episodes.find((e) => e.id === episodeIds[0])!.season
          : undefined),
      episodeIds,
    };
  }

  const pauseView = () => ({
    paused: pause.paused(),
    from_config_file: configFile.declares("pause_grabs"),
  });

  return [
    handle(
      contract.listReleases,
      async ({ params, query, request, noTimeout }) => {
        noTimeout();
        const { titleId, resolution, versionId } = versionOf(params);
        const scope = scopeOf(titleId, query.season, query.episode_id);
        const { items, failures, subject, searchedAt, indexersAsked } =
          await answered(
            acquire.releases(titleId, resolution, scope, {
              signal: request.signal,
              fresh: query.fresh,
            }),
          );
        const version = subject.versions.find(
          (v) => v.resolution === resolution,
        )!;
        const movie = subject.title.kind === "movie";
        const running = grabs(
          "WHERE g.version_id = ? AND g.state NOT IN ('imported', 'failed')",
          versionId,
        );
        return {
          items: items.map(({ entry, score, fits, rejections }) => {
            const { release, candidate } = entry;
            const p = candidate.parsed;
            const verdict = candidate.verdicts[resolution]!;
            const cells = movie
              ? [{ episode: null, state: version.state, file: version.file }]
              : episodesOf(p, subject.episodes).map((e) => ({
                  episode: { season: e.season, episode: e.number },
                  ...e.cells[resolution]!,
                }));
            return {
              id: entry.id,
              name: release.title,
              indexer: release.indexerName,
              indexer_id: release.indexerId,
              size: release.size,
              published_at: at(release.publishDate),
              quality: p.quality.quality.name,
              languages: verdict.languages.map((l) => l.name),
              formats: verdict.matched,
              score,
              fits,
              rejections: rejections.map((code) => ({
                code,
                overridable: overridable(code),
              })),
              series:
                p.series && !isAbsoluteNumbering(p)
                  ? {
                      season: p.series.season,
                      episodes: p.series.episodes ?? [],
                      pack: !!p.series.fullSeason,
                    }
                  : null,
              video_codec: p.videoCodec ?? "",
              hdr: p.hdr ?? "",
              audio_codec: p.audioCodec ?? "",
              audio_channels: p.audioChannels ?? "",
              group: release.group || p.releaseGroup || "",
              info_url: release.infoUrl,
              grabs: release.grabs,
              grab_id:
                running.find(
                  (g) =>
                    g.indexer_id === release.indexerId &&
                    g.release_guid === release.guid,
                )?.id ?? null,
              covers: cells.map((c) => ({
                episode: c.episode,
                state:
                  c.state === "wanted" || c.state === "filled"
                    ? c.state
                    : ("other" as const),
                file_score: c.file?.score ?? null,
              })),
              size_limit: sizeLimit(version.profile, p.kind),
            };
          }),
          failures: failures.map((f) => ({
            indexer_id: f.indexerId,
            indexer: f.indexerName,
            code: f.code,
            message: f.message,
          })),
          searched_at: iso(searchedAt),
          indexers_asked: indexersAsked,
        };
      },
    ),
    handle(
      contract.grabRelease,
      async ({ params, body }) => {
        const { titleId, resolution } = versionOf(params);
        const sent = await answered(
          acquire.grab(titleId, resolution, params.release_id, body.override),
        );
        return { grab_id: sent.id };
      },
      ["queue"],
    ),
    handle(contract.blockRelease, ({ params, body }) => {
      const { versionId } = versionOf(params);
      try {
        acquire.blockRelease(
          versionId,
          params.release_id,
          body.reason?.trim() || "blocklisted by hand",
        );
      } catch (error) {
        if (error instanceof ReleaseExpired)
          throw new Problem(
            409,
            "release_expired",
            "The search results are gone; search again",
          );
        throw error;
      }
    }),
    handle(contract.searchVersion, ({ params, body }) => {
      const { titleId, versionId } = versionOf(params);
      const searchId = crypto.randomUUID();
      const upgrade = !!body.upgrade;
      const { title } = db
        .query<{ title: string }, [number]>(
          "SELECT title FROM titles WHERE id = ?",
        )
        .get(titleId)!;
      acquire.searchNow(
        versionId,
        titleId,
        scopeOf(titleId, body.season, body.episode_ids),
        upgrade,
        undefined,
        (grabbed, error, asked) => {
          const outcome = grabbed.length
            ? "grabbed"
            : upgrade && asked === false
              ? "nothing_to_upgrade"
              : error === undefined
                ? "none"
                : "failed";
          const frame: SearchFinished = {
            search_id: searchId,
            title_id: titleId,
            version_id: versionId,
            title,
            upgrade,
            outcome,
            grabbed,
            error: outcome === "failed" ? (error ?? null) : null,
          };
          stream.send("search_finished", frame);
        },
      );
      return { search_id: searchId };
    }),
    handle(contract.searchAllWanted, () => {
      const versions = [...acquire.searchWanted().values()].reduce(
        (a, b) => a + b,
        0,
      );
      kickSearch();
      return { versions };
    }),
    handle(contract.getSearchStatus, () => {
      const { due, pass, last } = acquire.sweepStatus();
      const next = nextSearchAt();
      return {
        due,
        pass: pass && {
          started_at: iso(pass.startedAt),
          done: pass.done,
          total: pass.total,
          current: pass.current,
          releases_seen: pass.releasesSeen,
          grabbed: pass.grabbed,
          upgrades_done: pass.upgradesDone,
          upgrades_total: pass.upgradesTotal,
        },
        next_pass_at: next === null ? null : iso(next),
        last_pass: last && {
          finished_at: iso(last.finishedAt),
          searched: last.searched,
          grabbed: last.grabbed,
          releases_seen: last.releasesSeen,
          upgrades: last.upgrades,
          duration_ms: last.durationMs,
        },
        upgrades_per_pass: upgradesPerPass,
        indexers: indexers.statuses().map((b) => {
          // The worst first: a pause outlasts a backoff, and both outlast the 80 % stop's day.
          const held = b.searchPausedUntil
            ? ("request_limit" as const)
            : b.backoffUntil
              ? ("backing_off" as const)
              : b.sweepsStopped
                ? ("budget" as const)
                : null;
          return {
            instance_id: b.instanceId,
            name: b.name,
            search_used: b.searchUsed,
            search_max: b.searchMax || null,
            gap_ms: b.gapMs,
            gap_widened: b.widened,
            waiting_until: b.waitUntil ? iso(b.waitUntil) : null,
            held,
            held_until: b.searchPausedUntil
              ? iso(b.searchPausedUntil)
              : b.backoffUntil
                ? iso(b.backoffUntil)
                : null,
          };
        }),
      };
    }),
    handle(contract.listQueue, () => {
      const byId = new Map(
        grabs("WHERE g.state NOT IN ('imported', 'failed')").map((g) => [
          g.id,
          g,
        ]),
      );
      return {
        items: acquire.active().map(({ grab, live, stuck }) => ({
          grab: view(byId.get(grab.id)!),
          phase: live.phase,
          phase_since: iso(live.since),
          bytes_total: live.bytesTotal,
          bytes_left: live.bytesLeft,
          bytes_per_second: live.bytesPerSecond,
          eta: live.etaMs ? iso(Date.now() + live.etaMs) : null,
          stuck: stuck && { reason: stuck.reason, since: iso(stuck.since) },
          checking: grab.import_checking,
        })),
        stalled: acquire.stalled().map((g) => ({
          grab: view(byId.get(g.id)!),
          reason: g.stalled_reason ?? "",
          since: iso(g.stalled_since!),
          next_at: at(g.next_import_at ?? 0),
        })),
      };
    }),
    handle(contract.listGrabs, ({ query }) => {
      const before = readCursor(query.cursor) || Number.MAX_SAFE_INTEGER;
      const limit = query.limit ?? 100;
      const rows = grabHistory(query, before, limit + 1);
      return {
        items: rows.slice(0, limit).map(view),
        next_cursor: rows.length > limit ? cursorOf(rows[limit - 1]!.id) : null,
      };
    }),
    handle(contract.getGrabsSummary, ({ query }) => {
      const ended = grabHistory(query).filter(
        (g) => g.state === "imported" || g.state === "failed",
      );
      const imported = ended.filter((g) => g.state === "imported").length;
      const oldest = ended.reduce(
        (first, g) => Math.min(first, g.updated_at),
        Infinity,
      );
      return {
        imported,
        failed: ended.length - imported,
        oldest: ended.length ? iso(oldest) : null,
      };
    }),
    handle(contract.getGrab, ({ params }) => view(one(params.id))),
    handle(contract.getGrabSteps, ({ params }) => {
      const steps = grabSteps(store, params.id, acquire.stillWanted);
      if (!steps) throw notFound("no such Grab");
      return steps;
    }),
    handle(
      contract.cancelGrab,
      async ({ params, body }) => {
        if (!(await answered(acquire.cancel(params.id, !!body?.blocklist))))
          throw notFound("no such Grab on its way");
      },
      ["queue"],
    ),
    handle(
      contract.retryImport,
      ({ params }) => {
        if (!acquire.retryImport(params.id))
          throw notFound("no such stalled Import");
        kickImport();
      },
      ["queue", "attention"],
    ),
    handle(
      contract.discardGrab,
      async ({ params }) => {
        if (!(await answered(acquire.discard(params.id))))
          throw notFound("no such stalled Import");
      },
      ["queue", "attention"],
    ),
    handle(contract.listOffers, ({ query }) => ({
      items: acquire.offers.list(query.title_id).map(offerView),
    })),
    handle(
      contract.retryStalled,
      ({ body }) => {
        for (const g of acquire.stalled())
          if (body.reason === undefined || g.stalled_reason === body.reason)
            acquire.retryImport(g.id);
        kickImport();
      },
      ["queue", "attention"],
    ),
    handle(
      contract.discardStalled,
      async ({ body }) => {
        for (const g of acquire.stalled())
          if (body.reason === undefined || g.stalled_reason === body.reason)
            await answered(acquire.discard(g.id));
      },
      ["queue", "attention"],
    ),
    handle(
      contract.acceptOffer,
      async ({ params }) => {
        const accepted = await answered(
          acquire.offers.accept(versionOf(params).versionId),
        );
        if (!accepted) throw notFound("the Version has no Original Offer");
        return { grab_ids: accepted.grabbed, failed: accepted.failed };
      },
      ["queue", "attention"],
    ),
    handle(
      contract.dismissOffer,
      ({ params }) => {
        if (!acquire.offers.dismiss(versionOf(params).versionId))
          throw notFound("the Version has no Original Offer");
      },
      ["attention"],
    ),
    handle(contract.listBlocklist, ({ query }) => ({
      items: acquire.blocklist.list(query.title_id).map((b) => ({
        ...b,
        published_at: at(b.published_at),
        created_at: iso(b.created_at),
      })),
    })),
    handle(contract.unblock, ({ params }) => {
      if (!acquire.blocklist.remove(params.id))
        throw notFound("no such Blocklist entry");
    }),
    handle(pauseGrabs.get, pauseView),
    handle(pauseGrabs.patch, ({ body }) => {
      configFile.refuse("pause_grabs");
      const before = pause.paused();
      if (body.paused !== undefined && body.paused !== before) {
        pause.set(body.paused);
        recordPause(history, body.paused);
      }
      return pauseView();
    }),
  ];
}
