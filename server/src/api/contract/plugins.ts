import { route } from "./route.ts";
import * as s from "./schema.ts";

export const pluginOption = s.object({ value: s.string(), label: s.string() });

export const pluginField = s.object({
  key: s.string(),
  label: s.string(),
  type: s.oneOf("text", "url", "secret", "int", "bool", "select"),
  required: s.boolean(),
  /** The value used when the field is absent, or null. */
  default: s.unknown(),
  help: s.string(),
  /** The choices of a `select` field. */
  options: s.array(pluginOption),
  /** The choices come from the options route once the connection works; until then the field is free text. */
  live: s.boolean(),
});

export const pluginManifest = s.object({
  id: s.string(),
  name: s.string(),
  contract: s.string(),
  version: s.string(),
  /** Contract-specific facts, e.g. `{ protocols: ['usenet'] }`. */
  capabilities: s.record(),
  fields: s.array(pluginField),
});

export const pluginInstance = s.object({
  id: s.int(),
  contract: s.string(),
  plugin_id: s.string(),
  name: s.string(),
  enabled: s.boolean(),
  priority: s.int(),
  /** Every non-secret field of the manifest, null for none. */
  config: s.record(),
  /** The secret fields that have a value. The values are never returned. */
  secrets_set: s.array(s.string()),
  /** The Config File declares it, so it can't be changed or removed here. */
  from_config_file: s.boolean(),
  /** The Config File sets `enabled`; while false, a declared instance's `enabled` is still changed here. */
  enabled_declared: s.boolean(),
  /** The latest check, or call Kestrel made for its own work. */
  last_check: s.nullable(
    s.object({
      at: s.instant(),
      ok: s.boolean(),
      /** `auth`, `unavailable`, `rate_limited`, `invalid` or `not_found`; clients tolerate new values. */
      code: s.nullable(s.string()),
      message: s.nullable(s.string()),
      /** How long the latest test took. */
      latency_ms: s.nullable(s.int()),
    }),
  ),
});

export const pluginTestResult = s.object({
  ok: s.boolean(),
  code: s.nullable(s.string()),
  message: s.string(),
  version: s.nullable(s.string()),
  latency_ms: s.int(),
});

export const downloadsStatus = s.object({
  /** The enabled download client, asked now; null without one. */
  download_client: s.nullable(
    s.object({
      instance_id: s.int(),
      name: s.string(),
      state: s.oneOf("ok", "failing"),
      message: s.nullable(s.string()),
      version: s.nullable(s.string()),
      checked_at: s.instant(),
      downloading: s.nullable(s.int()),
      queued: s.nullable(s.int()),
      free_bytes: s.nullable(s.int()),
      bytes_per_second: s.nullable(s.int()),
    }),
  ),
  /** One per indexer instance, with the Grabs made from it in the last 30 days. */
  indexers: s.array(s.object({ instance_id: s.int(), grabs_30d: s.int() })),
});

/** Plugin settings by manifest field key. Secrets are write-only; in a patch, null clears a field. */
const config = s.record();
const id = s.object({ id: s.int() });

export const listPlugins = route({
  method: "GET",
  path: "/plugins",
  operationId: "listPlugins",
  summary: "The built-in plugins and their config schemas",
  response: s.object({
    items: s.array(pluginManifest),
    next_cursor: s.nullable(s.string()),
  }),
});

export const listPluginOptions = route({
  method: "POST",
  path: "/plugins/:plugin_id/options/:field",
  operationId: "listPluginOptions",
  summary: "Live choices for a config field, from the form as it stands",
  params: s.object({ plugin_id: s.string(), field: s.string() }),
  body: s.object({ config, instance_id: s.optional(s.nullable(s.int())) }),
  response: s.object({ items: s.array(pluginOption) }),
});

export const listPluginInstances = route({
  method: "GET",
  path: "/plugin-instances",
  operationId: "listPluginInstances",
  summary: "Configured plugin instances",
  response: s.object({
    items: s.array(pluginInstance),
    next_cursor: s.nullable(s.string()),
  }),
});

export const createPluginInstance = route({
  method: "POST",
  path: "/plugin-instances",
  operationId: "createPluginInstance",
  summary: "Configure a plugin instance",
  body: s.object({
    plugin_id: s.string(),
    name: s.string(),
    enabled: s.optional(s.boolean()),
    priority: s.optional(s.int()),
    config,
  }),
  response: pluginInstance,
  status: 201,
});

export const testPluginConfig = route({
  method: "POST",
  path: "/plugin-instances/test",
  operationId: "testPluginConfig",
  summary: "Test an unsaved plugin config; a failing test is still 200",
  body: s.object({ plugin_id: s.string(), config }),
  response: pluginTestResult,
});

export const getPluginInstance = route({
  method: "GET",
  path: "/plugin-instances/:id",
  operationId: "getPluginInstance",
  summary: "One plugin instance",
  params: id,
  response: pluginInstance,
});

export const updatePluginInstance = route({
  method: "PATCH",
  path: "/plugin-instances/:id",
  operationId: "updatePluginInstance",
  summary: "Change a plugin instance; `config` merges key by key",
  params: id,
  body: s.object({
    name: s.optional(s.string()),
    enabled: s.optional(s.boolean()),
    priority: s.optional(s.int()),
    config: s.optional(config),
  }),
  response: pluginInstance,
});

export const deletePluginInstance = route({
  method: "DELETE",
  path: "/plugin-instances/:id",
  operationId: "deletePluginInstance",
  summary: "Remove a plugin instance",
  params: id,
});

export const testPluginInstance = route({
  method: "POST",
  path: "/plugin-instances/:id/test",
  operationId: "testPluginInstance",
  summary: "Test a saved plugin instance, with optional unsaved edits over it",
  params: id,
  body: s.optional(s.object({ config: s.optional(config) })),
  response: pluginTestResult,
});

export const getDownloads = route({
  method: "GET",
  path: "/downloads",
  operationId: "getDownloads",
  summary: "The download client's live status and each indexer's Grabs",
  response: downloadsStatus,
});
