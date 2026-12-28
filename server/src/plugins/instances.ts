/**
 * The configured instances of every contract, and the rules the contracts share: the config matches the plugin's
 * manifest, secrets never leave through `publicConfig`, and a contract's cap on enabled instances holds. It knows
 * nothing of any particular contract.
 */
import {
  conflict,
  type FieldError,
  invalidFields,
  notFound,
} from "../api/problem.ts";
import type { Store } from "../db/store.ts";
import {
  asPluginError,
  checkConfig,
  type Connection,
  type ContractId,
  type Manifest,
  maxEnabled,
  type Plugin,
  PluginError,
  type TestResult,
  withDefaults,
} from "./plugin.ts";
import type { Registry } from "./registry.ts";

/** Bounds one live call into a plugin: a test, or a dropdown's values. */
export const callTimeoutMs = 30_000;

/** The latest periodic check, test from Settings or call the app made for its own work. */
export interface Check {
  at: number;
  ok: boolean;
  /** Both empty when `ok`. */
  code: string;
  message: string;
  /** How long the latest test took; 0 until one succeeded. */
  latencyMs: number;
}

export interface Instance {
  id: number;
  contract: ContractId;
  pluginId: string;
  name: string;
  enabled: boolean;
  priority: number;
  /** Every field, secrets included: for plugins. Clients get `publicConfig`. */
  config: Record<string, unknown>;
  /** The Config File declares it. */
  declared: boolean;
  lastCheck: Check | null;
}

export interface NewInstance {
  pluginId: string;
  name: string;
  enabled?: boolean;
  priority?: number;
  config: Record<string, unknown>;
}

/** `config` merges key by key: a value sets the key, null clears it, an absent key stays. */
export interface Patch {
  name?: string;
  enabled?: boolean;
  priority?: number;
  config?: Record<string, unknown>;
}

/**
 * One instance as the Config File declares it, its secrets resolved. An absent `enabled` keeps what is stored, and a
 * new instance starts enabled.
 */
export type Declared = NewInstance;

/** A declared instance the store or the plugins reject. */
export class DeclaredError extends Error {
  override name = "DeclaredError";
  constructor(
    readonly instance: string,
    readonly field: string,
    readonly detail: string,
  ) {
    super(`${JSON.stringify(instance)}: ${field}: ${detail}`);
  }
}

interface Row {
  id: number;
  contract: ContractId;
  plugin_id: string;
  name: string;
  enabled: number;
  priority: number;
  declared: number;
  config: string;
  checked_at: number | null;
  check_ok: number | null;
  check_code: string | null;
  check_message: string | null;
  check_latency_ms: number | null;
}

const fromRow = (row: Row): Instance => ({
  id: row.id,
  contract: row.contract,
  pluginId: row.plugin_id,
  name: row.name,
  enabled: row.enabled === 1,
  priority: row.priority,
  config: JSON.parse(row.config),
  declared: row.declared === 1,
  lastCheck:
    row.checked_at === null
      ? null
      : {
          at: row.checked_at,
          ok: row.check_ok === 1,
          code: row.check_code ?? "",
          message: row.check_message ?? "",
          latencyMs: row.check_latency_ms ?? 0,
        },
});

export const connectionOf = (instance: Instance): Connection => ({
  id: instance.id,
  config: instance.config,
});

const invalid = (field: string, code: string, message: string) =>
  invalidFields([{ field, code, message }]);
const configProblems = (
  manifest: Manifest,
  config: Record<string, unknown>,
): FieldError[] =>
  checkConfig(manifest, config).map((p) => ({
    ...p,
    field: `config.${p.field}`,
  }));
const dropNulls = (config: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(config).filter(([, v]) => v !== null && v !== undefined),
  );

function mergeConfig(
  base: Record<string, unknown>,
  patch: Record<string, unknown> = {},
): Record<string, unknown> {
  const out = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else out[key] = value;
  }
  return out;
}

export function createInstances(
  { db }: Store,
  registry: Registry,
  now: () => number = Date.now,
) {
  // The declared instances whose `enabled` the file sets, which the UI then can't change.
  let enabledByFile = new Set<number>();

  const select = (where: string, ...args: (string | number)[]) =>
    db
      .query<Row, (string | number)[]>(
        `SELECT * FROM plugin_instances ${where}`,
      )
      .all(...args)
      .map(fromRow);

  /** Every instance, ordered by contract, priority and id. */
  const list = () => select("ORDER BY contract, priority, id");

  const find = (id: number): Instance | null =>
    select("WHERE id = ?", id)[0] ?? null;

  function get(id: number): Instance {
    const found = find(id);
    if (!found) throw notFound("no such plugin instance");
    return found;
  }

  function insert(i: Omit<Instance, "id" | "lastCheck">): number {
    const { lastInsertRowid } = db
      .query(
        "INSERT INTO plugin_instances (contract, plugin_id, name, enabled, priority, config, declared) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        i.contract,
        i.pluginId,
        i.name,
        i.enabled,
        i.priority,
        JSON.stringify(i.config),
        i.declared,
      );
    return Number(lastInsertRowid);
  }

  const save = (i: Instance) =>
    db
      .query(
        "UPDATE plugin_instances SET name = ?, enabled = ?, priority = ?, config = ?, declared = ? WHERE id = ?",
      )
      .run(
        i.name,
        i.enabled,
        i.priority,
        JSON.stringify(i.config),
        i.declared,
        i.id,
      );

  function checkCap(contract: ContractId, selfId: number): void {
    const cap = maxEnabled[contract];
    if (!cap) return;
    const others = select(
      "WHERE contract = ? AND enabled = 1 AND id <> ?",
      contract,
      selfId,
    ).length;
    if (others >= cap)
      throw invalid(
        "enabled",
        "conflict",
        `only ${cap} ${contract} instance can be enabled at a time: disable the other first`,
      );
  }

  const listeners = new Set<
    (instance: Instance, error?: PluginError, tested?: boolean) => void
  >();

  // A latency of 0 (a call that measured none) keeps the one from the last test.
  function recordCheck(
    id: number,
    at: number,
    error?: unknown,
    latencyMs = 0,
  ): void {
    const failure = error === undefined ? null : asPluginError(error);
    db.query(
      `UPDATE plugin_instances SET checked_at = ?, check_ok = ?, check_code = ?, check_message = ?,
       check_latency_ms = coalesce(nullif(?, 0), check_latency_ms) WHERE id = ?`,
    ).run(
      at,
      !failure,
      failure?.code ?? null,
      failure?.message ?? null,
      latencyMs,
      id,
    );
  }

  /** Records a call to an instance as its last check. A check that cannot be stored is not worth failing the call. */
  function observe(
    id: number,
    error?: unknown,
    latencyMs = 0,
    tested = false,
  ): void {
    try {
      recordCheck(id, now(), error, latencyMs);
      const instance = find(id);
      if (instance)
        for (const listener of listeners)
          listener(
            instance,
            error === undefined ? undefined : asPluginError(error),
            tested,
          );
    } catch (thrown) {
      console.warn(
        `recording a check of plugin instance ${id} failed:`,
        thrown,
      );
    }
  }

  // Refuses a name the Config File declares: an instance created or renamed here can't take it.
  function refuseDeclaredName(name: string): void {
    if (select("WHERE declared = 1 AND name = ?", name.trim()).length) {
      throw conflict(
        `the plugin instance name ${JSON.stringify(name.trim())} is declared in the Config File: choose another name`,
      );
    }
  }

  const declaredConflict = (i: Instance) =>
    conflict(
      `the plugin instance ${JSON.stringify(i.name)} is declared in the Config File: change it there and restart Kestrel`,
    );

  // What declare() does: the instances to delete, and each declared one with the stored row it becomes, if any.
  function plan(want: Declared[]) {
    const stored = list();
    const kept = new Set<number>();
    const names = want.map((w) => w.name.trim());
    const twice = names.find((name, i) => names.indexOf(name) !== i);
    if (twice !== undefined)
      throw new DeclaredError(
        twice,
        "name",
        "is declared twice: an instance is known by its name",
      );
    const steps = want.map((w) => {
      const name = w.name.trim();
      const reject = (field: string, detail: string) =>
        new DeclaredError(name, field, detail);
      const plugin = registry.get(w.pluginId);
      if (!plugin) throw reject("plugin_id", "no such plugin");
      const { manifest } = plugin;
      if (!name) throw reject("name", "Name is required");
      const config = withDefaults(manifest, dropNulls(w.config));
      const problem = configProblems(manifest, config)[0];
      if (problem) throw reject(problem.field, problem.message);

      const free = stored.filter((s) => s.name === name && !kept.has(s.id));
      let current = free.find((s) => s.declared && s.pluginId === manifest.id);
      const fromUi = free.filter((s) => !s.declared);
      if (!current && fromUi.length) {
        if (fromUi.length > 1)
          throw reject(
            "name",
            `${fromUi.length} instances created in the UI have this name: rename or delete all but one so it can be taken over`,
          );
        if (fromUi[0]!.pluginId !== manifest.id)
          throw reject(
            "plugin_id",
            `an instance created in the UI has this name but is a ${fromUi[0]!.pluginId} instance: rename or delete it`,
          );
        current = fromUi[0];
      }
      if (current) kept.add(current.id);
      const instance = {
        id: current?.id ?? 0,
        contract: manifest.contract,
        pluginId: manifest.id,
        name,
        enabled: w.enabled ?? current?.enabled ?? true,
        priority: w.priority ?? 0,
        config,
        declared: true,
        lastCheck: current?.lastCheck ?? null,
      };
      return { instance, current, setsEnabled: w.enabled !== undefined };
    });

    // Each contract's cap, with the declared instances and the enabled ones the UI keeps.
    for (const { instance } of steps) {
      const cap = maxEnabled[instance.contract];
      if (!cap || !instance.enabled) continue;
      const declared = steps
        .filter(
          (s) =>
            s.instance.contract === instance.contract && s.instance.enabled,
        )
        .map(
          (s) =>
            `${JSON.stringify(s.instance.name)} (${s.setsEnabled ? "by the file" : "in the UI, as the file leaves its enabled out"})`,
        );
      const fromUi = stored
        .filter(
          (s) =>
            s.contract === instance.contract &&
            s.enabled &&
            !s.declared &&
            !kept.has(s.id),
        )
        .map((s) => JSON.stringify(s.name));
      const only = `only ${cap} ${instance.contract} instance can be enabled at a time`;
      if (declared.length > cap)
        throw new DeclaredError(
          instance.name,
          "enabled",
          `${only}, and these declared ones are enabled: ${declared.join(", ")}`,
        );
      if (declared.length + fromUi.length > cap) {
        throw new DeclaredError(
          instance.name,
          "enabled",
          `${only}, and ${fromUi.join(", ")}, created in the UI, is enabled: disable it in the UI or declare this instance disabled`,
        );
      }
    }
    return {
      deletes: stored.filter((s) => s.declared && !kept.has(s.id)),
      steps,
    };
  }

  const remove = (id: number) =>
    db.query("DELETE FROM plugin_instances WHERE id = ?").run(id);

  return {
    registry,
    list,
    find,
    get,
    observe,
    /** Hears how every call recorded with `observe` went: tests, searches and the download client's calls. */
    onCheck: (
      listener: (
        instance: Instance,
        error?: PluginError,
        tested?: boolean,
      ) => void,
    ) => void listeners.add(listener),
    recordCheck,
    refuseDeclaredName,

    /** The enabled instances of a contract by priority, the way a host picks which to call. */
    enabled: (contract: ContractId) =>
      select(
        "WHERE contract = ? AND enabled = 1 ORDER BY priority, id",
        contract,
      ),

    enabledByFile: (instance: Instance) =>
      instance.declared && enabledByFile.has(instance.id),

    create(input: NewInstance): Instance {
      const plugin = registry.get(input.pluginId);
      if (!plugin) throw invalid("plugin_id", "invalid", "no such plugin");
      const { manifest } = plugin;
      refuseDeclaredName(input.name);
      const name = input.name.trim();
      const config = withDefaults(manifest, dropNulls(input.config));
      const problems = [
        ...(name
          ? []
          : [{ field: "name", code: "required", message: "Name is required" }]),
        ...configProblems(manifest, config),
      ];
      if (problems.length) throw invalidFields(problems);
      const instance = {
        contract: manifest.contract,
        pluginId: manifest.id,
        name,
        enabled: input.enabled ?? true,
        priority: input.priority ?? 0,
        config,
        declared: false,
      };
      return db
        .transaction(() => {
          if (instance.enabled) checkCap(instance.contract, 0);
          return get(insert(instance));
        })
        .immediate();
    },

    update(id: number, patch: Patch): Instance {
      return db
        .transaction(() => {
          const current = get(id);
          // A declared instance changes in the file, except an `enabled` the file leaves out.
          const onlyEnabled =
            patch.enabled !== undefined &&
            patch.name === undefined &&
            patch.priority === undefined &&
            patch.config === undefined;
          if (current.declared && !(onlyEnabled && !enabledByFile.has(id)))
            throw declaredConflict(current);
          if (patch.name !== undefined && !current.declared)
            refuseDeclaredName(patch.name);
          const plugin = registry.get(current.pluginId);
          if (!plugin)
            throw invalid(
              "plugin_id",
              "invalid",
              "this instance's plugin is no longer built in",
            );
          const next: Instance = {
            ...current,
            name: patch.name?.trim() ?? current.name,
            enabled: patch.enabled ?? current.enabled,
            priority: patch.priority ?? current.priority,
            config: withDefaults(
              plugin.manifest,
              mergeConfig(current.config, patch.config),
            ),
          };
          const problems = [
            ...(next.name
              ? []
              : [
                  {
                    field: "name",
                    code: "required",
                    message: "Name is required",
                  },
                ]),
            ...configProblems(plugin.manifest, next.config),
          ];
          if (problems.length) throw invalidFields(problems);
          if (next.enabled && !current.enabled) checkCap(next.contract, id);
          save(next);
          return next;
        })
        .immediate();
    },

    delete(id: number): void {
      const current = get(id);
      if (current.declared) throw declaredConflict(current);
      remove(id);
    },

    /**
     * The plugin and connection for a test or listOptions call on a form that may be unsaved: the stored config of
     * `instanceId` with `patch` merged over it and defaults filled in. `validate` also checks it against the manifest,
     * which a test wants and a live dropdown, called mid-edit, does not.
     */
    resolve(
      pluginId: string,
      instanceId: number | null,
      patch: Record<string, unknown> | undefined,
      validate: boolean,
    ): { plugin: Plugin; connection: Connection } {
      const plugin = registry.get(pluginId);
      if (!plugin) throw invalid("plugin_id", "invalid", "no such plugin");
      let base: Record<string, unknown> = {};
      if (instanceId !== null) {
        const instance = find(instanceId);
        if (!instance)
          throw invalid("instance_id", "invalid", "no such instance");
        if (instance.pluginId !== pluginId)
          throw invalid(
            "plugin_id",
            "invalid",
            "the instance belongs to a different plugin",
          );
        base = instance.config;
      }
      const config = withDefaults(plugin.manifest, mergeConfig(base, patch));
      const problems = validate ? configProblems(plugin.manifest, config) : [];
      if (problems.length) throw invalidFields(problems);
      return { plugin, connection: { id: instanceId ?? 0, config } };
    },

    /**
     * Runs the plugin's live test, bounded by `callTimeoutMs`. With `check` it is a test of a stored instance's saved
     * connection, so it is recorded as its last check; a test of edits on a form is not.
     */
    async test(
      plugin: Plugin,
      connection: Connection,
      check: boolean,
    ): Promise<TestResult> {
      const signal = AbortSignal.timeout(callTimeoutMs);
      const began = performance.now();
      try {
        const result = await plugin.test(connection, signal);
        if (check)
          observe(
            connection.id,
            undefined,
            Math.max(1, Math.round(performance.now() - began)),
            true,
          );
        return result;
      } catch (error) {
        const failure = signal.aborted
          ? new PluginError("unavailable", "the plugin did not answer in time")
          : error;
        if (check) observe(connection.id, failure, 0, true);
        throw failure;
      }
    },

    /**
     * Brings the store to the declared instances: creates the missing ones, takes over a UI instance of the same name
     * and plugin (keeping its id), updates the others in place and deletes those no longer declared. Instances created
     * in the UI are never touched otherwise. Returns the declared instances.
     */
    declare(want: Declared[]): Instance[] {
      const byFile = new Set<number>();
      const out = db
        .transaction(() => {
          const { deletes, steps } = plan(want);
          for (const gone of deletes) remove(gone.id);
          return steps.map(({ instance, setsEnabled }) => {
            const id = instance.id || insert(instance);
            if (instance.id) save(instance);
            if (setsEnabled) byFile.add(id);
            return { ...instance, id };
          });
        })
        .immediate();
      enabledByFile = byFile;
      return out;
    },

    /** Hands every declared instance back to the UI, for a Config File that leaves the section out. */
    undeclare(): void {
      db.run("UPDATE plugin_instances SET declared = 0 WHERE declared = 1");
      enabledByFile = new Set();
    },

    /** The non-secret settings and the keys of the secrets that are set. Secret values never leave here. */
    publicConfig(instance: Instance): {
      config: Record<string, unknown>;
      secretsSet: string[];
    } {
      const config: Record<string, unknown> = {};
      const secretsSet: string[] = [];
      for (const field of registry.get(instance.pluginId)?.manifest.fields ??
        []) {
        const value = instance.config[field.key];
        if (field.type !== "secret") config[field.key] = value ?? null;
        else if (typeof value === "string" && value) secretsSet.push(field.key);
      }
      return { config, secretsSet };
    },
  };
}

export type Instances = ReturnType<typeof createInstances>;
