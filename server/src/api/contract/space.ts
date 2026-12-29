// Free up space: what watch history says can be deleted. Nothing is deleted until it is asked for by name.
import { route } from "./route.ts";
import * as s from "./schema.ts";

const rules = s.object({
  /** A Movie nobody has played for 180 days since it arrived. */
  never_played: s.boolean(),
  /** A Movie, or a fully watched season, nobody has played for 365 days. */
  not_played_lately: s.boolean(),
});

const proposal = s.object({
  title_id: s.int(),
  /** Null for a Movie. */
  season: s.nullable(s.int()),
  title: s.string(),
  year: s.nullable(s.int()),
  rule: s.oneOf("never_played", "not_played_lately"),
  /** What deleting frees: a file also linked from elsewhere counts nothing. */
  size: s.int(),
  files: s.int(),
  last_played_at: s.nullable(s.instant()),
  arrived_at: s.instant(),
});

export const getSpace = route({
  method: "GET",
  path: "/space",
  operationId: "getSpace",
  summary: "What can be deleted to free up space",
  response: s.object({
    /** `no_server`: no Silo to say what was watched. `reading`: its history has not been read in the last day. */
    state: s.oneOf("no_server", "reading", "ready"),
    rules,
    /** The oldest play known. */
    history_since: s.nullable(s.instant()),
    /** Switched-on media servers whose watch history is not read. */
    unread_servers: s.array(s.string()),
    /** Plays the media server could not tie to a movie or show, so what they watched may look unwatched. */
    unidentified_plays: s.int(),
    /** Largest first. Empty unless `ready`. */
    proposals: s.array(proposal),
    kept: s.array(
      s.object({
        title_id: s.int(),
        title: s.string(),
        year: s.nullable(s.int()),
      }),
    ),
  }),
});

export const setSpaceRules = route({
  method: "PATCH",
  path: "/space/rules",
  operationId: "setSpaceRules",
  summary: "Switch a rule of Free up space on or off",
  body: s.object({
    never_played: s.optional(s.boolean()),
    not_played_lately: s.optional(s.boolean()),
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
  summary: "Delete suggested files and stop monitoring them",
  body: s.object({
    items: s.array(
      s.object({ title_id: s.int(), season: s.nullable(s.int({ min: 1 })) }),
      { max: 10000 },
    ),
  }),
  response: s.object({
    deleted: s.int(),
    bytes: s.int(),
    /** What was left, in whole or in part, and why. */
    failed: s.array(s.object({ title: s.string(), reason: s.string() })),
  }),
});
