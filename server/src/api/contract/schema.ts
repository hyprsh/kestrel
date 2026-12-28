/**
 * The contract's schemas. Each one is both the TypeScript type the web app and the Silo plugin import, the server's
 * check of what a client sends, and the JSON Schema in openapi.json. This file imports nothing, so a client can use it.
 */

export interface Issue {
  field: string;
  code: "required" | "invalid";
  message: string;
}

export interface Schema<T> {
  readonly json: Record<string, unknown>;
  /** The value as a T, or what is wrong with it, added to `issues`. */
  check(value: unknown, field: string, issues: Issue[]): T;
}

export type Infer<S> = S extends Schema<infer T> ? T : never;

function invalid<T>(issues: Issue[], field: string, message: string): T {
  issues.push({
    field,
    code: "invalid",
    message: `${field || "body"} ${message}`,
  });
  return undefined as T;
}

function schema<T>(
  json: Record<string, unknown>,
  check: Schema<T>["check"],
): Schema<T> {
  return { json, check };
}

export const string = () =>
  schema<string>({ type: "string" }, (v, f, issues) =>
    typeof v === "string" ? v : invalid(issues, f, "must be a string"),
  );

export const boolean = () =>
  schema<boolean>({ type: "boolean" }, (v, f, issues) =>
    typeof v === "boolean" ? v : invalid(issues, f, "must be true or false"),
  );

export function int(
  range: { min?: number; max?: number } = {},
): Schema<number> {
  const { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } =
    range;
  return schema(
    {
      type: "integer",
      ...(range.min !== undefined && { minimum: min }),
      ...(range.max !== undefined && { maximum: max }),
    },
    (v, f, issues) =>
      typeof v === "number" && Number.isInteger(v) && v >= min && v <= max
        ? v
        : invalid(issues, f, `must be a whole number from ${min} to ${max}`),
  );
}

export const number = () =>
  schema<number>({ type: "number" }, (v, f, issues) =>
    typeof v === "number" && Number.isFinite(v)
      ? v
      : invalid(issues, f, "must be a number"),
  );

const rfc3339 = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

/** An RFC 3339 time in UTC. */
export const instant = () =>
  schema<string>({ type: "string", format: "date-time" }, (v, f, issues) =>
    typeof v === "string" && rfc3339.test(v) && !Number.isNaN(Date.parse(v))
      ? v
      : invalid(issues, f, "must be an RFC 3339 time in UTC"),
  );

/** A day, `2026-03-04`. */
export const date = () =>
  schema<string>({ type: "string", format: "date" }, (v, f, issues) =>
    typeof v === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    !Number.isNaN(Date.parse(v))
      ? v
      : invalid(issues, f, "must be a date as YYYY-MM-DD"),
  );

export function oneOf<const V extends string>(...values: V[]): Schema<V> {
  return schema({ type: "string", enum: values }, (v, f, issues) =>
    values.includes(v as V)
      ? (v as V)
      : invalid(issues, f, `must be one of ${values.join(", ")}`),
  );
}

export function array<T>(
  items: Schema<T>,
  limit: { max?: number } = {},
): Schema<T[]> {
  const { max = Infinity } = limit;
  return schema(
    {
      type: "array",
      items: items.json,
      ...(limit.max !== undefined && { maxItems: max }),
    },
    (v, f, issues) => {
      if (!Array.isArray(v) || v.length > max)
        return invalid(
          issues,
          f,
          limit.max === undefined
            ? "must be a list"
            : `must be a list of at most ${max}`,
        );
      return v.map((item, i) => items.check(item, `${f}[${i}]`, issues));
    },
  );
}

export const nullable = <T>(inner: Schema<T>) =>
  schema<T | null>({ anyOf: [inner.json, { type: "null" }] }, (v, f, issues) =>
    v === null ? null : inner.check(v, f, issues),
  );

/** A field a client may leave out. Responses have every field, so only requests use it. */
export interface Optional<T> extends Schema<T | undefined> {
  readonly optional: true;
}

export function optional<T>(inner: Schema<T>): Optional<T> {
  return {
    optional: true,
    json: inner.json,
    check: (v, f, issues) =>
      v === undefined ? undefined : inner.check(v, f, issues),
  };
}

type Fields = Record<string, Schema<unknown>>;
type OptionalKeys<F extends Fields> = {
  [K in keyof F]: F[K] extends Optional<unknown> ? K : never;
}[keyof F];
type Flat<T> = { [K in keyof T]: T[K] };
export type ObjectOf<F extends Fields> = Flat<
  { [K in Exclude<keyof F, OptionalKeys<F>>]: Infer<F[K]> } & {
    [K in OptionalKeys<F>]?: Infer<F[K]>;
  }
>;

/** An object with these fields. Others are left out of the result, not refused: a newer client may send more. */
export function object<F extends Fields>(
  fields: F,
): Schema<ObjectOf<F>> & { readonly fields: F } {
  const required = Object.keys(fields).filter(
    (key) => !("optional" in fields[key]!),
  );
  const json = {
    type: "object",
    properties: Object.fromEntries(
      Object.entries(fields).map(([key, field]) => [key, field.json]),
    ),
    required,
  };
  const check = (v: unknown, f: string, issues: Issue[]) => {
    if (typeof v !== "object" || v === null || Array.isArray(v))
      return invalid<ObjectOf<F>>(issues, f, "must be an object");
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(fields)) {
      const at = f ? `${f}.${key}` : key;
      const given = Object.hasOwn(v, key)
        ? (v as Record<string, unknown>)[key]
        : undefined;
      if (given === undefined) {
        if (required.includes(key))
          issues.push({
            field: at,
            code: "required",
            message: `${at} is required`,
          });
        continue;
      }
      out[key] = field.check(given, at, issues);
    }
    return out as ObjectOf<F>;
  };
  return { fields, json, check };
}

/** Any JSON value, such as a setting's default. */
export const unknown = () => schema<unknown>({}, (v) => v);

/** A JSON object whose shape depends on something else, such as an event's data. */
export const record = () =>
  schema<Record<string, unknown>>(
    { type: "object", additionalProperties: true },
    (v, f, issues) =>
      typeof v === "object" && v !== null && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : invalid(issues, f, "must be an object"),
  );
