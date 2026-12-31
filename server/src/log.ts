// The level of the server's own output, KESTREL_LOG_LEVEL. What is logged with `console` counts as its method: `log` is
// info, `warn` warn and `error` error.
export const logLevels = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof logLevels)[number];

let debugging = false;

/** Silences what is below the level. Call it once, at startup. */
export function setLogLevel(level: LogLevel): void {
  const from = logLevels.indexOf(level);
  debugging = from === 0;
  if (from > 1) console.log = () => {};
  if (from > 2) console.warn = () => {};
}

/**
 * Logs one line at debug. `line` runs at that level only, so it may do work. Line breaks from outside text are taken
 * out, and so is any URL, since an indexer's links carry its key.
 */
export function debug(line: () => string): void {
  if (!debugging) return;
  console.debug(
    line()
      .replace(/[\p{Cc}\u2028\u2029]+/gu, " ")
      .replace(/https?:\/\/\S+/gi, "<url>"),
  );
}
