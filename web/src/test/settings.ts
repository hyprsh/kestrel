// The settings sections as a fresh household has them, served statefully: a PATCH changes what the next GET answers.
import {
  display,
  languageRegion,
  metadata,
  pauseGrabs,
  rootFolders,
  youtube,
} from "@contract/settings.ts";
import { getTrashSettings, patchTrashSettings } from "@contract/trash.ts";
import { getUpdatesSettings, patchUpdatesSettings } from "@contract/updates.ts";
import type { Reply } from "@contract/route.ts";
import { displayDefaults, noDisplayDeclared } from "./display";
import { on } from "./v2";

export type SettingsDocuments = {
  "language-region": Reply<typeof languageRegion.get>;
  "root-folders": Reply<typeof rootFolders.get>;
  display: Reply<typeof display.get>;
  metadata: Reply<typeof metadata.get>;
  youtube: Reply<typeof youtube.get>;
  "pause-grabs": Reply<typeof pauseGrabs.get>;
  updates: Reply<typeof getUpdatesSettings>;
  trash: Reply<typeof getTrashSettings>;
};

export const settingsDefaults = (): SettingsDocuments => ({
  "language-region": {
    primary_language: "en",
    release_date_country: "US",
    from_config_file: false,
  },
  "root-folders": {
    movies: ["/data/media/movies"],
    series: ["/data/media/tv"],
    music: [],
    from_config_file: false,
  },
  display: { ...displayDefaults, from_config_file: noDisplayDeclared },
  metadata: { tmdb_api_key_set: false, tvdb_api_key_set: false },
  youtube: { state: "none", accepted_at: null },
  "pause-grabs": { paused: false, from_config_file: false },
  updates: { check_github_updates: true, from_config_file: false },
  trash: {
    auto_update: true,
    commit: "abc1234def",
    committed_at: "2026-10-01T08:00:00Z",
    checked_at: null,
  },
});

/** Each PATCH as it came: the section's name and the body. */
export type Patched = [
  section: keyof SettingsDocuments,
  body: Record<string, unknown>,
][];
type OnPatch = (
  section: keyof SettingsDocuments,
  body: Record<string, unknown>,
) => void;

/**
 * The handlers of every section, over `documents`. `onPatch` hears what was sent. The default handlers
 * outlive a test, so they do not `keep` a change. A section's patch is applied as the
 * server merges it: field by field, and `upcoming_filters` key by key.
 */
export function settingsHandlers(
  documents: SettingsDocuments = settingsDefaults(),
  onPatch: OnPatch = () => {},
  { keep = true } = {},
) {
  const sections = {
    "language-region": languageRegion,
    "root-folders": rootFolders,
    display,
    metadata,
    youtube,
    "pause-grabs": pauseGrabs,
    updates: { get: getUpdatesSettings, patch: patchUpdatesSettings },
    trash: { get: getTrashSettings, patch: patchTrashSettings },
  };
  return (Object.keys(sections) as (keyof SettingsDocuments)[]).flatMap(
    (name) => {
      const routes = sections[name];
      const document = () => documents[name] as Record<string, unknown>;
      return [
        on(routes.get as typeof rootFolders.get, ({ response }) =>
          response(200).json(document() as never),
        ),
        on(
          routes.patch as typeof rootFolders.patch,
          async ({ request, response }) => {
            const patch = (await request.json()) as Record<string, unknown>;
            onPatch(name, patch);
            const {
              upcoming_filters,
              tmdb_api_key,
              tvdb_api_key,
              cookies,
              ...rest
            } = patch;
            const next: Record<string, unknown> = { ...document(), ...rest };
            if (upcoming_filters)
              next.upcoming_filters = {
                ...(next.upcoming_filters as object),
                ...(upcoming_filters as object),
              };
            if (tmdb_api_key !== undefined)
              next.tmdb_api_key_set = tmdb_api_key !== "";
            if (tvdb_api_key !== undefined)
              next.tvdb_api_key_set = tvdb_api_key !== "";
            if (cookies !== undefined) {
              next.state = cookies === "" ? "none" : "new";
              next.accepted_at = null;
            }
            if (keep) documents[name] = next as never;
            return response(200).json(next as never);
          },
        ),
      ];
    },
  );
}
