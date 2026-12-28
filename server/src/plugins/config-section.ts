/** The Config File's `plugin_instances`: a list, known by name, with each secret as `<field>_env`. */
import * as s from "../api/contract/schema.ts";
import {
  type ConfigSection,
  configSection,
  secretFrom,
} from "../settings/config-file.ts";
import { type Declared, DeclaredError, type Instances } from "./instances.ts";

const declaredInstance = s.object({
  name: s.string(),
  plugin_id: s.string(),
  enabled: s.optional(s.boolean()),
  priority: s.optional(s.int()),
  config: s.optional(s.record()),
});

export function pluginSection(instances: Instances): ConfigSection {
  return configSection(
    "plugin_instances",
    s.array(declaredInstance),
    (declared, env) => {
      const want = declared.map(
        ({
          name,
          plugin_id: pluginId,
          enabled,
          priority,
          config = {},
        }): Declared => {
          const fields =
            instances.registry.get(pluginId)?.manifest.fields ?? [];
          const secret = (key: string) =>
            fields.some(
              (field) => field.key === key && field.type === "secret",
            );
          const fail = (key: string, what: string) =>
            new Error(
              `plugin_instances ${JSON.stringify(name.trim())}: config.${key}: ${what}`,
            );
          const out: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(config)) {
            const field = key.replace(/_env$/, "");
            if (secret(key))
              throw fail(
                key,
                `a secret is never written in the file: name its environment variable with ${key}_env`,
              );
            if (field !== key && secret(field)) {
              if (typeof value !== "string")
                throw fail(key, "must name an environment variable");
              out[field] = secretFrom(
                env,
                `plugin_instances ${JSON.stringify(name.trim())}: config.${key}`,
                value,
              );
            } else out[key] = value;
          }
          return { name, pluginId, enabled, priority, config: out };
        },
      );
      try {
        instances.declare(want);
      } catch (error) {
        throw error instanceof DeclaredError
          ? new Error(`plugin_instances ${error.message}`)
          : error;
      }
    },
  );
}

/** Tries each enabled declared instance and logs the ones that fail: a service that is down does not stop the start. */
export function testDeclared(instances: Instances): void {
  for (const instance of instances.list()) {
    if (!instance.declared || !instance.enabled) continue;
    const { plugin, connection } = instances.resolve(
      instance.pluginId,
      instance.id,
      undefined,
      false,
    );
    instances.test(plugin, connection, false).catch((error) => {
      console.warn(
        `config file: the plugin instance ${JSON.stringify(instance.name)} failed its connection test: ${error.message}`,
      );
    });
  }
}
