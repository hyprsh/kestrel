// Albums, which are not Titles. Music is off until a music Root folder is set, and then nothing here is asked.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addAlbum,
  findAlbumOnYoutube,
  getAlbum,
  getAlbumFromYoutube,
  grabAlbumRelease,
  keepSearchingAlbum,
  listAlbumReleases,
  listAlbums,
  removeAlbum,
  searchAlbums,
  updateAlbum,
} from "@contract/music.ts";
import type { Reply } from "@contract/route.ts";
import { useRootFolders } from "./settings";
import { apiUrl, call } from "./v2";

export type Album = Reply<typeof listAlbums>["albums"][number];
export type AlbumDetail = Reply<typeof getAlbum>;
export type AlbumRelease = Reply<typeof listAlbumReleases>["items"][number];
export type YoutubeAlbum = Reply<typeof findAlbumOnYoutube>["items"][number];
export type FoundAlbum = Reply<typeof searchAlbums>["albums"][number];

export const coverUrl = (id: number) => `${apiUrl}/music/albums/${id}/cover`;
/** The cover of an album that is not in the Library, which the browser gets itself, as it does TMDB's posters. */
export const foundCoverUrl = (mbid: string) =>
  `https://coverartarchive.org/release-group/${mbid}/front-250`;

/** Whether Music is on. False until the answer is there, so that nothing of it shows before. */
export const useMusicOn = () => !!useRootFolders().data?.music.length;

export function useAlbums() {
  const on = useMusicOn();
  return useQuery({
    queryKey: ["music", "albums"],
    enabled: on,
    queryFn: async () => (await call(listAlbums)).albums,
  });
}

export const useAlbum = (id: number) =>
  useQuery({
    queryKey: ["music", "album", id],
    queryFn: () => call(getAlbum, { params: { id } }),
  });

/** By words or a link. Asked only once `q` is set. MusicBrainz takes one request a second, so what was typed past is dropped. */
export const useAlbumSearch = (q: string) =>
  useQuery({
    queryKey: ["music-search", q],
    enabled: q !== "",
    retry: false,
    staleTime: 600_000,
    queryFn: ({ signal }) => call(searchAlbums, { query: { q }, signal }),
  });

// Only the list: after an album is removed its page would ask for it once more, and a search asks MusicBrainz. Not waited for.
function useChange<V, R>(run: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["music", "albums"] });
    },
  });
}

export const useAddAlbum = () =>
  useChange((mbid: string) => call(addAlbum, { body: { mbid } }));
/** Resolves to the files that were changed since, and so were kept. */
export const useRemoveAlbum = () =>
  useChange(({ id, deleteFiles }: { id: number; deleteFiles: boolean }) =>
    call(removeAlbum, {
      params: { id },
      query: { delete_files: deleteFiles },
    }),
  );

/** What changes the search Kestrel makes for an Album by itself. */
function useSearchChange<V>(id: number, run: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () =>
      Promise.all(
        [["music", "album", id], ["attention"]].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      ),
  });
}
export const useMonitorAlbum = (id: number) =>
  useSearchChange(id, (monitored: boolean) =>
    call(updateAlbum, { params: { id }, body: { monitored } }),
  );
export const useKeepSearching = (id: number) =>
  useSearchChange(id, () => call(keepSearchingAlbum, { params: { id } }));

/** Asks the indexers, so only when a person does: it loads nothing by itself. */
export const useAlbumReleases = (id: number) =>
  useQuery({
    queryKey: ["releases", "album", id],
    enabled: false,
    retry: false,
    queryFn: ({ signal }) =>
      call(listAlbumReleases, { params: { id }, signal }),
  });

/** `replaces` is the Grab whose Import waits: it is discarded for the new one. */
export function useGrabAlbum(id: number, replaces?: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (releaseId: string) =>
      call(grabAlbumRelease, {
        params: { id, release_id: releaseId },
        body: { replaces },
      }),
    // After a failure too: the waiting one may be gone by then.
    onSettled: async (_, error) => {
      await Promise.all(
        [["queue"], ["music", "album", id]].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
      // If this one fails, the list from before would offer it again.
      if (!error) qc.removeQueries({ queryKey: ["releases", "album", id] });
    },
  });
}

/** Asks YouTube, so only when a person does. */
export const useAlbumOnYoutube = (id: number) =>
  useQuery({
    queryKey: ["album-youtube", id],
    enabled: false,
    retry: false,
    queryFn: async ({ signal }) =>
      (await call(findAlbumOnYoutube, { params: { id }, signal })).items,
  });

export function useGetFromYoutube(id: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (listId: string) =>
      call(getAlbumFromYoutube, { params: { id, list_id: listId } }),
    onSettled: async (_, error) => {
      await Promise.all(
        [["queue"], ["music", "album", id]].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      );
      // The server keeps what it found for one download.
      if (!error) qc.removeQueries({ queryKey: ["album-youtube", id] });
    },
  });
}
