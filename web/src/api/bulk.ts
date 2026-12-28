// POST /titles/bulk: one action over many Titles, answered per Title.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { bulkTitles } from "@contract/library.ts";
import type { Body, Reply } from "@contract/route.ts";
import { call } from "./v2";

export type TitlesBulk = Body<typeof bulkTitles>;
export type TitleBulkOutcome = Reply<typeof bulkTitles>["items"][number];
export type TitleBulkReason = NonNullable<TitleBulkOutcome["reason"]>;

export function useBulkTitles() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: TitlesBulk) =>
      (await call(bulkTitles, { body })).items,
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["titles"] }),
        qc.invalidateQueries({ queryKey: ["releases"] }),
      ]),
  });
}
