import type { Config } from './config.ts'
import type { Store } from './db/store.ts'

export function serve(config: Pick<Config, 'port' | 'baseUrl'>, store: Store) {
  return Bun.serve({
    port: config.port,
    routes: {
      [`${config.baseUrl}/ping`]: {
        GET: () => {
          try {
            store.db.query('SELECT 1 FROM settings LIMIT 1').get()
            return new Response()
          } catch (error) {
            console.error('ping: database unreachable', error)
            return new Response(null, { status: 503 })
          }
        },
      },
    },
    fetch: () => new Response('Not found', { status: 404 }),
  })
}
