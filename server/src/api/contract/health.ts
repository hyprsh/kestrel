import { offer } from "./acquire.ts";
import { route } from "./route.ts";
import * as s from "./schema.ts";

const resolution = s.oneOf("hd", "uhd");
const severity = s.oneOf("blocking", "warning");

/** A button on a row. A GET opens that path in the web app; any other method calls the API. */
export const attentionAction = s.object({
  key: s.string(),
  label: s.string(),
  method: s.oneOf("GET", "POST", "PATCH", "DELETE"),
  path: s.string(),
  body: s.nullable(s.record()),
  /** A question to ask first. */
  confirm: s.nullable(s.string()),
});

export const attentionRow = s.object({
  id: s.string(),
  severity,
  /** A growing set: clients draw kinds they do not know from the message and actions. */
  kind: s.string(),
  message: s.string(),
  since: s.instant(),
  count: s.int(),
  subject: s.object({
    title_id: s.nullable(s.int()),
    version_id: s.nullable(s.int()),
    grab_id: s.nullable(s.int()),
    plugin_instance_id: s.nullable(s.int()),
  }),
  actions: s.array(attentionAction),
});

export const attention = s.object({
  /** Counts `rows` only. */
  count: s.int(),
  severity: s.nullable(severity),
  rows: s.array(attentionRow),
  /** The Versions Wanted for over 90 days, most recently Wanted first; `items` holds five at most. */
  long_missing: s.object({
    count: s.int(),
    items: s.array(
      s.object({
        title_id: s.int(),
        version_id: s.int(),
        title: s.string(),
        resolution,
        profile_key: s.string(),
        wanted_since: s.instant(),
        last_failure: s.nullable(s.string()),
        has_poster: s.boolean(),
      }),
    ),
  }),
  /** The Original Offers not dismissed, newest first. */
  originals: s.object({ count: s.int(), items: s.array(offer) }),
});

export const getAttention = route({
  method: "GET",
  path: "/attention",
  operationId: "getAttention",
  summary: "Needs attention",
  response: attention,
});
export const dismissAttention = route({
  method: "POST",
  path: "/attention/:id/dismiss",
  operationId: "dismissAttention",
  summary: "Dismiss a one-off health warning",
  params: s.object({ id: s.string() }),
});

const failingSince = {
  message: s.nullable(s.string()),
  since: s.nullable(s.instant()),
};

export const systemStatus = s.object({
  version: s.string(),
  started_at: s.instant(),
  update: s.nullable(s.object({ version: s.string(), url: s.string() })),
  grabs_paused: s.boolean(),
  download_client: s.object({
    state: s.oneOf("ok", "failing", "none"),
    name: s.nullable(s.string()),
    instance_id: s.nullable(s.int()),
    ...failingSince,
  }),
  indexers: s.array(
    s.object({
      instance_id: s.int(),
      name: s.string(),
      state: s.oneOf("ok", "failing", "disabled"),
      ...failingSince,
      search_used: s.int(),
      search_max: s.nullable(s.int()),
      grab_used: s.nullable(s.int()),
      grab_max: s.nullable(s.int()),
      search_paused_until: s.nullable(s.instant()),
      grabs_paused_until: s.nullable(s.instant()),
      grabs_paused: s.boolean(),
      /** The median answer time of the last day's searches. */
      median_ms: s.nullable(s.int()),
    }),
  ),
  /** The data mount, then every Root folder. One that cannot be read is left out. */
  disks: s.array(
    s.object({
      path: s.string(),
      free_bytes: s.int(),
      total_bytes: s.int(),
      low_free_bytes: s.int(),
      filesystem: s.nullable(s.string()),
    }),
  ),
  /** The metadata providers that have a key and the enabled media servers, each failing while its row shows. */
  services: s.array(
    s.object({
      kind: s.oneOf("metadata_provider", "media_server"),
      name: s.string(),
      state: s.oneOf("ok", "failing"),
      instance_id: s.nullable(s.int()),
      ...failingSince,
      /** Whose key a metadata provider runs on. */
      key: s.nullable(s.oneOf("own", "project")),
    }),
  ),
  database: s.object({
    size_bytes: s.int(),
    backups: s.int(),
    last_backup_at: s.nullable(s.instant()),
    last_backup_bytes: s.nullable(s.int()),
  }),
  clock: s.object({
    state: s.oneOf("in_sync", "drifting", "unknown"),
    offset_seconds: s.nullable(s.int()),
    source: s.nullable(s.string()),
    checked_at: s.nullable(s.instant()),
  }),
  trash: s.object({
    commit: s.string(),
    committed_at: s.instant(),
    checked_at: s.nullable(s.instant()),
    auto_update: s.boolean(),
  }),
});

export const getSystemStatus = route({
  method: "GET",
  path: "/system/status",
  operationId: "getSystemStatus",
  summary: "Every health check (the Health screen)",
  response: systemStatus,
});
