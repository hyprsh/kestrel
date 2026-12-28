import { invalidFields } from "./problem.ts";

// A cursor is a page's position (the last id on the page before, or an offset), encoded so clients treat it as opaque.

export const cursorOf = (position: number): string =>
  Buffer.from(String(position)).toString("base64url");

/** The position in `cursor`, or 0 when there is none. 422 for one this server did not give out. */
export function readCursor(cursor: string | undefined, least = 0): number {
  if (!cursor) return 0;
  const text = Buffer.from(cursor, "base64url").toString();
  const position = Number(text);
  if (
    !/^-?\d+$/.test(text) ||
    !Number.isSafeInteger(position) ||
    position < least
  ) {
    throw invalidFields([
      {
        field: "cursor",
        code: "invalid",
        message: "The cursor is not one this server gave out",
      },
    ]);
  }
  return position;
}
