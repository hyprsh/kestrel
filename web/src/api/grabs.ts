// Manual search, Search now and Grab: a Version's releases, search, grab and block, and GET /grabs/{id}.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import {
  blockRelease,
  getGrab,
  grabRelease,
  listReleases,
  searchVersion,
} from "@contract/acquire.ts";
import type { Reply } from "@contract/route.ts";
import {
  watchSearchResult,
  type SearchWatch,
} from "../activity/searchResultToast";
import type { Resolution } from "../library/slots";
import type { EpisodeScope } from "./queries";
import { call } from "./v2";

/** A Title's HD or 4K Version, as the routes name it. */
export type VersionRef = { titleId: number; resolution: Resolution };
const paramsOf = ({ titleId, resolution }: VersionRef) => ({
  id: titleId,
  resolution,
});

type Found = Reply<typeof listReleases>["items"][number];

/** Why a Release cannot go to a Version, in words. A code added later shows as it is. */
const rejectionMessages: Record<string, string> = {
  below_min_score: "Score is below the Profile's minimum",
  resolution: "Resolution is outside what the Profile accepts",
  quality: "Quality is not one the Profile allows",
  language: "Not in the language the Profile requires",
  original_language_unknown: "The Title's original language is not known",
  original_only:
    "Only in the Title's Original Language: the Profile offers it instead of grabbing it",
  blocklisted: "On the Blocklist",
  other_resolution: "Fits the other Version",
  episode_not_listed: "Names an episode TheTVDB does not list yet",
  season_not_listed: "Names a season TheTVDB does not list",
  year_outside_run: "Names a year outside the Series' run",
  alias_only: "Matches only an alias of the Series: likely another show",
  episode_title_mismatch:
    "Its episode title differs from the Series' episode: likely another show",
  size: "Outside the size limit",
};
export const rejection = (code: string, overridable: boolean) => ({
  code,
  overridable,
  message: rejectionMessages[code] ?? code,
});

/** Which side of the Profile's limit a Release rejected for its size is on: the server gives the limit per episode. */
function sizeMessage({
  size,
  size_limit: { max },
  series,
  covers,
}: Found): string {
  // As the server counts them: the episodes the Release names, a season pack's those the library knows.
  const units = Math.max(
    1,
    series && !series.pack ? series.episodes.length : covers.length,
  );
  return max > 0 && size > max * units
    ? "Over the size limit"
    : "Under the size limit";
}

/** A Release as Manual search reads it. */
const flat = (found: Found) => {
  const { id, formats, fits, rejections, series, covers, size_limit, ...r } =
    found;
  return {
    ...r,
    // The server says '' for what the name does not tell.
    video_codec: r.video_codec || null,
    hdr: r.hdr || null,
    audio_codec: r.audio_codec || null,
    audio_channels: r.audio_channels || null,
    release_id: id,
    custom_formats: formats.map((f) => ({ name: f.name, points: f.score })),
    fits:
      fits === "this_version"
        ? ("this_slot" as const)
        : fits === "other_version"
          ? ("other_slot" as const)
          : ("none" as const),
    rejections: rejections.map((x) =>
      x.code === "size"
        ? { ...x, message: sizeMessage(found) }
        : rejection(x.code, x.overridable),
    ),
    season: series?.season,
    episodes: series?.episodes,
    pack: series?.pack,
    covers: covers.map((c) => ({
      season: c.episode?.season,
      episode: c.episode?.episode,
      state: c.state,
      file_score: c.file_score ?? undefined,
    })),
    size_limit: {
      per_episode: series !== null || covers.some((c) => c.episode !== null),
      min: size_limit.min || undefined,
      max: size_limit.max || undefined,
    },
  };
};

type Flat = ReturnType<typeof flat>;
type Cover = {
  season?: number;
  episode?: number;
  state: Flat["covers"][number]["state"];
  file_score?: number;
};
/** What a Movie Release has none of is left out. */
export type Release = Omit<
  Flat,
  "season" | "episodes" | "pack" | "covers" | "size_limit"
> & {
  season?: number;
  episodes?: number[];
  pack?: boolean;
  covers: Cover[];
  size_limit: { per_episode: boolean; min?: number; max?: number };
};

/**
 * A manual search for a Version, of a Series narrowed by `scope` to a season or episodes of it. It runs once when the
 * view opens, which the server may answer from the same search made a moment ago, and again only on `refetch()`, which
 * always asks the indexers: never in the background. Leaving the view ends it.
 */
export function useReleases(version: VersionRef, scope?: EpisodeScope) {
  const opened = useRef(false);
  return useQuery({
    queryKey: ["releases", version.titleId, version.resolution, scope ?? null],
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const fresh = opened.current || undefined;
      opened.current = true;
      const { items, ...rest } = await call(listReleases, {
        params: paramsOf(version),
        query: {
          season: scope?.season,
          episode_id: scope?.episode_ids,
          fresh,
        },
        signal,
      });
      return { ...rest, items: items.map(flat) };
    },
  });
}

export function useGrab(version: VersionRef) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { release_id: string; override: boolean }) =>
      call(grabRelease, {
        params: { ...paramsOf(version), release_id: v.release_id },
        body: { override: v.override },
      }),
    // What is still Wanted is read from the Title.
    onSuccess: () => qc.invalidateQueries({ queryKey: ["titles"] }),
  });
}

/**
 * Where a Grab stands (GET /grabs/{id}), for one made from a manual search that has left the live queue: finished, or failed.
 * The stream's `grab` hints refetch it. Off until `id` is known.
 */
export function useGrabStatus(id: number | undefined) {
  return useQuery({
    queryKey: ["grabs", "one", id],
    enabled: id !== undefined,
    queryFn: () => call(getGrab, { params: { id: id as number } }),
  });
}

/** Blocklist a Release of a manual search for good. */
export function useBlocklistRelease(version: VersionRef) {
  return useMutation({
    mutationFn: async (releaseId: string) => {
      await call(blockRelease, {
        params: { ...paramsOf(version), release_id: releaseId },
        body: {},
      });
    },
  });
}

/**
 * Search now: the automatic search for a Version (of a Series narrowed by `scope`), started at once in the background.
 * With `upgrade` it searches the filled episodes for a better Release instead. What it grabs reaches the views through
 * the live stream and shows in the Log. `watch` asks for a Toast when the search ends.
 */
export function useSearchNow() {
  return useMutation({
    mutationFn: async ({
      version,
      scope,
      upgrade,
      watch,
    }: {
      version: VersionRef;
      scope?: EpisodeScope;
      upgrade?: boolean;
      watch?: SearchWatch;
    }) => {
      const { search_id } = await call(searchVersion, {
        params: paramsOf(version),
        body: { ...scope, upgrade },
      });
      if (watch) watchSearchResult(search_id, watch);
    },
  });
}
