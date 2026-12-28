// "Search all Wanted": POST /wanted/search makes every Wanted Version due a search now.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { searchAllWanted } from "@contract/acquire.ts";
import { call } from "./v2";

/** Resolves to how many Versions were queued. */
export function useSearchAllWanted() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await call(searchAllWanted)).versions,
    onSettled: () => qc.invalidateQueries({ queryKey: ["titles"] }),
  });
}
