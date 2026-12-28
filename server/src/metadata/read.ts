import { MetadataError } from "./error.ts";

// Provider answers are untrusted JSON. These read a field as the type it should have, and anything else as absent.

export type Json = Record<string, unknown>;

export const object = (v: unknown): Json =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {};
export const objects = (v: unknown): Json[] =>
  Array.isArray(v) ? v.map(object) : [];
export const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
export const text = (v: unknown): string => (typeof v === "string" ? v : "");
export const number = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? v : 0;

/** A string that must be there to mean anything: null for "" or none. */
export const textOrNull = (v: unknown): string | null => text(v) || null;
/** A positive whole number, such as an id, a year or a runtime: null for 0 or none. */
export const positive = (v: unknown): number | null =>
  Number.isInteger(v) && (v as number) > 0 ? (v as number) : null;

/** A `YYYY-MM-DD` calendar day that exists, or null. */
export function calendarDay(v: unknown): string | null {
  const day = text(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(day)
    ? day
    : null;
}

/** A record's own id. An answer without one is not the record, and must not be stored as an empty one. */
export function recordId(provider: string, record: Json): number {
  const id = positive(record.id);
  if (!id)
    throw new MetadataError(
      "unavailable",
      `${provider} sent an answer without the record`,
    );
  return id;
}
