import { type LogLevel, logLevels } from "./log.ts";

/** The bootstrap environment variables. Everything else lives in the database. */
export interface Config {
  port: number;
  /** The routing prefix: "" or "/prefix". */
  baseUrl: string;
  configDir: string;
  /** The media mount; it prefills the Root folders. */
  dataDir: string;
  /** KESTREL_API_KEY: the one API key when set. */
  apiKey: string;
  /** KESTREL_CONFIG_FILE: the file that declares settings, or "". */
  configFile: string;
  tmdbApiKey: string;
  tvdbApiKey: string;
  /**
   * KESTREL_TMDB_API_URL, KESTREL_TMDB_IMAGE_URL, KESTREL_TVDB_API_URL and KESTREL_MUSICBRAINZ_URL point at stand-ins; ""
   * is the real service.
   */
  tmdbApiUrl: string;
  tmdbImageUrl: string;
  tvdbApiUrl: string;
  musicbrainzUrl?: string;
  umask: number;
  logLevel: LogLevel;
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const port = Number(env.KESTREL_PORT || "7676");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `KESTREL_PORT: ${JSON.stringify(env.KESTREL_PORT)} is not a port number`,
    );
  }
  // The error leaves the value out: it is a secret and ends up in the log.
  const apiKey = env.KESTREL_API_KEY?.trim() ?? "";
  if (apiKey && !/^kst_[A-Z2-7]{32,}$/.test(apiKey)) {
    throw new Error(
      "KESTREL_API_KEY: not a Kestrel API key, which is kst_ followed by at least 32 characters from A-Z and 2-7",
    );
  }
  const umask = /^0*[0-7]{1,3}$/.test(env.UMASK || "002")
    ? parseInt(env.UMASK || "002", 8)
    : NaN;
  if (Number.isNaN(umask))
    throw new Error(`UMASK: ${JSON.stringify(env.UMASK)} is not an octal mode`);
  const level = env.KESTREL_LOG_LEVEL || "info";
  const logLevel = logLevels.find((l) => l === level);
  if (!logLevel)
    throw new Error(
      `KESTREL_LOG_LEVEL: ${JSON.stringify(level)} is not one of ${logLevels.join(", ")}`,
    );
  const url = (name: string) => {
    const value = env[name]?.trim() ?? "";
    if (value && !/^https?:$/.test(URL.parse(value)?.protocol ?? ""))
      throw new Error(
        `${name}: ${JSON.stringify(value)} is not an http or https URL`,
      );
    return value;
  };
  const prefix = (env.KESTREL_BASE_URL ?? "").replace(/^\/+|\/+$/g, "");
  return {
    port,
    baseUrl: prefix ? `/${prefix}` : "",
    configDir: env.KESTREL_CONFIG_DIR || "/config",
    dataDir: env.KESTREL_DATA_DIR || "/data",
    apiKey,
    configFile: env.KESTREL_CONFIG_FILE?.trim() ?? "",
    tmdbApiKey: env.KESTREL_TMDB_API_KEY?.trim() ?? "",
    tvdbApiKey: env.KESTREL_TVDB_API_KEY?.trim() ?? "",
    tmdbApiUrl: url("KESTREL_TMDB_API_URL"),
    tmdbImageUrl: url("KESTREL_TMDB_IMAGE_URL"),
    tvdbApiUrl: url("KESTREL_TVDB_API_URL"),
    musicbrainzUrl: url("KESTREL_MUSICBRAINZ_URL"),
    umask,
    logLevel,
  };
}
