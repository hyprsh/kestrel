import { expect, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from '../src/config.ts'
import { openStore } from '../src/db/store.ts'
import { createApp } from '../src/app.ts'

test('answers ping under the base URL', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-'))
  const store = openStore(dir)
  const app = createApp({ config: { port: 0, baseUrl: '/kestrel' }, store })
  const server = app.server
  const status = async (path: string) => (await fetch(new URL(path, server.url))).status

  expect(await status('/kestrel/ping')).toBe(200)
  expect(await status('/ping')).toBe(404)
  store.close()
  const logged = spyOn(console, 'error').mockImplementation(() => {})
  expect(await status('/kestrel/ping')).toBe(503)
  expect(logged).toHaveBeenCalled()
  logged.mockRestore()

  await app.stop()
  rmSync(dir, { recursive: true, force: true })
})

test('reads the environment', () => {
  expect(loadConfig({})).toEqual({ port: 7676, baseUrl: '', configDir: '/config' })
  expect(loadConfig({ KESTREL_BASE_URL: '/k/', KESTREL_PORT: '8080' })).toMatchObject({ port: 8080, baseUrl: '/k' })
  expect(() => loadConfig({ KESTREL_PORT: 'http' })).toThrow('KESTREL_PORT')
})
