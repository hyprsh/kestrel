// The Releases never to grab again. Entries never expire.
import type { Store } from '../db/store.ts'
import type { History } from '../history/history.ts'

export interface BlockEntry {
  releaseName: string
  indexerId: number | null
  guid: string
  publishedAt: number
  size: number
  reason: string
  /** What it was blocked for, when known. */
  titleId?: number
  versionId?: number
  grabId?: number
}

export function createBlocklist({ store: { db }, history, now = Date.now }: { store: Store; history: History; now?: () => number }) {
  return {
    block(e: BlockEntry): void {
      db.query('INSERT INTO blocklist (release_name, indexer_id, guid, published_at, size, reason, title_id, grab_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        e.releaseName,
        e.indexerId,
        e.guid,
        e.publishedAt,
        e.size,
        e.reason,
        e.titleId ?? null,
        e.grabId ?? null,
        now(),
      )
      history.record({
        kind: 'blocklisted',
        titleId: e.titleId,
        versionId: e.versionId,
        grabId: e.grabId,
        message: `Blocklisted ${e.releaseName}: ${e.reason}`,
        reason: e.reason,
      })
    },
  }
}

export type Blocklist = ReturnType<typeof createBlocklist>
