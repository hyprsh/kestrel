// The routes and loops of the pieces built on the core, wired to each other. `main` passes it to `createApp`.
import type { Handler } from './api/router.ts'
import type { Core } from './app.ts'
import type { Store } from './db/store.ts'
import { profileHandlers } from './profiles/api.ts'
import { createProfiles } from './profiles/service.ts'
import { trashHandlers } from './scoring/api.ts'
import { github, type TrashSource } from './scoring/github.ts'
import { createUpdates } from './scoring/updates.ts'

export interface PieceOptions {
  store: Store
  /** Where TRaSH's data comes from. Default: GitHub. */
  trash?: TrashSource
}

export const pieces =
  ({ store, trash = github() }: PieceOptions) =>
  ({ history, jobs }: Core): Handler[] => {
    const updates = createUpdates({ store, history, source: trash, used: () => profiles.used(), kick: () => jobs.kick('trash') })
    const profiles = createProfiles({ store, history, snapshot: updates.current })
    jobs.add(updates.loop)
    return [...profileHandlers(profiles), ...trashHandlers(updates)]
  }
