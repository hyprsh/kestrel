import { MetadataError } from "./error.ts";

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const timeoutMs = 20_000;

export interface Call {
  /** The provider's name, for messages. */
  provider: string;
  fetch: Fetch;
  url: string;
  init?: RequestInit;
  signal?: AbortSignal;
  /** A string that no message may carry, such as a key in the URL. */
  secret?: string;
  /** Hears every answer, a refusal as well as a good one. */
  onResponse?: (response: Response) => void;
}

/** Sends one request and returns the JSON of a 200. Failures are MetadataErrors; an abort by the caller is not one. */
export async function getJson({
  provider,
  fetch,
  url,
  init,
  signal,
  secret,
  onResponse,
}: Call): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const failed = (what: string, error: unknown) => {
    signal?.throwIfAborted();
    const message = error instanceof Error ? error.message : String(error);
    return new MetadataError(
      "unavailable",
      `${provider} ${what}: ${secret ? message.replaceAll(secret, "***") : message}`,
    );
  };
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    throw failed("could not be reached", error);
  }
  onResponse?.(response);
  if (response.status !== 200) {
    await response.body?.cancel();
    switch (response.status) {
      case 401:
      case 403:
        throw new MetadataError(
          "auth",
          `${provider} refused the API key or token`,
        );
      case 404:
        throw new MetadataError("not_found", `${provider} has no such record`);
      case 429: {
        const seconds = Number(response.headers.get("Retry-After"));
        throw new MetadataError(
          "rate_limited",
          `${provider} rate limit reached`,
          seconds > 0 ? seconds * 1000 : 0,
        );
      }
      default:
        throw new MetadataError(
          "unavailable",
          `${provider} answered ${response.status}`,
        );
    }
  }
  try {
    return await response.json();
  } catch (error) {
    throw failed("sent an unreadable answer", error);
  }
}
