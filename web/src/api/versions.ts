// Manage Versions: PUT and DELETE /titles/{id}/versions/{resolution}, DELETE /titles/{id}.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { deleteVersionFiles } from "@contract/imports.ts";
import { putVersion, removeTitle, removeVersion } from "@contract/library.ts";
import type { Reply } from "@contract/route.ts";
import type { VersionRef } from "./grabs";
import type { EpisodeScope } from "./queries";
import type { Resolution } from "../library/slots";
import { call } from "./v2";

function useChanged<T, V>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["titles"] }),
        qc.invalidateQueries({ queryKey: ["releases"] }),
      ]),
  });
}

/** Adds the HD or 4K Version of a Title, or switches its Profile. */
export function usePutVersion(titleId: number) {
  return useChanged((v: { resolution: Resolution; profile_key: string }) =>
    call(putVersion, {
      params: { id: titleId, resolution: v.resolution },
      body: { profile_key: v.profile_key },
    }),
  );
}

export function useRemoveVersion(titleId: number, resolution: Resolution) {
  return useChanged(async (deleteFiles: boolean) => {
    await call(removeVersion, {
      params: { id: titleId, resolution },
      query: { delete_files: deleteFiles },
    });
  });
}

export function useRemoveTitle(titleId: number) {
  return useChanged(async (deleteFiles: boolean) => {
    await call(removeTitle, {
      params: { id: titleId },
      query: { delete_files: deleteFiles },
    });
  });
}

export type DeletedFiles = Reply<typeof deleteVersionFiles>;

/** Deletes files of a Version and keeps it; `blocklist` also blocklists their Releases. */
export function useDeleteFiles() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      version,
      scope,
      blocklist,
    }: {
      version: VersionRef;
      scope?: EpisodeScope;
      blocklist: boolean;
    }) =>
      call(deleteVersionFiles, {
        params: { id: version.titleId, resolution: version.resolution },
        query: { ...scope, ...(blocklist ? { blocklist } : {}) },
      }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["titles"] }),
        qc.invalidateQueries({ queryKey: ["blocklist"] }),
      ]),
  });
}
