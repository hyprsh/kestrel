/** The stable class of a provider failure. `auth`: no key, or the provider refused it. */
export type MetadataErrorCode = 'auth' | 'not_found' | 'rate_limited' | 'unavailable'

/** A failed provider call. */
export class MetadataError extends Error {
  override name = 'MetadataError'
  readonly code: MetadataErrorCode
  /** For `rate_limited`, in milliseconds; 0 when the provider did not say. */
  readonly retryAfterMs: number

  constructor(code: MetadataErrorCode, message: string, retryAfterMs = 0) {
    super(message)
    this.code = code
    this.retryAfterMs = retryAfterMs
  }
}

/** What one provider call says about the provider's health. */
export interface Standing {
  /** False for a call that says nothing about the provider: a rate limit, or an error that is not the provider's. */
  counts: boolean
  /** The call failed in a way that counts against the provider. */
  failing: boolean
  /** The provider refused the key. */
  auth: boolean
  message: string
}

/** Reads a provider call's error; pass nothing for a good call. A not-found is healthy. */
export function standingOf(error?: unknown): Standing {
  const standing: Standing = { counts: false, failing: false, auth: false, message: '' }
  if (error === undefined) return { ...standing, counts: true }
  if (!(error instanceof MetadataError) || error.code === 'rate_limited') return standing
  if (error.code === 'not_found') return { ...standing, counts: true }
  return { counts: true, failing: true, auth: error.code === 'auth', message: error.message }
}
