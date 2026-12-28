// Watch-ahead for Silo: the Settings card's calls.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSiloSettings, patchSiloSettings } from "@contract/requests.ts";
import type { Body, Reply } from "@contract/route.ts";
import { call } from "./v2";

export type Silo = Reply<typeof getSiloSettings>;
export type SiloSettings = Body<typeof patchSiloSettings>;

export function useSiloSettings() {
  return useQuery({
    queryKey: ["silo-settings"],
    queryFn: () => call(getSiloSettings),
  });
}

export function useSaveSiloSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SiloSettings) => call(patchSiloSettings, { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["silo-settings"] }),
  });
}
