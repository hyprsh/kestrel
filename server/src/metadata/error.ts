/** The stable class of a provider failure. `auth`: no key, or the provider refused it. */
export type MetadataErrorCode =
  "auth" | "not_found" | "rate_limited" | "unavailable";

/** A failed provider call. */
export class MetadataError extends Error {
  override name = "MetadataError";
  readonly code: MetadataErrorCode;
  /** For `rate_limited`, in milliseconds; 0 when the provider did not say. */
  readonly retryAfterMs: number;

  constructor(code: MetadataErrorCode, message: string, retryAfterMs = 0) {
    super(message);
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}
