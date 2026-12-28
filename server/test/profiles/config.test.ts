import { afterEach, describe, expect, test } from 'bun:test'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startApp } from '../support.ts'

const files: string[] = []
const apps: ReturnType<typeof startApp>[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.stop()
  for (const file of files.splice(0)) rmSync(file, { force: true })
})

/** A server started with a Config File holding `yaml`. */
function boot(yaml: string) {
  const configFile = join(tmpdir(), `kestrel-${crypto.randomUUID()}.yaml`)
  writeFileSync(configFile, yaml)
  files.push(configFile)
  const started = startApp({ config: { configFile } })
  apps.push(started)
  return started
}

const everything = `
language_region: { primary_language: de, release_date_country: AT }
profiles:
  hd-primary: { enabled: true, original_language: accept }
  remux-4k: { enabled: true, original_language: reject, name: 4K Remux, release_family: remux-web, resolution: uhd, language_rule: primary }
version_defaults:
  movie: { hd: hd-primary, uhd: remux-4k }
  series: { hd: hd-primary }
`

describe('the Config File', () => {
  test('declares the language, every Profile and the Version defaults, which the API then refuses to change', async () => {
    const { admin, app } = boot(everything)
    const call = await admin()
    expect((await call('GET', '/settings/language-region')).body).toEqual({ primary_language: 'de', release_date_country: 'AT', from_config_file: true })
    const { items, from_config_file } = (await call('GET', '/profiles')).body
    expect(from_config_file).toBe(true)
    expect(items.filter((p: { enabled: boolean }) => p.enabled).map((p: { key: string }) => p.key)).toEqual(['hd-primary', 'remux-4k'])
    expect((await call('GET', '/settings/version-defaults')).body).toEqual({ movie: { hd: 'hd-primary', uhd: 'remux-4k' }, series: { hd: 'hd-primary', uhd: null }, from_config_file: true })
    expect((await call('PATCH', '/profiles/hd-primary', { enabled: false })).status).toBe(409)
    expect((await call('DELETE', '/profiles/remux-4k')).status).toBe(409)
    expect((await call('PATCH', '/settings/version-defaults', { series: { hd: null } })).status).toBe(409)
    expect((await call('PATCH', '/settings/language-region', { primary_language: 'en' })).status).toBe(409)
    expect(app.history.list().map((e) => e.reason)).toContain('declared in the Config File')
  })

  test.each([
    ['profiles:\n  hd-primary: { enabled: true, original_language: accept, nmae: x }', 'profiles.hd-primary.nmae'],
    ['profiles:\n  hd-primary: { enabled: true, original_language: accept, name: x }', 'cannot be set on a builtin Profile'],
    ['profiles:\n  mine: { enabled: true, original_language: reject }', 'needs name'],
    ['version_defaults:\n  movie: { uhd: hd-primary }', 'version_defaults.movie.uhd'],
  ])('ends the start on what it cannot do: %s', (yaml, message) => {
    expect(() => boot(yaml)).toThrow(message)
  })
})
