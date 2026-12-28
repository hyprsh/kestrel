// Clean up: POST /cleanup/preview lists Unmanaged files by category, POST /cleanup/run deletes the ticked ones.
import { useMutation } from "@tanstack/react-query";
import { previewCleanup, runCleanup } from "@contract/imports.ts";
import type { Reply } from "@contract/route.ts";
import { call } from "./v2";

export type CleanupPreview = Reply<typeof previewCleanup>;
export type CleanupCategory = CleanupPreview["categories"][number];
export type CleanupResult = Reply<typeof runCleanup>;

export function usePreviewCleanup() {
  return useMutation({
    mutationFn: (titleIds?: number[]) =>
      call(previewCleanup, {
        body: titleIds?.length ? { title_ids: titleIds } : {},
      }),
  });
}

export function useRunCleanup() {
  return useMutation({
    mutationFn: (v: {
      previewId: string;
      categories: CleanupCategory["key"][];
      exclude: string[];
    }) =>
      call(runCleanup, {
        body: {
          preview_id: v.previewId,
          categories: v.categories,
          exclude: v.exclude,
        },
      }),
  });
}
