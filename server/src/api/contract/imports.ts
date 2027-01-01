import { route } from "./route.ts";
import * as s from "./schema.ts";

/** Why an Import rejected a Release or left an episode's file alone. The web app has words for each. */
export const rejectionCodes = [
  "invalid",
  // Of an Album: one of its files cannot be read.
  "broken_file",
  // Of an Album Kestrel picked a Release for: its files are others, or none.
  "not_the_album",
  "no_music",
  "resolution",
  "language",
  "not_upgrade",
  "incomplete_archive",
  "unmonitored",
  "unknown_episode",
] as const;
export type RejectionCode = (typeof rejectionCodes)[number];

const cleanupCategory = s.oneOf(
  "junk",
  "samples",
  "orphaned_subtitles",
  "empty_folders",
  "other_language_subtitles",
  "artwork",
  "extras",
  "unmanaged_videos",
);

export const deleteVersionFiles = route({
  method: "DELETE",
  path: "/titles/:id/versions/:resolution/files",
  operationId: "deleteVersionFiles",
  summary: "Delete a Version's files from disk and keep the Version",
  params: s.object({ id: s.int(), resolution: s.oneOf("hd", "uhd") }),
  query: s.object({
    /** Only this season's files of a Series. */
    season: s.optional(s.int({ min: 0 })),
    episode_ids: s.optional(s.array(s.int(), { max: 1000 })),
    /** Also blocklist the Releases the files came from. */
    blocklist: s.optional(s.boolean()),
  }),
  response: s.object({
    files: s.array(
      s.object({
        path: s.string(),
        size: s.int(),
        release_name: s.string(),
        episode_ids: s.array(s.int()),
        blocklisted: s.boolean(),
      }),
    ),
    /** What could not be deleted from disk: it stays the Version's. */
    not_deleted: s.array(
      s.object({
        path: s.string(),
        episode_ids: s.array(s.int()),
        reason: s.string(),
      }),
    ),
  }),
});

export const previewCleanup = route({
  method: "POST",
  path: "/cleanup/preview",
  operationId: "previewCleanup",
  summary: "What Clean up would delete from the Titles’ folders",
  /** Every Title when left out. */
  body: s.optional(
    s.object({ title_ids: s.optional(s.array(s.int(), { max: 100000 })) }),
  ),
  response: s.object({
    preview_id: s.string(),
    categories: s.array(
      s.object({
        key: cleanupCategory,
        default_ticked: s.boolean(),
        count: s.int(),
        size: s.int(),
        files: s.array(
          s.object({ path: s.string(), size: s.int(), title_id: s.int() }),
        ),
      }),
    ),
  }),
});

export const runCleanup = route({
  method: "POST",
  path: "/cleanup/run",
  operationId: "runCleanup",
  summary: "Delete a preview's files in the chosen categories",
  body: s.object({
    preview_id: s.string(),
    categories: s.array(cleanupCategory, { max: 8 }),
    exclude: s.optional(s.array(s.string(), { max: 100000 })),
  }),
  response: s.object({ deleted: s.int(), bytes: s.int(), failed: s.int() }),
  status: 202,
});

export const listFolderChanges = route({
  method: "GET",
  path: "/folder-changes",
  operationId: "listFolderChanges",
  summary:
    "The Title folders that changed after a marker, for a media server to rescan",
  query: s.object({
    marker: s.optional(s.string()),
    limit: s.optional(s.int({ min: 1, max: 1000 })),
  }),
  response: s.object({
    changes: s.array(
      s.object({
        path: s.string(),
        kind: s.oneOf("created", "modified", "deleted"),
        at: s.instant(),
      }),
    ),
    next_marker: s.string(),
    /** The marker is older than the feed reaches: rescan everything. */
    expired: s.boolean(),
    more: s.boolean(),
  }),
});
