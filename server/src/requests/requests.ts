// Requests: who asked for a Title, and where each ask stands. A Request only ever adds: a Title, a Version, season
// monitoring. It never changes a Version the Title already has.
import type * as contract from "../api/contract/requests.ts";
import type { Body, Query } from "../api/contract/route.ts";
import type { Infer } from "../api/contract/schema.ts";
import type { Acquire } from "../acquire/acquire.ts";
import { cursorOf, readCursor } from "../api/cursor.ts";
import { conflict, invalidFields, notFound } from "../api/problem.ts";
import { iso } from "../api/system.ts";
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import { withTrigger } from "../history/trigger.ts";
import {
  clockOf,
  episodeColumns,
  type EpisodeRecord,
  holdings,
  type TitleRecord,
} from "../library/records.ts";
import { provider } from "../library/routes.ts";
import { releasedOf } from "../library/rules.ts";
import {
  type Library,
  resolutions,
  type TitleDetail,
} from "../library/service.ts";
import { tvdbIdOf } from "../metadata/bridge.ts";
import { MetadataError } from "../metadata/error.ts";
import type { Posters } from "../metadata/posters.ts";
import type { Tmdb } from "../metadata/tmdb.ts";
import { seriesIn, type TvdbProvider } from "../metadata/tvdb.ts";
import type { Profiles, Resolution } from "../profiles/service.ts";
import type { Documents } from "../settings/documents.ts";
import { pickRootFolder, rootFolders } from "../settings/root-folders.ts";

export type RequestView = Infer<typeof contract.request>;
type Create = Body<typeof contract.createRequest>;
type Filter = Query<typeof contract.listRequests>;
type State = Infer<typeof contract.requestState>;
type ResolutionStatus = RequestView["resolutions"][number];
type Kind = "movie" | "series";

interface Row {
  id: number;
  source: string;
  source_request_id: string;
  requester_id: string;
  requester_name: string;
  title_id: number | null;
  title_name: string;
  outcome: "accepted" | "rejected";
  reject_reason: RequestView["reject_reason"];
  watch_ahead: number;
  created_at: number;
  last_asked_at: number | null;
}

const reasonLabels = {
  not_on_tvdb: "Not found on TheTVDB",
  unknown_title: "Unknown title",
  no_enabled_profile: "No enabled Profile",
};

/** How a source is named in the Log and the UI. */
export const sourceName = (source: string) =>
  source.charAt(0).toUpperCase() + source.slice(1);

export function stateOf(r: RequestView): State {
  if (r.outcome === "rejected") return "rejected";
  return r.resolutions.some(
    (v) => v.status === "queued" || v.status === "downloading",
  )
    ? "open"
    : "completed";
}

/** The Title as the providers describe it, fetched before anything is written. */
type Found =
  | { kind: "movie"; name: string; details: Awaited<ReturnType<Tmdb["movie"]>> }
  | {
      kind: "series";
      name: string;
      details: Awaited<ReturnType<Tmdb["series"]>>;
      series: Awaited<ReturnType<typeof seriesIn>>;
    }
  | { rejected: "unknown_title" | "not_on_tvdb"; name: string };

export interface RequestsDeps {
  store: Store;
  history: History;
  library: Library;
  profiles: Profiles;
  documents: Documents;
  dataDir: string;
  tmdb: Tmdb;
  tvdb: TvdbProvider;
  posters: Posters;
  acquire: Pick<Acquire, "active" | "stalled">;
  kickSearch: () => void;
  now?: () => number;
}

export function createRequests({
  store: { db },
  history,
  library,
  profiles,
  documents,
  dataDir,
  tmdb,
  tvdb,
  posters,
  acquire,
  kickSearch,
  now = Date.now,
}: RequestsDeps) {
  const find = (id: number) =>
    db.query<Row, [number]>("SELECT * FROM requests WHERE id = ?").get(id);
  const bySource = (source: string, ref: string) =>
    db
      .query<Row, [string, string]>(
        "SELECT * FROM requests WHERE source = ? AND source_request_id = ?",
      )
      .get(source, ref);
  const seasonsOf = (id: number) =>
    db
      .query<{ season: number }, [number]>(
        "SELECT season FROM request_seasons WHERE request_id = ? ORDER BY season",
      )
      .all(id)
      .map((r) => r.season);

  /** What several Requests of one read look at, loaded once. */
  function reader() {
    const details = new Map<number, TitleDetail>();
    let grabs:
      | { active: ReturnType<Acquire["active"]>; stalled: Set<number | null> }
      | undefined;
    return {
      detail(id: number): TitleDetail {
        return details.get(id) ?? details.set(id, library.detail(id)).get(id)!;
      },
      grabs() {
        return (grabs ??= {
          active: acquire.active(),
          stalled: new Set(acquire.stalled().map((g) => g.version_id)),
        });
      },
    };
  }

  /** Whether every released episode asked for has a file in the Version. */
  function seriesHeld(
    titleId: number,
    versionId: number,
    seasons: number[],
  ): boolean {
    const title = db
      .query<TitleRecord, [number]>("SELECT * FROM titles WHERE id = ?")
      .get(titleId)!;
    const episodes = db
      .query<EpisodeRecord, [number]>(
        `SELECT ${episodeColumns} FROM episodes WHERE title_id = ?`,
      )
      .all(titleId);
    const { held, filed } = holdings(db, { titleId });
    const released = releasedOf(episodes, filed, clockOf(title));
    const out = episodes.filter((e) => {
      const at = released.get(e.id);
      return (
        (seasons.length ? seasons.includes(e.season) : e.season !== 0) &&
        at != null &&
        at <= now()
      );
    });
    return out.length > 0 && out.every((e) => held.has(`${versionId}:${e.id}`));
  }

  /** Where one Version of a Request stands, derived on every read but for `filled_at`: once filled, it stays completed. */
  function status(
    row: Row,
    v: {
      resolution: Resolution;
      profile_key: string | null;
      version_id: number | null;
      filled_at: number | null;
    },
    seasons: number[],
    read: ReturnType<typeof reader>,
  ): ResolutionStatus {
    const base = {
      resolution: v.resolution,
      profile_key: v.profile_key,
      version_id: v.version_id,
      stalled: false,
      download: null,
    };
    if (row.outcome === "rejected")
      return {
        ...base,
        status: "failed",
        status_label: row.reject_reason
          ? reasonLabels[row.reject_reason]
          : "Rejected",
      };
    const detail = row.title_id === null ? null : read.detail(row.title_id);
    const version = detail?.versions[v.resolution];
    if (!detail || !version || version.id !== v.version_id)
      return {
        ...base,
        version_id: null,
        status: "failed",
        status_label: "Removed",
      };
    base.profile_key = version.profile_key;
    const completed = {
      ...base,
      status: "completed" as const,
      status_label: "Completed",
    };
    if (v.filled_at !== null) return completed;
    const fits =
      detail.kind === "movie"
        ? !!version.file && !version.file.misfit
        : seriesHeld(detail.id, version.id, seasons);
    if (fits) {
      db.query(
        "UPDATE request_versions SET filled_at = ? WHERE request_id = ? AND resolution = ?",
      ).run(now(), row.id, v.resolution);
      return completed;
    }
    const { active, stalled } = read.grabs();
    const found = active.find((a) => a.grab.version_id === version.id);
    if (found) {
      const { phase, bytesTotal, bytesLeft, etaMs } = found.live;
      const download = {
        phase,
        bytes_total: bytesTotal,
        bytes_left: bytesLeft,
        eta: etaMs > 0 ? Math.round(etaMs / 1000) : null,
      };
      return {
        ...base,
        status: "downloading",
        status_label: "Downloading",
        stalled: !!found.stuck,
        download,
      };
    }
    return {
      ...base,
      status: "queued",
      status_label:
        version.state === "unreleased" ? "Not out yet" : "Searching",
      stalled: stalled.has(version.id),
    };
  }

  function view(row: Row, read = reader()): RequestView {
    const seasons = seasonsOf(row.id);
    const detail = row.title_id === null ? null : read.detail(row.title_id);
    const asked = db
      .query<Parameters<typeof status>[1], [number]>(
        "SELECT resolution, profile_key, version_id, filled_at FROM request_versions WHERE request_id = ? ORDER BY resolution = 'uhd'",
      )
      .all(row.id);
    return {
      id: row.id,
      source: row.source,
      source_request_id: row.source_request_id,
      requester: { id: row.requester_id, name: row.requester_name },
      outcome: row.outcome,
      reject_reason: row.reject_reason,
      title_id: row.title_id,
      title: detail?.title || row.title_name || null,
      has_poster: detail?.has_poster ?? false,
      seasons,
      created_at: iso(row.created_at),
      resolutions: asked.map((v) => status(row, v, seasons, read)),
    };
  }

  function get(id: number): RequestView {
    const row = find(id);
    if (!row) throw notFound("no such Request");
    return view(row);
  }

  function validate({
    source,
    source_request_id,
    title,
    resolutions: asked,
    seasons,
  }: Create): void {
    const bad = (
      field: string,
      message: string,
      code: "required" | "invalid" = "invalid",
    ) => {
      throw invalidFields([{ field, code, message }]);
    };
    if (!source) bad("source", "Say where the Request comes from", "required");
    if (!source_request_id)
      bad(
        "source_request_id",
        "The source's own id for the Request is required",
        "required",
      );
    if (!title.tmdb_id && !title.tvdb_id)
      bad("title", "Name the Title by its tmdb_id or tvdb_id", "required");
    if (seasons && title.kind !== "series")
      bad("seasons", "Only a Series has seasons");
    const seen = new Set<Resolution>();
    for (const [i, a] of (asked ?? []).entries()) {
      if (seen.has(a.resolution))
        bad(
          `resolutions[${i}].resolution`,
          "A Title holds one Version of each resolution",
        );
      seen.add(a.resolution);
      if (!a.profile_key) continue;
      // A disabled Profile is a valid name: the Request is rejected for it rather than refused.
      if (
        profiles.list().find((p) => p.key === a.profile_key)?.enabled === false
      )
        continue;
      profiles.pick(
        a.profile_key,
        title.kind,
        a.resolution,
        `resolutions[${i}].profile_key`,
      );
    }
  }

  async function lookUp(kind: Kind, named: Create["title"]): Promise<Found> {
    const unknown = { rejected: "unknown_title", name: "" } as const;
    if (!named.tmdb_id) return unknown;
    /** Null for what the provider does not have. */
    const ask = async <T>(call: Promise<T>): Promise<T | null> => {
      try {
        return await call;
      } catch (error) {
        if (error instanceof MetadataError && error.code === "not_found")
          return null;
        return provider(Promise.reject(error));
      }
    };
    if (kind === "movie") {
      const details = await ask(tmdb.movie(named.tmdb_id));
      return details ? { kind, name: details.title, details } : unknown;
    }
    const details = await ask(tmdb.series(named.tmdb_id));
    if (!details) return unknown;
    const tvdbId = await provider(
      tvdbIdOf(tvdb, {
        ...details,
        tvdbId: details.tvdbId || named.tvdb_id || 0,
      }),
    );
    const series = tvdbId
      ? await ask(seriesIn(tvdb, tvdbId, profiles.primaryLanguage()))
      : null;
    return series
      ? { kind, name: details.title, details, series }
      : { rejected: "not_on_tvdb", name: details.title };
  }

  /** The Profile each asked resolution gets; null when one has no enabled Profile. */
  function choose(
    kind: Kind,
    asked: NonNullable<Create["resolutions"]>,
  ): Map<Resolution, string> | null {
    const defaults = profiles.defaults()[kind];
    const fits = (key: string, resolution: Resolution) => {
      try {
        profiles.pick(key, kind, resolution);
        return true;
      } catch {
        return false;
      }
    };
    const out = new Map<Resolution, string>();
    for (const { resolution, profile_key } of asked) {
      const key =
        profile_key ||
        defaults[resolution] ||
        profiles.list().find((p) => fits(p.key, resolution))?.key;
      if (!key || !fits(key, resolution)) return null;
      out.set(resolution, key);
    }
    return out;
  }

  interface Stored {
    body: Create;
    name: string;
    titleId: number | null;
    rejected: NonNullable<RequestView["reject_reason"]> | null;
    versions: {
      resolution: Resolution;
      profile: string | null;
      versionId: number | null;
    }[];
    seasons: number[];
    watchAhead: boolean;
  }

  /** Whether something an accepted Request asked for has since been removed: asking again then starts it over. */
  const removed = (row: Row) =>
    row.outcome === "accepted" &&
    view(row).resolutions.some((v) => v.status === "failed");

  /**
   * Writes the Request. A stored rejection stands while the Request is rejected again, and gives way to an accepted
   * one, as does an accepted one that was removed; a retry that raced this one finds the stored Request.
   */
  function store({
    body,
    name,
    titleId,
    rejected,
    versions,
    seasons,
    watchAhead,
  }: Stored): { request: RequestView; created: boolean } {
    const prior = bySource(body.source, body.source_request_id);
    if (prior && !removed(prior) && (prior.outcome === "accepted" || rejected))
      return { request: view(prior), created: false };
    const id = db.transaction(() => {
      if (prior) db.query("DELETE FROM requests WHERE id = ?").run(prior.id);
      // Silo keeps this id. A new database starts at the clock, so it never hands out one from before it.
      const id = Number(
        db
          .query(
            `INSERT INTO requests (id, source, source_request_id, requester_id, requester_name, title_id, title_name, outcome, reject_reason, watch_ahead, created_at, last_asked_at)
             VALUES ((SELECT COALESCE(MAX(id), unixepoch()) + 1 FROM requests), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            body.source,
            body.source_request_id,
            body.requester.id,
            body.requester.name,
            titleId,
            name,
            rejected ? "rejected" : "accepted",
            rejected,
            watchAhead ? 1 : 0,
            now(),
            now(),
          ).lastInsertRowid,
      );
      for (const v of versions)
        db.query(
          "INSERT INTO request_versions (request_id, resolution, profile_key, version_id) VALUES (?, ?, ?, ?)",
        ).run(id, v.resolution, v.profile, v.versionId);
      for (const season of seasons)
        db.query(
          "INSERT OR IGNORE INTO request_seasons (request_id, season) VALUES (?, ?)",
        ).run(id, season);
      return id;
    })();
    const from = sourceName(body.source);
    history.record({
      kind: "request",
      titleId: titleId ?? undefined,
      requestId: id,
      message: `Request from ${body.requester.name} via ${from}`,
      trigger: { kind: "request", actor: null, via: from },
      reason: `request: ${body.requester.name} asked for it via ${from}`,
    });
    return { request: get(id), created: true };
  }

  /** A new Request, or the standing one stored under this source and source_request_id. `watchAhead` is what was asked, or the source's default. */
  async function submit(
    sent: Create,
    watchAhead: boolean,
  ): Promise<{ request: RequestView; created: boolean }> {
    // An empty list of seasons asks for the whole Series, as leaving it out does.
    const body = {
      ...sent,
      seasons: sent.seasons?.length ? sent.seasons : undefined,
    };
    const prior = bySource(body.source, body.source_request_id);
    if (prior?.outcome === "accepted" && !removed(prior))
      return { request: view(prior), created: false };
    validate(body);
    const { kind, tmdb_id, tvdb_id } = body.title;
    const given = body.resolutions ?? [];
    const asked = given.length
      ? given
      : resolutions
          .filter((r) => profiles.defaults()[kind][r])
          .map((resolution) => ({ resolution, profile_key: null }));
    if (!asked.length)
      throw invalidFields([
        {
          field: "resolutions",
          code: "required",
          message: "Ask for HD, UHD or both",
        },
      ]);
    const unaccepted = asked.map((a) => ({
      resolution: a.resolution,
      profile: a.profile_key ?? null,
      versionId: null,
    }));
    const reject = (
      rejected: NonNullable<RequestView["reject_reason"]>,
      name: string,
      titleId: null,
    ) =>
      store({
        body,
        name,
        titleId,
        rejected,
        versions: unaccepted,
        seasons: body.seasons ?? [],
        watchAhead: false,
      });

    let id = library.find(kind, tmdb_id, tvdb_id);
    let found: Extract<Found, { kind: Kind }> | undefined;
    if (id === null) {
      const looked = await lookUp(kind, body.title);
      if ("rejected" in looked)
        return reject(looked.rejected, looked.name, null);
      found = looked;
      // It may have been added while the providers answered; nothing is awaited between this and the add.
      id = library.find(
        kind,
        found.details.tmdbId,
        found.kind === "series" ? found.series.id : null,
      );
    }
    const existing = id === null ? null : library.detail(id);
    const name = existing?.title ?? found!.name;

    const known = new Set(
      existing
        ? db
            .query<{ number: number }, [number]>(
              "SELECT number FROM seasons WHERE title_id = ?",
            )
            .all(existing.id)
            .map((s) => s.number)
        : found!.kind === "series"
          ? found!.series.episodes.map((e) => e.season)
          : [],
    );
    let seasons = kind === "series" ? body.seasons : undefined;
    let ahead = watchAhead && kind === "series" && !seasons;
    if (ahead) {
      const first = [...known].filter((n) => n > 0).sort((a, b) => a - b)[0];
      if (first === undefined)
        ahead = false; // nothing but Specials: the whole Series
      else seasons = [first];
    }
    const unknownSeason = seasons?.find((n) => !known.has(n));
    if (unknownSeason !== undefined)
      throw invalidFields([
        {
          field: "seasons",
          code: "invalid",
          message: `The Series has no season ${unknownSeason}`,
        },
      ]);

    const missing = asked.filter((a) => !existing?.versions[a.resolution]);
    const chosen = choose(kind, missing);
    if (!chosen) return reject("no_enabled_profile", name, null);

    const from = sourceName(body.source);
    // The Log's entries for what the Request adds and monitors name the Request, not whoever sent it.
    const titleId = withTrigger(
      { kind: "request", actor: null, via: from },
      () => {
        // Only UHD asked for by name turns on what a UHD Version left out, not the household's default.
        if (existing)
          return extend(
            existing,
            chosen,
            seasons,
            given.some((a) => a.resolution === "uhd"),
            asked.map((a) => a.resolution),
          );
        const folder = pickRootFolder(
          rootFolders(documents, dataDir),
          kind,
          body.root_folder ?? undefined,
        );
        if (!folder)
          throw invalidFields([
            {
              field: "root_folder",
              code: "invalid",
              message: `That is not one of the ${kind === "movie" ? "Movie" : "Series"} Root folders`,
            },
          ]);
        const choices = {
          versions: Object.fromEntries(chosen),
          rootFolder: folder,
        };
        if (found!.kind === "movie")
          return library.addMovie({ ...choices, details: found!.details });
        return library.addSeries({
          ...choices,
          tmdb: found!.details,
          tvdb: found!.series,
          monitor: seasons ? "none" : "all",
          seasons,
        });
      },
    );
    if (!existing) await poster(titleId);
    kickSearch();

    const detail = library.detail(titleId);
    const versions = asked.map((a) => {
      const v = detail.versions[a.resolution]!;
      return {
        resolution: a.resolution,
        profile: v.profile_key,
        versionId: v.id,
      };
    });
    return store({
      body,
      name: detail.title,
      titleId,
      rejected: null,
      versions,
      seasons: seasons ?? [],
      watchAhead: ahead,
    });
  }

  /** The seasons of a Series with an episode that is not monitored, or with `uhd` not wanted in UHD. */
  const partlyOff = (titleId: number, uhd: boolean) =>
    db
      .query<{ season: number }, [number, number]>(
        "SELECT DISTINCT season FROM episodes WHERE title_id = ? AND (monitored = 0 OR (? AND uhd = 0))",
      )
      .all(titleId, uhd ? 1 : 0)
      .map((e) => e.season);

  /** Adds what a Title already here lacks: Versions, and monitoring for what is asked for. */
  function extend(
    before: TitleDetail,
    chosen: Map<Resolution, string>,
    seasons: number[] | undefined,
    uhd: boolean,
    asked: Resolution[],
  ): number {
    const id = before.id;
    for (const resolution of asked)
      library.wantCopy(id, resolution, { seasons });
    for (const [resolution, profile] of chosen)
      library.putVersion(id, resolution, profile);
    if (before.kind !== "series") {
      if (!before.monitored) library.patch(id, { monitored: true });
      return id;
    }
    const off = partlyOff(id, uhd);
    const added = seasons
      ? seasons.filter((n) => off.includes(n))
      : off.filter((n) => n !== 0);
    if (!seasons && before.series_monitor !== "all") {
      // The mode is applied to every episode, so Specials asked for earlier are turned on again.
      const specials = db
        .query<{ id: number }, [number]>(
          "SELECT id FROM episodes WHERE title_id = ? AND season = 0 AND monitored = 1",
        )
        .all(id)
        .map((e) => e.id);
      library.patch(id, { series_monitor: "all" });
      if (specials.length)
        library.monitorEpisodes(id, specials, { monitored: true });
    }
    // The whole Series in UHD takes its new episodes too.
    if (uhd && !seasons) library.patch(id, { uhd_new_episodes: true });
    for (const season of added)
      library.monitorSeason(id, season, {
        monitored: true,
        uhd: uhd || undefined,
      });
    if (added.length)
      for (const v of Object.values(library.detail(id).versions))
        if (v) library.requestSeasonSearch(v.id, added);
    return id;
  }

  async function poster(titleId: number): Promise<void> {
    const { kind, tmdbId, posterPath } = library.poster(titleId);
    // A nicety: one that fails to download is tried again when it is first asked for.
    await posters
      .ensure(kind, tmdbId, posterPath)
      .catch((error) =>
        console.warn(
          `poster download for TMDB ${tmdbId} failed:`,
          error instanceof Error ? error.message : error,
        ),
      );
  }

  function list({
    source,
    status: states,
    outcome,
    requester,
    title_id,
    id,
    limit = 100,
    cursor,
  }: Filter) {
    const before = readCursor(cursor) || Number.MAX_SAFE_INTEGER;
    const read = reader();
    if (id?.length) {
      const items = id.flatMap((n) => {
        const row = find(n);
        return row ? [view(row, read)] : [];
      });
      return { items, next_cursor: null, total: items.length };
    }
    const json = (values: string[] | undefined) =>
      values?.length ? JSON.stringify(values) : null;
    let rows = db
      .query<Row, [string | null, number | null, string | null, string | null]>(
        `SELECT * FROM requests WHERE (?1 IS NULL OR source IN (SELECT value FROM json_each(?1))) AND (?2 IS NULL OR title_id = ?2)
         AND (?3 IS NULL OR outcome IN (SELECT value FROM json_each(?3)))
         AND (?4 IS NULL OR requester_id IN (SELECT value FROM json_each(?4)) OR lower(requester_name) IN (SELECT lower(value) FROM json_each(?4)))
         ORDER BY id DESC`,
      )
      .all(json(source), title_id ?? null, json(outcome), json(requester));
    // Open and completed are derived, so a status filter has to read every Request.
    const views = states?.length
      ? new Map(rows.map((r) => [r.id, view(r, read)]))
      : null;
    if (views)
      rows = rows.filter((r) => states!.includes(stateOf(views.get(r.id)!)));
    const rest = rows.filter((r) => r.id < before);
    const page = rest.slice(0, limit);
    return {
      items: page.map((r) => views?.get(r.id) ?? view(r, read)),
      next_cursor: rest.length > page.length ? cursorOf(page.at(-1)!.id) : null,
      total: rows.length,
    };
  }

  return {
    submit,
    get,
    list,

    /** The source asked about these again, so they are no longer quiet. */
    markAsked(source: string, ids: number[]): void {
      db.query(
        "UPDATE requests SET last_asked_at = ?, silence_dismissed = 0 WHERE source = ? AND id IN (SELECT value FROM json_each(?))",
      ).run(now(), source, JSON.stringify(ids));
    },

    /** The open Requests of a source that has not asked about them since `cutoff`. */
    quiet(
      source: string,
      cutoff: number,
    ): { request: RequestView; lastAsked: number }[] {
      const read = reader();
      return db
        .query<Row, [string, number]>(
          "SELECT * FROM requests WHERE source = ? AND outcome = 'accepted' AND silence_dismissed = 0 AND coalesce(last_asked_at, created_at) < ? ORDER BY id",
        )
        .all(source, cutoff)
        .flatMap((row) => {
          const request = view(row, read);
          return stateOf(request) === "open"
            ? [{ request, lastAsked: row.last_asked_at ?? row.created_at }]
            : [];
        });
    },

    /** Stops flagging a quiet Request until its source asks about it again. */
    dismissQuiet(id: number): boolean {
      return (
        db
          .query("UPDATE requests SET silence_dismissed = 1 WHERE id = ?")
          .run(id).changes > 0
      );
    },

    /** Ends an open Request: it reads as rejected, and its Title and Versions stay. */
    end(id: number): void {
      const request = get(id);
      if (stateOf(request) !== "open")
        throw conflict("only an open Request can be ended");
      db.query(
        "UPDATE requests SET outcome = 'rejected', reject_reason = NULL WHERE id = ?",
      ).run(id);
      const silent =
        request.source === "silo"
          ? ": Silo stopped asking about it, so it may have been cancelled in Silo"
          : "";
      history.record({
        kind: "request_ended",
        titleId: request.title_id ?? undefined,
        requestId: id,
        message: `Request from ${request.requester.name} via ${sourceName(request.source)} ended by hand${silent}`,
        reason: "ended by hand from the Requests screen",
      });
    },

    /** The accepted Requests that brought or touched a Title, oldest first. */
    originsOf: (titleId: number) =>
      db
        .query<
          {
            id: number;
            source: string;
            requester_name: string;
            created_at: number;
          },
          [number]
        >(
          "SELECT id, source, requester_name, created_at FROM requests WHERE title_id = ? AND outcome = 'accepted' ORDER BY id",
        )
        .all(titleId)
        .map((r) => ({ ...r, created_at: iso(r.created_at) })),

    /** The accepted Watch-ahead Requests whose Series is still here, with the seasons each holds. */
    watchAheads: () =>
      db
        .query<{ id: number; title_id: number; created_at: number }, []>(
          "SELECT id, title_id, created_at FROM requests WHERE watch_ahead = 1 AND outcome = 'accepted' AND title_id IS NOT NULL ORDER BY id",
        )
        .all()
        .map((r) => ({
          id: r.id,
          titleId: r.title_id,
          createdAt: r.created_at,
          seasons: seasonsOf(r.id),
        })),

    /** Adds a season to a Watch-ahead Request. Monitoring comes first, so that a pass cut short is redone. */
    addSeason(requestId: number, titleId: number, season: number): void {
      // UHD carries on into the next season where the Request's earlier ones are all kept in it.
      const uhd = !!db
        .query(
          `SELECT 1 FROM request_versions v WHERE v.request_id = ?1 AND v.resolution = 'uhd'
             AND NOT EXISTS (SELECT 1 FROM request_seasons s JOIN episodes e ON e.title_id = ?2 AND e.season = s.season WHERE s.request_id = ?1 AND e.uhd = 0)`,
        )
        .get(requestId, titleId);
      if (partlyOff(titleId, uhd).includes(season)) {
        library.monitorSeason(titleId, season, {
          monitored: true,
          uhd: uhd || undefined,
        });
        for (const v of Object.values(library.detail(titleId).versions))
          if (v) library.requestSeasonSearch(v.id, [season]);
      }
      db.query(
        "INSERT OR IGNORE INTO request_seasons (request_id, season) VALUES (?, ?)",
      ).run(requestId, season);
    },
  };
}

export type Requests = ReturnType<typeof createRequests>;
