import type { Resource } from './route.ts'

/**
 * GET /stream is Server-Sent Events: `changed` frames with a ChangedHint, and one snapshot frame per live state
 * (`jobs`, `activity`, and those later pieces add), on connect and whenever it changes.
 */
export interface ChangedHint {
  resource: Resource
  /** null when the hint is about the whole resource. */
  id: number | null
}
