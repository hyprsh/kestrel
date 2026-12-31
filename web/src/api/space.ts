// Free up space: GET /space lists what watch history says can go and what is in the trash; POST /space/delete moves what
// it is given there, and only POST /space/trash/delete deletes for good.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Body, Reply } from "@contract/route.ts";
import {
  deleteTrash,
  freeSpace,
  getSpace,
  setKeep,
  undoTrash,
} from "@contract/space.ts";
import { call } from "./v2";

export type Space = Reply<typeof getSpace>;
export type Proposal = Space["proposals"][number];
export type TrashEntry = Space["trash"][number];
export type Freed = Reply<typeof freeSpace>;

const key = ["space"];

export const useSpace = () =>
  useQuery({ queryKey: key, queryFn: () => call(getSpace, {}) });

function useChange<V, R>(fn: (v: V) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  });
}

export const useSetKeep = () =>
  useChange((v: { id: number; keep: boolean }) =>
    call(setKeep, { params: { id: v.id }, body: { keep: v.keep } }),
  );

export const useFreeSpace = () =>
  useChange((items: Body<typeof freeSpace>["items"]) =>
    call(freeSpace, { body: { items } }),
  );

export const useUndoTrash = () =>
  useChange((id: string) => call(undoTrash, { params: { id } }));

export const useDeleteTrash = () =>
  useChange((ids: string[]) => call(deleteTrash, { body: { ids } }));
