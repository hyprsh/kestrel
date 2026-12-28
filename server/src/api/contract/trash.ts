import { route } from "./route.ts";
import * as s from "./schema.ts";

export const trashSettings = s.object({
  /** Check TRaSH daily and take its newest Custom Formats and profiles. */
  auto_update: s.boolean(),
  /** The TRaSH Guides commit scoring Releases now. */
  commit: s.string(),
  committed_at: s.instant(),
  checked_at: s.nullable(s.instant()),
});

export const getTrashSettings = route({
  method: "GET",
  path: "/settings/trash",
  operationId: "getTrashSettings",
  summary: "The TRaSH data in use",
  response: trashSettings,
});
export const patchTrashSettings = route({
  method: "PATCH",
  path: "/settings/trash",
  operationId: "patchTrashSettings",
  summary: "Switch the daily TRaSH check",
  body: s.object({ auto_update: s.optional(s.boolean()) }),
  response: trashSettings,
});
export const updateTrash = route({
  method: "POST",
  path: "/trash/update",
  operationId: "updateTrash",
  summary: "Update from TRaSH",
  status: 202,
});
