import { loadConfig } from './config.ts'
import { openStore } from './db/store.ts'
import { serve } from './server.ts'

try {
  const config = loadConfig(process.env)
  const store = openStore(config.configDir)
  const server = serve(config, store)
  console.log(`kestrel started on ${server.url.href}, config dir ${config.configDir}`)

  const stop = async () => {
    await server.stop()
    store.close()
    process.exit(0)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (error) {
  console.error(`kestrel: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
}
