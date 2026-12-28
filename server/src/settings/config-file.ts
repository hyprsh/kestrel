import { readFileSync } from "node:fs";
import type { Issue, Schema } from "../api/contract/schema.ts";
import { conflict } from "../api/problem.ts";
import type { Store } from "../db/store.ts";

/** One top-level key of the Config File. The module that owns the setting defines it. */
export interface ConfigSection {
  name: string;
  schema: Schema<unknown>;
  /** Brings the store to the declared state, writing only what differs. Throws when the value is not acceptable. */
  apply(value: never, env: Env): void;
}

type Env = Record<string, string | undefined>;

export function configSection<T>(
  name: string,
  schema: Schema<T>,
  apply: (value: T, env: Env) => void,
): ConfigSection {
  return { name, schema, apply };
}

/**
 * The YAML file KESTREL_CONFIG_FILE names, which declares settings the UI then can't change. Applying it is all or
 * nothing, and its error ends startup. "" means there is none.
 */
export function createConfigFile(path: string) {
  let declared: Record<string, unknown> = {};

  return {
    path,
    /** The declared section, or undefined when the file leaves it to the UI. */
    declared: <T = unknown>(name: string) => declared[name] as T | undefined,
    declares: (name: string) => Object.hasOwn(declared, name),
    /** 409 for a write to what the file declares. */
    refuse(name: string, what = name): void {
      if (Object.hasOwn(declared, name))
        throw conflict(
          `${what} is declared in the Config File ${path}: change it there and restart Kestrel`,
        );
    },

    apply(store: Store, sections: ConfigSection[], env: Env): void {
      if (!path) return;
      const fail = (message: string) =>
        new Error(`config file ${path}: ${message}`);
      const document = parse(readFileSync(path, "utf8"), fail);
      const values: [ConfigSection, unknown][] = [];
      for (const [name, raw] of Object.entries(document)) {
        const section = sections.find((s) => s.name === name);
        if (!section) throw fail(`unknown key ${name}`);
        if (raw === null)
          throw fail(
            `${name} has no value: leave the key out to keep the section in the UI`,
          );
        const unknown = unknownKey(section.schema.json, raw, name);
        if (unknown) throw fail(`unknown key ${unknown}`);
        const issues: Issue[] = [];
        const value = section.schema.check(raw, name, issues);
        if (issues.length)
          throw fail(issues.map((issue) => issue.message).join("; "));
        values.push([section, value]);
      }
      // In the order the sections are given: one may depend on an earlier one.
      values.sort(([a], [b]) => sections.indexOf(a) - sections.indexOf(b));
      store.db.transaction(() => {
        for (const [section, value] of values) {
          try {
            section.apply(value as never, env);
          } catch (error) {
            throw fail(error instanceof Error ? error.message : String(error));
          }
        }
      })();
      declared = Object.fromEntries(
        values.map(([section, value]) => [section.name, value]),
      );
    },
  };
}

export type ConfigFile = ReturnType<typeof createConfigFile>;

function parse(
  text: string,
  fail: (message: string) => Error,
): Record<string, unknown> {
  let document: unknown;
  try {
    document = Bun.YAML.parse(text);
  } catch {
    // The parser's own message may quote the line, which may hold a secret.
    throw fail("not valid YAML");
  }
  if (document === null || document === undefined) return {};
  if (typeof document !== "object" || Array.isArray(document))
    throw fail("must be a map of sections");
  // The parser keeps the last of two and says nothing, which would leave the first one's settings to the UI.
  const keys = [...text.matchAll(/^([A-Za-z_]\w*)[ \t]*:/gm)].map(
    (match) => match[1],
  );
  const twice = keys.find((key, i) => keys.indexOf(key) !== i);
  if (twice) throw fail(`${twice} is there twice`);
  return document as Record<string, unknown>;
}

// A misspelt key must not read as a setting left to the UI.
function unknownKey(
  json: Record<string, unknown>,
  value: unknown,
  path: string,
): string | null {
  const items = json.items as Record<string, unknown> | undefined;
  if (items && Array.isArray(value))
    return value.reduce<string | null>(
      (found, item, i) => found ?? unknownKey(items, item, `${path}[${i}]`),
      null,
    );
  const fields = json.properties as
    Record<string, Record<string, unknown>> | undefined;
  if (!fields || typeof value !== "object" || value === null) return null;
  for (const [key, child] of Object.entries(value)) {
    if (!Object.hasOwn(fields, key)) return `${path}.${key}`;
    const deeper = unknownKey(fields[key]!, child, `${path}.${key}`);
    if (deeper) return deeper;
  }
  return null;
}

/** The value of the environment variable a `<field>_env` names. No error repeats a value. */
export function secretFrom(env: Env, field: string, name: string): string {
  // Likely the secret itself, written where its variable belongs.
  if (!/^[A-Za-z_]\w*$/.test(name))
    throw new Error(
      `${field}: not an environment variable name (letters, digits and _): name the variable that holds the secret`,
    );
  const value = env[name];
  if (!value)
    throw new Error(
      `${field}: the environment variable ${name} is not set or empty`,
    );
  return value;
}
