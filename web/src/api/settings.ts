// The settings, one document per section: GET and PATCH /settings/{section}.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getVersionDefaults,
  patchVersionDefaults,
} from "@contract/profiles.ts";
import type { Body, Reply, Route } from "@contract/route.ts";
import {
  display,
  languageRegion,
  metadata,
  pauseGrabs,
  rootFolders,
  youtube,
} from "@contract/settings.ts";
import {
  getTrashSettings,
  patchTrashSettings,
  updateTrash,
} from "@contract/trash.ts";
import { getUpdatesSettings, patchUpdatesSettings } from "@contract/updates.ts";
import { call, type Input } from "./v2";

type Section = {
  get: Route<any, any, any, any>;
  patch: Route<any, any, any, any>;
};

/**
 * The hooks of one section. `also` names what else a change of it shows in, so it is read again.
 */
function section<S extends Section>(
  name: string,
  routes: S,
  also: string[] = [],
) {
  type Document = Reply<S["get"]>;
  const queryKey = ["settings", name];
  return {
    use: () =>
      useQuery({
        queryKey,
        queryFn: () =>
          call<S["get"]>(routes.get, ...([] as never)) as Promise<Document>,
      }),
    useSave: () => {
      const qc = useQueryClient();
      return useMutation({
        mutationFn: (body: Body<S["patch"]>) =>
          call<S["patch"]>(
            routes.patch,
            ...([{ body } as Input<S["patch"]>] as never),
          ) as Promise<Document>,
        onSuccess: (saved) => {
          qc.setQueryData(queryKey, saved);
          return Promise.all(
            ["setup", ...also].map((key) =>
              qc.invalidateQueries({ queryKey: [key] }),
            ),
          );
        },
      });
    },
  };
}

const language = section("language-region", languageRegion, [
  "profiles",
  "profile-suggestions",
  "profile-details",
  "stats",
  "about",
  "status",
  "attention",
]);
export const useLanguageRegion = language.use;
export const useSaveLanguageRegion = language.useSave;
export type LanguageRegion = Reply<typeof languageRegion.get>;

const folders = section("root-folders", rootFolders, ["status", "attention"]);
export const useRootFolders = folders.use;
export const useSaveRootFolders = folders.useSave;
export type RootFolders = Reply<typeof rootFolders.get>;

const view = section("display", display);
export const useDisplaySettings = view.use;
export const useSaveDisplay = view.useSave;
export type DisplaySettings = Reply<typeof display.get>;
export type DisplayPatch = Body<typeof display.patch>;

const keys = section("metadata", metadata, ["status", "attention"]);
export const useMetadata = keys.use;
export const useSaveMetadata = keys.useSave;

const account = section("youtube", youtube);
export const useYoutubeAccount = account.use;
export const useSaveYoutubeAccount = account.useSave;
export type YoutubeAccount = Reply<typeof youtube.get>;

const grabs = section("pause-grabs", pauseGrabs, ["status", "attention"]);
export const usePauseGrabs = grabs.use;
export const useSavePauseGrabs = grabs.useSave;

const updates = section(
  "updates",
  { get: getUpdatesSettings, patch: patchUpdatesSettings },
  ["about", "status", "attention", "jobs"],
);
export const useUpdatesSettings = updates.use;
export const useSaveUpdatesSettings = updates.useSave;

const trash = section(
  "trash",
  { get: getTrashSettings, patch: patchTrashSettings },
  ["jobs"],
);
export const useTrashSettings = trash.use;
export const useSaveTrashSettings = trash.useSave;

const defaults = section(
  "version-defaults",
  { get: getVersionDefaults, patch: patchVersionDefaults },
  ["profiles", "profile-details", "stats"],
);
export const useVersionDefaults = defaults.use;
export const useSaveVersionDefaults = defaults.useSave;
export type VersionDefaults = Reply<typeof getVersionDefaults>;

/**
 * "Update from TRaSH": asks for a pass of the `trash` loop and returns at once (202). How it goes is the job's outcome,
 * which `useTrashOutcomeToasts` reports.
 */
export function useUpdateTrash() {
  return useMutation({
    mutationFn: async () => {
      await call(updateTrash);
    },
  });
}
