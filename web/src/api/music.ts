// Albums, which are not Titles. Music is off until a music Root folder is set, and then nothing here is asked.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addAlbum,
  getAlbum,
  listAlbums,
  removeAlbum,
  searchAlbums,
} from "@contract/music.ts";
import type { Reply } from "@contract/route.ts";
import { useRootFolders } from "./settings";
import { apiUrl, call } from "./v2";

export type Album = Reply<typeof listAlbums>["albums"][number];
export type AlbumDetail = Reply<typeof getAlbum>;
export type FoundAlbum = Reply<typeof searchAlbums>["albums"][number];

export const coverUrl = (id: number) => `${apiUrl}/music/albums/${id}/cover`;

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

/** Asked only once `q` is set. MusicBrainz takes one request a second, so what was typed past is dropped. */
export const useAlbumSearch = (q: string) =>
  useQuery({
    queryKey: ["music-search", q],
    enabled: q !== "",
    retry: false,
    staleTime: 600_000,
    queryFn: async ({ signal }) =>
      (await call(searchAlbums, { query: { q }, signal })).albums,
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
export const useRemoveAlbum = () =>
  useChange((id: number) => call(removeAlbum, { params: { id } }));
