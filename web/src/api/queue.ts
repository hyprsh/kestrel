// Downloading now: GET /queue and POST /grabs/{id}/cancel.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cancelGrab, listQueue } from "@contract/acquire.ts";
import type { Reply } from "@contract/route.ts";
import { codeRuns } from "../library/cellDetail";
import { episodeCode } from "../library/episodes";
import type { Resolution } from "../library/slots";
import { call } from "./v2";

type Raw = Reply<typeof listQueue>["items"][number];

/** A queued Grab as the screens read it: the Grab's fields beside the download's. */
export type QueueItem = Omit<Raw, "grab" | "eta"> &
  Pick<
    Raw["grab"],
    | "title_id"
    | "album"
    | "version_id"
    | "title"
    | "year"
    | "kind"
    | "has_poster"
    | "release_name"
    | "indexer"
    | "from_youtube"
    | "size"
    | "score"
    | "grabbed_at"
    | "is_upgrade"
    | "score_delta"
  > & {
    grab_id: number;
    slot: Resolution | null;
    /** "S05E07" per episode; empty for a Movie. */
    episodes: string[];
    episode_ids: number[];
    /** Seconds left; null while the client gives none. */
    eta: number | null;
  };

/** "Artist – Album". */
export const albumName = (a: { artist: string; title: string }) =>
  `${a.artist} – ${a.title}`;

const runsOf = (codes: string[]) =>
  codes.length ? codeRuns(codes).replaceAll("\u2013", "-").split(", ") : [];

/** A Grab's fields as the screens read them, with its episodes as codes. */
export const grabFields = ({
  id,
  resolution,
  episodes,
  title_id,
  album,
  version_id,
  title,
  year,
  kind,
  has_poster,
  release_name,
  indexer,
  from_youtube,
  size,
  score,
  grabbed_at,
  is_upgrade,
  score_delta,
}: Raw["grab"]) => ({
  ...{
    title_id,
    album,
    version_id,
    title: album ? albumName(album) : title,
    year,
    kind,
    has_poster,
    release_name,
    indexer,
    from_youtube,
    size,
    score,
    grabbed_at,
    is_upgrade,
    score_delta,
  },
  grab_id: id,
  slot: resolution,
  // Runs read as one: a season pack is "S05E01-E13", not thirteen codes.
  episodes: runsOf(
    episodes.map((e) => episodeCode({ season: e.season, number: e.episode })),
  ),
  episode_ids: episodes.map((e) => e.id),
});

const flat = ({ grab, eta, ...item }: Raw): QueueItem => ({
  ...item,
  ...grabFields(grab),
  eta:
    eta === null
      ? null
      : Math.max(0, Math.round((Date.parse(eta) - Date.now()) / 1000)),
});

/** Kept live by the stream's `queue` hints; while something downloads it is also asked again, for its progress. */
export function useQueue() {
  return useQuery({
    queryKey: ["queue"],
    queryFn: async () => (await call(listQueue)).items.map(flat),
    refetchInterval: (q) => (q.state.data?.length ? 3000 : false),
  });
}

/** Cancel a Grab; with `blocklist` the Release is also blocklisted and the next best one searched. */
export function useCancelGrab() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, blocklist }: { id: number; blocklist: boolean }) =>
      call(cancelGrab, { params: { id }, body: { blocklist } }),
    onSuccess: () => {
      // An Album's page then tells of the Grab before this one.
      void qc.invalidateQueries({ queryKey: ["music"] });
      return qc.invalidateQueries({ queryKey: ["queue"] });
    },
  });
}
