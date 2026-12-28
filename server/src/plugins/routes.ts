import * as contract from "../api/contract/plugins.ts";
import type { Infer } from "../api/contract/schema.ts";
import { invalidFields, Problem } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import { iso } from "../api/system.ts";
import { callTimeoutMs, type Instance, type Instances } from "./instances.ts";
import { asPluginError, type Manifest, PluginError } from "./plugin.ts";

const manifestOf = (m: Manifest): Infer<typeof contract.pluginManifest> => ({
  id: m.id,
  name: m.name,
  contract: m.contract,
  version: m.version,
  capabilities: m.capabilities ?? {},
  fields: m.fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type,
    required: f.required ?? false,
    default: f.default ?? null,
    help: f.help ?? "",
    options: f.options ?? [],
    live: f.live ?? false,
  })),
});

export function pluginHandlers(instances: Instances): Handler[] {
  function view(instance: Instance): Infer<typeof contract.pluginInstance> {
    const { config, secretsSet } = instances.publicConfig(instance);
    const check = instance.lastCheck;
    return {
      id: instance.id,
      contract: instance.contract,
      plugin_id: instance.pluginId,
      name: instance.name,
      enabled: instance.enabled,
      priority: instance.priority,
      config,
      secrets_set: secretsSet,
      from_config_file: instance.declared,
      enabled_declared: instances.enabledByFile(instance),
      last_check: check && {
        at: iso(check.at),
        ok: check.ok,
        code: check.code || null,
        message: check.message || null,
        latency_ms: check.latencyMs || null,
      },
    };
  }

  // A failing test is a result, not an HTTP error.
  async function runTest(
    pluginId: string,
    instanceId: number | null,
    edits?: Record<string, unknown>,
  ): Promise<Infer<typeof contract.pluginTestResult>> {
    const { plugin, connection } = instances.resolve(
      pluginId,
      instanceId,
      edits,
      true,
    );
    // A test of the saved connection is a check of it; one of edits is of the form.
    const check = instanceId !== null && !Object.keys(edits ?? {}).length;
    const began = performance.now();
    const latency = () => Math.max(1, Math.round(performance.now() - began));
    try {
      const result = await instances.test(plugin, connection, check);
      return {
        ok: true,
        code: null,
        message: result.message,
        version: result.version ?? null,
        latency_ms: latency(),
      };
    } catch (error) {
      const e = asPluginError(error);
      return {
        ok: false,
        code: e.code,
        message: e.message,
        version: null,
        latency_ms: latency(),
      };
    }
  }

  return [
    handle(contract.listPlugins, () => ({
      items: instances.registry.manifests().map(manifestOf),
      next_cursor: null,
    })),
    handle(contract.listPluginOptions, async ({ params, body }) => {
      const { plugin, connection } = instances.resolve(
        params.plugin_id,
        body.instance_id ?? null,
        body.config,
        false,
      );
      const signal = AbortSignal.timeout(callTimeoutMs);
      try {
        if (!plugin.listOptions)
          throw new PluginError(
            "invalid",
            `no live options for "${params.field}"`,
          );
        return {
          items: await plugin.listOptions(connection, params.field, signal),
        };
      } catch (error) {
        const e = signal.aborted
          ? new PluginError("unavailable", "the plugin did not answer in time")
          : asPluginError(error);
        if (e.code === "invalid")
          throw invalidFields([
            { field: "field", code: "invalid", message: e.message },
          ]);
        throw new Problem(502, "upstream_unavailable", e.message, {
          retryAfter: e.retryAfterMs / 1000,
        });
      }
    }),
    handle(contract.listPluginInstances, () => ({
      items: instances.list().map(view),
      next_cursor: null,
    })),
    handle(contract.createPluginInstance, ({ body }) =>
      view(instances.create({ ...body, pluginId: body.plugin_id })),
    ),
    handle(contract.testPluginConfig, ({ body }) =>
      runTest(body.plugin_id, null, body.config),
    ),
    handle(contract.getPluginInstance, ({ params }) =>
      view(instances.get(params.id)),
    ),
    handle(contract.updatePluginInstance, ({ params, body }) =>
      view(instances.update(params.id, body)),
    ),
    handle(contract.deletePluginInstance, ({ params }) =>
      instances.delete(params.id),
    ),
    handle(contract.testPluginInstance, ({ params, body }) => {
      const instance = instances.get(params.id);
      return runTest(instance.pluginId, instance.id, body?.config);
    }),
  ];
}
