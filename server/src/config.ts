/** The bootstrap environment variables. Everything else lives in the database. */
export interface Config {
  port: number
  /** The routing prefix: "" or "/prefix". */
  baseUrl: string
  configDir: string
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const port = Number(env.KESTREL_PORT || '7676')
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`KESTREL_PORT: ${JSON.stringify(env.KESTREL_PORT)} is not a port number`)
  }
  const prefix = (env.KESTREL_BASE_URL ?? '').replace(/^\/+|\/+$/g, '')
  return {
    port,
    baseUrl: prefix ? `/${prefix}` : '',
    configDir: env.KESTREL_CONFIG_DIR || '/config',
  }
}
