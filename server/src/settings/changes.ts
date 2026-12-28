import type { History } from "../history/history.ts";

/** The names of the fields of `after` that differ from `before`. */
export function changedKeys(
  section: string,
  before: object,
  after: object,
): string[] {
  const old = before as Record<string, unknown>;
  return Object.entries(after)
    .filter(([key, value]) => !Bun.deepEquals(old[key], value))
    .map(([key]) => `${section}.${key}`);
}

/** One Log entry for saved settings: the keys that changed, never their values. Nothing when none did. */
export function recordChange(
  history: History,
  keys: string[],
  reason = "saved by hand in Settings",
): void {
  if (keys.length)
    history.record({
      kind: "settings_changed",
      message: `Settings changed: ${keys.join(", ")}`,
      reason,
      data: { keys },
    });
}
