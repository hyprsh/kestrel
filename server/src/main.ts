import { createApp } from './app.ts'
import { resetPassword } from './auth/reset-password.ts'
import { loadConfig } from './config.ts'
import { openStore } from './db/store.ts'
import { github } from './scoring/github.ts'
import { githubApi } from './updates/releases.ts'

try {
  const config = loadConfig(process.env)
  process.umask(config.umask)
  if (Bun.argv[2] === 'reset-password') {
    await resetPassword(config, Bun.argv.slice(3))
    console.log('Password reset. Every session was logged out.')
    process.exit(0)
  }
  const store = openStore(config.configDir)
  const app = createApp({ config, store, trash: github(), github: githubApi })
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
