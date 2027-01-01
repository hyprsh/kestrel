import type { Acquire } from "../acquire/acquire.ts";
import type { createOrganiser } from "../imports/organise.ts";
import * as contract from "../api/contract/library.ts";
import { cursorOf, readCursor } from "../api/cursor.ts";
import { invalidFields, notFound, Problem } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import { bridgeLookup, tvdbIdOf } from "../metadata/bridge.ts";
import { MetadataError } from "../metadata/error.ts";
import { find } from "../metadata/find.ts";
import { providerId } from "../metadata/ids.ts";
import type { Links } from "../metadata/links.ts";
import type { Posters } from "../metadata/posters.ts";
import { certificationFor } from "../metadata/release-dates.ts";
import type { History } from "../history/history.ts";
import type { Tmdb } from "../metadata/tmdb.ts";
import { seriesIn, type TvdbProvider } from "../metadata/tvdb.ts";
import type { Brief, SearchResult } from "../metadata/types.ts";
import { PluginError } from "../plugins/plugin.ts";
import type { Profiles } from "../profiles/service.ts";
import { pickRootFolder, rootFolders } from "../settings/root-folders.ts";
import type { Documents } from "../settings/documents.ts";
import { bulkHandler } from "./bulk.ts";
import type { Refresher } from "./refresh.ts";
import { summariseSeasons } from "./rules.ts";
import { type Library, ratingsOf, resolutions } from "./service.ts";
import type { UpcomingViews } from "./upcoming.ts";

export interface LibraryRoutesDeps {
  library: Library;
  history: History;
  profiles: Profiles;
  documents: Documents;
  dataDir: string;
  tmdb: Tmdb;
  tvdb: TvdbProvider;
  links: Links;
  posters: Posters;
  refresher: Refresher;
  upcoming: UpcomingViews;
  /** A Title removed or frozen: nothing about its metadata is left to decide. */
  settled?: (titleId: number) => void;
  acquire: Pick<Acquire, "cancelDownloads" | "searchWanted">;
  organiser: Pick<
    ReturnType<typeof createOrganiser>,
    "move" | "removeWithFiles"
  >;
  /** Wakes the sweep. */
  kickSearch: () => void;
}

const notOnTvdb = () =>
  new Problem(
    404,
    "not_on_tvdb",
    "Kestrel could not find this Series on TheTVDB",
  );

/** A change to episodes: at least one of the two. */
function episodeChange({
  monitored,
  uhd,
}: {
  monitored?: boolean;
  uhd?: boolean;
}) {
  if (monitored === undefined && uhd === undefined)
    throw invalidFields([
      {
        field: "monitored",
        code: "required",
        message: "Say monitored, uhd or both",
      },
    ]);
  return { monitored, uhd };
}

/** How many of a search's first results are described further, and how long that may hold the search up. */
const briefedHits = 8;
const briefDeadlineMs = 2000;

/** A provider's failure as the API names it. */
export async function provider<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!(error instanceof MetadataError)) throw error;
    if (error.code === "not_found")
      throw notFound("the metadata provider has no such title");
    const detail =
      error.code === "auth"
        ? "The metadata provider refused or lacks an API key; set one in Settings"
        : error.code === "rate_limited"
          ? "The metadata provider is rate limiting Kestrel; try again shortly"
          : `The metadata provider could not be reached: ${error.message}`;
    throw new Problem(502, "upstream_unavailable", detail);
  }
}

export function libraryHandlers({
  library,
  history,
  profiles,
  documents,
  dataDir,
  tmdb,
  tvdb,
  links,
  posters,
  refresher,
  upcoming,
  acquire,
  organiser,
  settled,
  kickSearch,
}: LibraryRoutesDeps): Handler[] {
  /** The poster is a nicety: one that fails to download is tried again when it is first asked for. */
  async function fetchPoster(id: number): Promise<void> {
    const { kind, tmdbId, posterPath } = library.poster(id);
    try {
      await posters.ensure(kind, tmdbId, posterPath);
    } catch (error) {
      console.warn(
        `poster download for TMDB ${tmdbId} failed:`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  /** What is still downloading for Versions about to go. A client that cannot be reached stops the removal. */
  async function cancelDownloads(
    versions: ({ id: number } | null)[],
  ): Promise<void> {
    try {
      await acquire.cancelDownloads(versions.flatMap((v) => (v ? [v.id] : [])));
    } catch (error) {
      if (!(error instanceof PluginError)) throw error;
      throw new Problem(
        502,
        "upstream_unavailable",
        `The download client could not cancel the download: ${error.message}`,
      );
    }
  }

  // A failed or late one leaves its result bare.
  async function briefs(hits: SearchResult[]): Promise<(Brief | null)[]> {
    const signal = AbortSignal.timeout(briefDeadlineMs);
    return Promise.all(
      hits.map((hit, i) =>
        i < briefedHits
          ? tmdb.brief(hit.kind, hit.tmdbId, signal).catch(() => null)
          : null,
      ),
    );
  }

  async function titleDetails(kind: "movie" | "series", tmdbId: number) {
    if (kind === "movie") {
      const d = await provider(tmdb.movie(tmdbId));
      return { ...d, dates: d.releaseDates };
    }
    const d = await provider(tmdb.series(tmdbId));
    return { ...d, dates: d.ratings };
  }

  async function remove(id: number, deleteFiles: boolean): Promise<void> {
    const { kind, tmdbId } = library.poster(id);
    await cancelDownloads(Object.values(library.detail(id).versions));
    if (deleteFiles)
      await organiser.removeWithFiles(id, null, () => library.removeTitle(id));
    else library.removeTitle(id);
    settled?.(id);
    await posters.remove(kind, tmdbId);
  }

  /** What someone asks for by hand comes back where Free up space dropped it: 4K when they say 4K, and else HD. */
  const takeBack = (
    id: number,
    { monitored, uhd }: { monitored?: boolean; uhd?: boolean },
    scope: { seasons?: number[]; episodeIds?: number[] },
  ) => {
    if (uhd || monitored) library.wantCopy(id, uhd ? "uhd" : "hd", scope);
  };

  async function removeVersion(
    id: number,
    resolution: "hd" | "uhd",
    deleteFiles: boolean,
  ): Promise<void> {
    await cancelDownloads([library.detail(id).versions[resolution]]);
    if (deleteFiles)
      await organiser.removeWithFiles(id, resolution, () =>
        library.removeVersion(id, resolution),
      );
    else library.removeVersion(id, resolution);
  }

  return [
    bulkHandler({
      library,
      history,
      profiles,
      refresher,
      acquire,
      remove,
      removeVersion,
      settled,
      kickSearch,
    }),
    handle(contract.lookup, async ({ query }) => {
      const q = query.q.trim();
      if (!q)
        throw invalidFields([
          { field: "q", code: "required", message: "Say what to search for" },
        ]);
      const { results, didYouMean } = await provider(
        find(tmdb, tvdb, q, (r) => !query.kind || r.kind === query.kind),
      );
      const idsOf = (kind: "movie" | "series") =>
        results.filter((r) => r.kind === kind).map((r) => r.tmdbId);
      const added = {
        movie: library.inLibrary("movie", idsOf("movie")),
        series: library.inLibrary("series", idsOf("series")),
      };
      const [bridged, described] = await Promise.all([
        provider(bridgeLookup(tmdb, tvdb, idsOf("series"))),
        briefs(results),
      ]);
      return {
        did_you_mean: didYouMean,
        items: results.map((r, i) => {
          const series = r.kind === "series" ? bridged.get(r.tmdbId)! : null;
          const brief = described[i];
          return {
            kind: r.kind,
            tmdb_id: r.tmdbId,
            tvdb_id: series?.tvdbId ?? null,
            title: r.title,
            year: r.year,
            poster: tmdb.imageUrl(r.posterPath, "w92"),
            ratings: ratingsOf(r.kind, r.tmdbId, r.rating),
            origin_country: brief?.country ?? r.originCountry,
            network: brief?.network ?? null,
            seasons: brief?.seasons ?? null,
            runtime_minutes: brief?.runtime ?? null,
            in_library: added[r.kind].get(r.tmdbId) ?? null,
            addable: !series || series.tvdbId !== null,
            not_addable_reason: series?.reason ?? null,
          };
        }),
      };
    }),
    handle(contract.lookupTitle, async ({ params: { kind, tmdb_id } }) => {
      const d = await titleDetails(kind, tmdb_id);
      const certification = certificationFor(
        d.dates,
        profiles.region().release_date_country,
      );
      return {
        kind,
        tmdb_id: d.tmdbId,
        title: d.title,
        year: d.year,
        overview: d.overview,
        poster: tmdb.imageUrl(d.posterPath, "w185"),
        runtime_minutes: d.runtime,
        genres: d.genres,
        certification: certification?.certification ?? null,
        certification_country: certification?.country ?? null,
        ratings: ratingsOf(kind, d.tmdbId, d.rating),
        in_library: library.inLibrary(kind, [tmdb_id]).get(tmdb_id) ?? null,
        versions: profiles.defaults()[kind],
      };
    }),
    handle(contract.linkSeries, async ({ params, body }) => {
      const refuse = (message: string) =>
        invalidFields([{ field: "tvdb", code: "invalid", message }]);
      const typed = body.tvdb.trim();
      // Here a bare number can only be a TheTVDB id.
      const named = providerId(/^\d+$/.test(typed) ? `tvdb:${typed}` : typed);
      if (named?.source !== "tvdb")
        throw refuse("Enter a TheTVDB id, or a link to the Series on TheTVDB");
      const tvdbId =
        "id" in named
          ? named.id
          : await provider(tvdb.seriesBySlug(named.slug));
      let series;
      try {
        series = tvdbId ? await tvdb.series(tvdbId) : null;
      } catch (error) {
        if (!(error instanceof MetadataError && error.code === "not_found"))
          return provider(Promise.reject(error));
      }
      if (!series) throw refuse("TheTVDB has no such Series");
      await provider(tmdb.series(params.tmdb_id));
      links.set(params.tmdb_id, series.id);
      return { tvdb_id: series.id, name: series.name };
    }),
    handle(contract.lookupSeriesOverview, async ({ params }) => {
      const d = await provider(tmdb.series(params.tmdb_id));
      const tvdbId = await provider(tvdbIdOf(tvdb, d));
      if (!tvdbId) throw notOnTvdb();
      let series;
      try {
        series = await tvdb.series(tvdbId);
      } catch (error) {
        // An id TheTVDB has dropped: the same dead end as none, with the same way out.
        if (error instanceof MetadataError && error.code === "not_found")
          throw notOnTvdb();
        return provider(Promise.reject(error));
      }
      return {
        status: series.status,
        network: d.network,
        by_hand: links.tvdbOf(params.tmdb_id) ?? undefined,
        ...summariseSeasons(series.episodes, Date.now()),
      };
    }),
    handle(contract.listTitles, ({ query }) => {
      const offset = readCursor(query.cursor);
      const limit = query.limit ?? 100;
      const rows = library.rows({
        kind: query.kind,
        text: query.q?.trim(),
        wanted: query.wanted,
        longMissing: query.long_missing,
        byWantedSince: query.sort === "wanted_since",
      });
      return {
        items: rows.slice(offset, offset + limit),
        next_cursor:
          offset + limit < rows.length ? cursorOf(offset + limit) : null,
      };
    }),
    handle(contract.addTitle, async ({ body }) => {
      const { kind, tmdb_id } = body;
      if (body.seasons && kind !== "series")
        throw invalidFields([
          {
            field: "seasons",
            code: "invalid",
            message: "Only a Series has seasons",
          },
        ]);
      const root = () => {
        const found = pickRootFolder(
          rootFolders(documents, dataDir),
          kind,
          body.root_folder,
        );
        if (!found)
          throw invalidFields([
            {
              field: "root_folder",
              code: "invalid",
              message: `That is not one of the ${kind === "movie" ? "Movie" : "Series"} Root folders`,
            },
          ]);
        return found;
      };
      const versions = body.versions ?? profiles.defaults()[kind];
      // Refused before the providers are asked, and checked again by the add: Settings can change while they answer.
      library.checkVersions(kind, versions);
      root();
      let id: number;
      if (kind === "movie") {
        const details = await provider(tmdb.movie(tmdb_id));
        id = library.addMovie({ versions, rootFolder: root(), details });
      } else {
        const details = await provider(tmdb.series(tmdb_id));
        const tvdbId = await provider(tvdbIdOf(tvdb, details));
        if (!tvdbId)
          throw invalidFields([
            {
              field: "tmdb_id",
              code: "invalid",
              message:
                "Kestrel could not find this Series on TheTVDB, so it cannot add it",
            },
          ]);
        const series = await provider(
          seriesIn(tvdb, tvdbId, profiles.primaryLanguage()),
        );
        id = library.addSeries({
          versions,
          rootFolder: root(),
          tmdb: details,
          tvdb: series,
          monitor: body.series_monitor ?? "all",
          seasons: body.seasons,
        });
      }
      await fetchPoster(id);
      return library.detail(id);
    }),
    handle(contract.getTitle, ({ params }) => library.detail(params.id)),
    handle(
      contract.patchTitle,
      async ({ params, body }) => {
        const { root_folder: root, ...change } = body;
        if (root !== undefined) {
          const { kind } = library.poster(params.id);
          const folders = rootFolders(documents, dataDir)[
            kind === "movie" ? "movies" : "series"
          ];
          if (!folders.includes(root)) {
            throw invalidFields([
              {
                field: "root_folder",
                code: "invalid",
                message: `That is not one of the ${kind === "movie" ? "Movie" : "Series"} Root folders`,
              },
            ]);
          }
          await organiser.move(params.id, root);
        }
        library.patch(params.id, change);
        // Someone who turns a Movie on wants its dropped Version back too.
        if (change.monitored)
          for (const r of resolutions) library.wantCopy(params.id, r);
        if (change.metadata_frozen) settled?.(params.id);
        return library.detail(params.id);
      },
      ["title"],
    ),
    handle(
      contract.removeTitle,
      ({ params, query }) => remove(params.id, !!query.delete_files),
      ["title"],
    ),
    handle(contract.refreshTitle, ({ params }) => {
      library.poster(params.id);
      refresher.enqueue(params.id);
    }),
    handle(
      contract.putVersion,
      ({ params, body }) =>
        library.putVersion(params.id, params.resolution, body.profile_key),
      ["title"],
    ),
    handle(
      contract.removeVersion,
      ({ params, query }) =>
        removeVersion(params.id, params.resolution, !!query.delete_files),
      ["title"],
    ),
    handle(contract.listUpcoming, ({ query }) => upcoming.agenda(query)),
    handle(contract.listRecentlyAdded, () => upcoming.recent()),
    handle(contract.listEpisodes, ({ params }) => ({
      items: library.episodes(params.id),
    })),
    handle(
      contract.monitorEpisodes,
      ({ params, body }) => {
        const change = episodeChange(body);
        library.monitorEpisodes(params.id, body.episode_ids, change);
        takeBack(params.id, change, { episodeIds: body.episode_ids });
      },
      ["title"],
    ),
    handle(
      contract.patchSeason,
      ({ params, body }) => {
        const change = episodeChange(body);
        library.monitorSeason(params.id, params.season, change);
        takeBack(params.id, change, { seasons: [params.season] });
      },
      ["title"],
    ),
    handle(contract.getPoster, async ({ params }) => {
      const { kind, tmdbId, posterPath } = library.poster(params.id);
      const file = await provider(posters.ensure(kind, tmdbId, posterPath));
      if (!file) throw notFound("this Title has no poster");
      return new Response(Bun.file(file), {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "private, max-age=86400",
        },
      });
    }),
  ];
}
