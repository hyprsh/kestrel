// Free up space: what watch history says can be deleted. Nothing is deleted until it is asked for by name, and then it
// waits in the trash.
import { route } from "./route.ts";
import * as s from "./schema.ts";

/** The one Version it is about, while the other stays; null for the whole Movie or season. */
const copy = s.nullable(s.oneOf("hd", "uhd"));

const proposal = s.object({
  title_id: s.int(),
  /** Null for a Movie. */
  season: s.nullable(s.int()),
  copy,
  title: s.string(),
  year: s.nullable(s.int()),
  /** `partly`: started and not finished; for a season, not every episode. For a `copy`, whether any play of it is known. */
  watched: s.oneOf("never", "partly", "all"),
  /** What deleting frees: a file also linked from elsewhere counts nothing. */
  size: s.int(),
  files: s.int(),
  last_played_at: s.nullable(s.instant()),
  /** When the newest of its files came: when Kestrel imported a download, else the date of the file itself, so one that
   * was Adopted does not count from that day. For a whole Movie or season never later
   * than its first play. */
  arrived_at: s.instant(),
  /** A day, such as 2014-11-28: a Movie's first release in cinemas, at home or on TV anywhere, the year's last day when only the year is known or that release came later than the year after; a
   * season's first air date. Null when neither is known. */
  released_on: s.nullable(s.string()),
  /** A whole season after season 1, while every episode of season 1 is on the disk and stays. */
  after_first: s.boolean(),
});

const failed = s.array(s.object({ title: s.string(), reason: s.string() }));

/** A Movie or a season in the trash. */
const trashEntry = s.object({
  id: s.string(),
  title: s.string(),
  year: s.nullable(s.int()),
  season: s.nullable(s.int()),
  copy,
  /** What deleting it for good frees: a file also linked from elsewhere counts nothing. How large the files were while
   * it is not `reachable`. */
  size: s.int(),
  files: s.int(),
  /** False while its disk is away or an Undo died half way: it cannot be deleted and does not expire. */
  reachable: s.boolean(),
  /** When it is deleted for good. */
  expires_at: s.instant(),
});

export const getSpace = route({
  method: "GET",
  path: "/space",
  operationId: "getSpace",
  summary: "What can be deleted to free up space",
  response: s.object({
    /** `no_server`: no Silo to say what was watched. `reading`: its history has not been read in the last day. */
    state: s.oneOf("no_server", "reading", "ready"),
    /** The oldest play known. */
    history_since: s.nullable(s.instant()),
    /** Switched-on media servers whose watch history is not read. */
    unread_servers: s.array(s.string()),
    /** Plays the media server could not tie to a movie or show, so what they watched may look unwatched. */
    unidentified_plays: s.int(),
    /** Whether Watch-ahead is on, which brings back what was deleted as `all_but_first`. */
    watch_ahead: s.boolean(),
    /** What is large and long unwatched first. Empty unless `ready`. */
    proposals: s.array(proposal),
    /** What was deleted and can still be put back, what goes first on top. It takes up its space until it is gone. */
    trash: s.array(trashEntry),
    /** What deleting all of the trash that is `reachable` frees. */
    trash_size: s.int(),
    kept: s.array(
      s.object({
        title_id: s.int(),
        title: s.string(),
        year: s.nullable(s.int()),
      }),
    ),
  }),
});

export const setKeep = route({
  method: "PUT",
  path: "/titles/:id/keep",
  operationId: "setKeep",
  summary: "Keep a Title: never suggest it for deleting",
  params: s.object({ id: s.int() }),
  body: s.object({ keep: s.boolean() }),
});

export const freeSpace = route({
  method: "POST",
  path: "/space/delete",
  operationId: "freeSpace",
  summary: "Move suggested files to the trash and stop monitoring them",
  body: s.object({
    items: s.array(
      s.object({
        title_id: s.int(),
        season: s.nullable(s.int({ min: 1 })),
        /** As it was suggested. Left out, the whole Movie or season. */
        copy: s.optional(copy),
      }),
      { max: 10000 },
    ),
    /** Deletes only seasons that are still `after_first`. While Watch-ahead is on, it brings them back one at a time as
     * somebody watches the season before. */
    all_but_first: s.optional(s.boolean()),
  }),
  response: s.object({
    deleted: s.int(),
    /** What is freed once they are deleted for good. */
    bytes: s.int(),
    /** What was left, in whole or in part, and why. */
    failed,
  }),
});

export const undoTrash = route({
  method: "POST",
  path: "/space/trash/:id/undo",
  operationId: "undoTrash",
  summary: "Put a Movie or season back from the trash",
  params: s.object({ id: s.string() }),
  response: s.object({
    /** Files somebody took out of the trash, which could not be put back. */
    missing: s.array(s.string()),
    /** Files on the disk again but not in the Library: their episode is gone and its place is another's. */
    unlisted: s.array(s.string()),
  }),
});

export const deleteTrash = route({
  method: "POST",
  path: "/space/trash/delete",
  operationId: "deleteTrash",
  summary: "Delete what is in the trash for good",
  body: s.object({ ids: s.array(s.string(), { max: 10000 }) }),
  response: s.object({ deleted: s.int(), bytes: s.int(), failed }),
});
