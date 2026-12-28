/**
 * What every plugin contract shares: the typed error, the manifest and its config checks, the connection a call gets,
 * and the registry of the compiled-in plugins. Each contract is one file next to this one; an adapter implements it
 * and is stateless: every call gets the instance's Connection.
 */

/** The class of a plugin failure. Hosts branch on it, never on the message. */
export type ErrorCode =
  "auth" | "unavailable" | "rate_limited" | "invalid" | "not_found";

/** Which budget a `rate_limited` error is about; left out means both or unknown. */
export type Limit = "search" | "grab";

/** The one error a plugin throws. An abort by the caller is not one. */
export class PluginError extends Error {
  override name = "PluginError";
  readonly retryAfterMs: number;
  readonly limit?: Limit;

  constructor(
    readonly code: ErrorCode,
    message: string,
    extra: { retryAfterMs?: number; limit?: Limit } = {},
  ) {
    super(message);
    this.retryAfterMs = extra.retryAfterMs ?? 0;
    this.limit = extra.limit;
  }
}

/** `error` as a PluginError; anything else is `unavailable`. */
export function asPluginError(error: unknown): PluginError {
  if (error instanceof PluginError) return error;
  return new PluginError(
    "unavailable",
    error instanceof Error ? error.message : String(error),
  );
}

/** The instance's settings, secrets merged in. */
export interface Connection {
  id: number;
  config: Record<string, unknown>;
  /**
   * Absolute paths whose files a plugin must never delete, nor anything above them: the host fills it with the
   * Library's Root folders for calls that may remove data.
   */
  keep?: string[];
}

export const textOf = (conn: Connection, key: string): string => {
  const value = conn.config[key];
  return typeof value === "string" ? value : "";
};

export const numberOf = (conn: Connection, key: string): number => {
  const value = conn.config[key];
  return typeof value === "number" ? Math.trunc(value) : 0;
};

export interface TestResult {
  message: string;
  /** The service's own version, when the plugin learns it. */
  version?: string;
}

export interface Option {
  value: string;
  label: string;
}

export type FieldType = "text" | "url" | "secret" | "int" | "bool" | "select";

/** One entry of a plugin's config schema. The UI draws its form from these. */
export interface Field {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  default?: string | number | boolean;
  help?: string;
  /** The choices of a `select` field. */
  options?: Option[];
  /** The choices come from `listOptions` once the connection works. */
  live?: boolean;
}

export type ContractId =
  "download_client.v1" | "indexer.v1" | "media_server.v1";

/** How many instances of each contract may be enabled at once; 0 means no cap. */
export const maxEnabled: Record<ContractId, number> = {
  "download_client.v1": 1,
  "indexer.v1": 0,
  "media_server.v1": 0,
};

export interface Manifest {
  id: string;
  name: string;
  contract: ContractId;
  version: string;
  /** Contract-specific facts, e.g. `{ protocols: ['usenet'] }`. */
  capabilities?: Record<string, string[]>;
  fields: Field[];
}

/** The part of every contract that is the same. */
export interface Plugin {
  readonly manifest: Manifest;
  test(conn: Connection, signal?: AbortSignal): Promise<TestResult>;
  /** Live choices for a field with `live` set. Left out when no field has it. */
  listOptions?(
    conn: Connection,
    field: string,
    signal?: AbortSignal,
  ): Promise<Option[]>;
}

export interface FieldProblem {
  field: string;
  code: "required" | "invalid" | "unknown";
  message: string;
}

/** `config` with each absent field's default filled in. */
export function withDefaults(
  manifest: Manifest,
  config: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...config };
  for (const field of manifest.fields) {
    if (!Object.hasOwn(out, field.key) && field.default !== undefined)
      out[field.key] = field.default;
  }
  return out;
}

/** What is wrong with a complete config (secrets merged in), in field order, unknown keys last. */
export function checkConfig(
  manifest: Manifest,
  config: Record<string, unknown>,
): FieldProblem[] {
  const out: FieldProblem[] = [];
  for (const field of manifest.fields) {
    const value = Object.hasOwn(config, field.key)
      ? config[field.key]
      : undefined;
    if (value === undefined || value === null || value === "") {
      if (field.required)
        out.push({
          field: field.key,
          code: "required",
          message: `${field.label} is required`,
        });
      continue;
    }
    const problem = checkValue(field, value);
    if (problem)
      out.push({ field: field.key, code: "invalid", message: problem });
  }
  const known = new Set(manifest.fields.map((f) => f.key));
  for (const key of Object.keys(config).sort()) {
    if (!known.has(key))
      out.push({ field: key, code: "unknown", message: "no such setting" });
  }
  return out;
}

function checkValue(field: Field, value: unknown): string | null {
  switch (field.type) {
    case "text":
    case "secret":
      return typeof value === "string" ? null : `${field.label} must be text`;
    case "url":
      return typeof value === "string" && httpUrl(value)
        ? null
        : `${field.label} must be an http(s) URL`;
    case "int":
      return Number.isSafeInteger(value)
        ? null
        : `${field.label} must be a whole number`;
    case "bool":
      return typeof value === "boolean"
        ? null
        : `${field.label} must be true or false`;
    case "select":
      return field.options?.some((o) => o.value === value)
        ? null
        : `${field.label} must be one of the listed choices`;
  }
}

/** `value` as a URL when it is an http(s) address. */
export function httpUrl(value: string): URL | null {
  const url = URL.parse(value);
  return url &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.host
    ? url
    : null;
}

/** The compiled-in plugins. */
export function createRegistry<P extends Plugin>(plugins: P[]) {
  const byId = new Map<string, P>();
  for (const plugin of plugins) {
    const { manifest } = plugin;
    if (!manifest.id || !manifest.name)
      throw new Error("a plugin manifest needs an id and a name");
    if (byId.has(manifest.id))
      throw new Error(`plugin id ${manifest.id} registered twice`);
    const keys = new Set<string>();
    for (const field of manifest.fields) {
      if (!field.key || !field.label || keys.has(field.key))
        throw new Error(
          `plugin ${manifest.id}: every field needs a label and a key of its own`,
        );
      keys.add(field.key);
      const problem =
        field.default !== undefined && checkValue(field, field.default);
      if (problem)
        throw new Error(
          `plugin ${manifest.id}: default of ${field.key}: ${problem}`,
        );
    }
    byId.set(manifest.id, plugin);
  }
  return {
    get: (id: string): P | undefined => byId.get(id),
    /** Ordered by contract, then id. */
    manifests: (): Manifest[] =>
      [...byId.values()]
        .map((p) => p.manifest)
        .sort(
          (a, b) =>
            a.contract.localeCompare(b.contract) || a.id.localeCompare(b.id),
        ),
  };
}
