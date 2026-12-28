import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { openStore } from './db/store.ts'
import { pieces } from './pieces.ts'

try {
  const config = loadConfig(process.env)
  const store = openStore(config.configDir)
  const app = createApp({ config, store, handlers: pieces({ store }) })
  app.jobs.start()
  console.log(`kestrel started on ${app.server.url.href}, config dir ${config.configDir}`)

  const stop = async () => {
    await app.stop()
    store.close()
    process.exit(0)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch (error) {
  console.error(`kestrel: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
}
