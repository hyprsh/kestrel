// Getting Releases for what is Wanted. What other pieces call is here.
import type { Store } from '../db/store.ts'
import type { Downloads } from '../downloads/downloads.ts'
import type { History } from '../history/history.ts'
import { PluginError } from '../plugins/plugin.ts'
import { createBlocklist } from './blocklist.ts'
import { createCooldown } from './cooldown.ts'
import { createImporting, type Retry } from './importing.ts'

export interface AcquireDeps {
  store: Store
  history: History
  downloads: Pick<Downloads, 'list' | 'remove'>
  now?: () => number
}

interface Held {
  id: number
  title_id: number | null
  version_id: number | null
  release_guid: string
  release_name: string
  indexer_id: number | null
  size: number
  published_at: number
  client_instance_id: number | null
  client_job_id: string
}

export function createAcquire({ store, history, downloads, now = Date.now }: AcquireDeps) {
  const { db } = store
  const blocklist = createBlocklist({ store, history, now })
  const cooldown = createCooldown({ store, now })
  // Nothing searches yet, so a rejected Version waits for it.
  const retry: Retry = () => {}
  const importing = createImporting({ store, history, downloads, blocklist, cooldown, retry, now })

  const grab = (id: number) => db.query<Held, [number]>('SELECT * FROM grabs WHERE id = ?').get(id)

  const blockEntry = (g: Held, reason: string) => ({
    releaseName: g.release_name,
    indexerId: g.indexer_id,
    guid: g.release_guid,
    publishedAt: g.published_at,
    size: g.size,
    reason,
    titleId: g.title_id ?? undefined,
    versionId: g.version_id ?? undefined,
    grabId: g.id,
  })

  /** Puts the Release of a Grab on the Blocklist; false for a Grab there is none of. */
  function blockGrab(grabId: number, reason: string): boolean {
    const found = grab(grabId)
    if (!found) return false
    blocklist.block(blockEntry(found, reason))
    return true
  }

  /** Takes a Grab's job out of the client, files and all, and drops the Grab, so that its Version is Wanted again. */
  async function drop(g: Held, why: string): Promise<void> {
    let left = ''
    if (g.client_instance_id !== null) {
      try {
        const folder = await downloads.remove(g.client_instance_id, g.client_job_id, true)
        if (folder) left = `, leaving ${folder.path} on disk: ${folder.reason}`
      } catch (error) {
        if (!(error instanceof PluginError) || error.code !== 'not_found') throw error
      }
    }
    db.query('DELETE FROM grabs WHERE id = ?').run(g.id)
    // The row is gone, so the entry names it in data only.
    history.record({
      kind: 'grab_canceled',
      titleId: g.title_id ?? undefined,
      versionId: g.version_id ?? undefined,
      message: `Canceled ${g.release_name}${left}`,
      reason: why,
      data: { grab_id: g.id, release: g.release_name, title_id: g.title_id, version_id: g.version_id },
    })
  }

  /** Cancels what is being downloaded or imported for these Versions. Call it before they are removed. */
  async function cancelDownloads(versionIds: number[]): Promise<void> {
    const active = db
      .query<Held, [string]>("SELECT * FROM grabs WHERE state NOT IN ('imported', 'failed') AND version_id IN (SELECT value FROM json_each(?)) ORDER BY id")
      .all(JSON.stringify(versionIds))
    for (const g of active) await drop(g, 'its Version was removed')
  }

  return { ...importing, blocklist, blockGrab, cancelDownloads }
}

export type Acquire = ReturnType<typeof createAcquire>
