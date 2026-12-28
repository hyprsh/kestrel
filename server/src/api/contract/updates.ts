import { route } from "./route.ts";
import * as s from "./schema.ts";

export const updatesSettings = s.object({
  /** Ask GitHub daily for a newer release and security fixes. Off also stops the daily TRaSH check. */
  check_github_updates: s.boolean(),
  from_config_file: s.boolean(),
});

export const getUpdatesSettings = route({
  method: "GET",
  path: "/settings/updates",
  operationId: "getUpdatesSettings",
  summary: "The update check",
  response: updatesSettings,
});
export const patchUpdatesSettings = route({
  method: "PATCH",
  path: "/settings/updates",
  operationId: "patchUpdatesSettings",
  summary: "Switch the update check",
  body: s.object({ check_github_updates: s.optional(s.boolean()) }),
  response: updatesSettings,
});

export const about = s.object({
  version: s.string(),
  commit: s.string(),
  license: s.string(),
  /** The TRaSH Guides commit scoring Releases now. */
  trash_commit: s.string(),
  check_github_updates: s.boolean(),
  checked_at: s.nullable(s.instant()),
  update: s.nullable(s.object({ version: s.string(), url: s.string() })),
});

export const getAbout = route({
  method: "GET",
  path: "/about",
  operationId: "getAbout",
  summary: "About Kestrel",
  response: about,
});
export const getNotices = route({
  method: "GET",
  path: "/about/notices",
  operationId: "getNotices",
  summary: "The third-party licences and attributions",
  response: s.object({ markdown: s.string() }),
});
