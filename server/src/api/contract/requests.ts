// Requests: an ask from outside Kestrel, such as a Silo user, for a Title in HD, UHD or both.
import { route } from "./route.ts";
import * as s from "./schema.ts";

const kind = s.oneOf("movie", "series");
const resolution = s.oneOf("hd", "uhd");
const id = s.object({ id: s.int() });

export const requester = s.object({
  /** The source's own id of who asks. */
  id: s.string(),
  /** Never an email address. */
  name: s.string(),
});

/** The Title as the source names it: by tmdb_id or tvdb_id. */
export const requestTitle = s.object({
  kind,
  tmdb_id: s.optional(s.nullable(s.int())),
  tvdb_id: s.optional(s.nullable(s.int())),
  imdb_id: s.optional(s.nullable(s.string())),
});

export const requestOutcome = s.oneOf("accepted", "rejected");
/** `open` is accepted with something still queued or downloading; `completed` has nothing on its way any more. */
export const requestState = s.oneOf("open", "completed", "rejected");

const resolutionStatus = s.object({
  resolution,
  /** The Version's Profile; null when the Request was rejected first. */
  profile_key: s.nullable(s.string()),
  version_id: s.nullable(s.int()),
  status: s.oneOf("queued", "downloading", "completed", "failed"),
  /** The status in words, such as "Searching" or "Not out yet". */
  status_label: s.string(),
  /** Its download is stuck, or its Import waits for something to be fixed. */
  stalled: s.boolean(),
  download: s.nullable(
    s.object({
      phase: s.string(),
      bytes_total: s.int(),
      bytes_left: s.int(),
      /** Seconds left; null when the download client does not say. */
      eta: s.nullable(s.int()),
    }),
  ),
});

export const request = s.object({
  id: s.int(),
  source: s.string(),
  source_request_id: s.string(),
  requester,
  outcome: requestOutcome,
  /** null when accepted, and for a Request ended by hand. */
  reject_reason: s.nullable(
    s.oneOf("not_on_tvdb", "unknown_title", "no_enabled_profile"),
  ),
  /** null when Kestrel rejected it, and once the Title is gone. One ended by hand keeps it. */
  title_id: s.nullable(s.int()),
  /** null when Kestrel never learnt one. */
  title: s.nullable(s.string()),
  has_poster: s.boolean(),
  /** The Series seasons asked for; empty for the whole Series and for a Movie. */
  seasons: s.array(s.int()),
  created_at: s.instant(),
  resolutions: s.array(resolutionStatus),
});

export const createRequest = route({
  method: "POST",
  path: "/requests",
  operationId: "createRequest",
  summary:
    "Ask for a Title: 201 for a new Request, 200 for one already stored under this source and source_request_id, unless what it asked for has been removed",
  body: s.object({
    /** The asking application's lower-case key, such as "silo". */
    source: s.string(),
    source_request_id: s.string(),
    requester,
    title: requestTitle,
    /** Left out or empty: whatever new Titles get. `profile_key` left out is the default Profile, or with none the first that fits. */
    resolutions: s.optional(
      s.nullable(
        s.array(
          s.object({
            resolution,
            profile_key: s.optional(s.nullable(s.string())),
          }),
          { max: 2 },
        ),
      ),
    ),
    /** For a Title the Request adds; left out takes the kind's first Root folder. */
    root_folder: s.optional(s.nullable(s.string())),
    /** Left out or empty asks for the whole Series. */
    seasons: s.optional(s.nullable(s.array(s.int({ min: 0 }), { max: 200 }))),
    /** Ask for a Series one season at a time. Left out or null takes the source's default. */
    watch_ahead: s.optional(s.nullable(s.boolean())),
  }),
  response: request,
  status: 201,
});

export const listRequests = route({
  method: "GET",
  path: "/requests",
  operationId: "listRequests",
  summary:
    "Requests, newest first, or the named ones. Reading with `id` counts as Silo still asking about the Silo Requests named",
  query: s.object({
    source: s.optional(s.array(s.string())),
    status: s.optional(s.array(requestState)),
    outcome: s.optional(s.array(requestOutcome)),
    /** A requester's id, or name in any case. */
    requester: s.optional(s.array(s.string())),
    title_id: s.optional(s.int()),
    id: s.optional(s.array(s.int(), { max: 100 })),
    limit: s.optional(s.int({ min: 1, max: 500 })),
    cursor: s.optional(s.string()),
  }),
  response: s.object({
    items: s.array(request),
    next_cursor: s.nullable(s.string()),
    /** How many match, across every page. */
    total: s.int(),
  }),
});

export const getRequest = route({
  method: "GET",
  path: "/requests/:id",
  operationId: "getRequest",
  summary: "One Request with where it stands",
  params: id,
  response: request,
});

export const endRequest = route({
  method: "POST",
  path: "/requests/:id/end",
  operationId: "endRequest",
  summary:
    "End an open Request: its Title and Versions stay, and it reads as rejected",
  params: id,
});

const silo = s.object({
  watch_ahead: s.boolean(),
  /** The name of the Silo plugin instance whose play history Watch-ahead reads. */
  instance: s.nullable(s.string()),
  from_config_file: s.boolean(),
});

export const getSiloSettings = route({
  method: "GET",
  path: "/settings/silo",
  operationId: "getSiloSettings",
  summary: "Watch-ahead for Silo",
  response: silo,
});
export const patchSiloSettings = route({
  method: "PATCH",
  path: "/settings/silo",
  operationId: "patchSiloSettings",
  summary: "Change: Watch-ahead for Silo",
  body: s.object({
    watch_ahead: s.optional(s.boolean()),
    instance: s.optional(s.nullable(s.string())),
  }),
  response: silo,
});
