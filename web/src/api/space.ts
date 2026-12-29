// Free up space: GET /space lists what watch history says can go; only POST /space/delete deletes, what it is given.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Body, Reply } from "@contract/route.ts";
import {
  freeSpace,
  getSpace,
  setKeep,
  setSpaceRules,
} from "@contract/space.ts";
import { call } from "./v2";

export type Space = Reply<typeof getSpace>;
export type Proposal = Space["proposals"][number];
export type Freed = Reply<typeof freeSpace>;
type Rules = Body<typeof setSpaceRules>;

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

export const useSetRules = () =>
  useChange((body: Rules) => call(setSpaceRules, { body }));

export const useSetKeep = () =>
  useChange((v: { id: number; keep: boolean }) =>
    call(setKeep, { params: { id: v.id }, body: { keep: v.keep } }),
  );

export const useFreeSpace = () =>
  useChange((items: Body<typeof freeSpace>["items"]) =>
    call(freeSpace, { body: { items } }),
  );
