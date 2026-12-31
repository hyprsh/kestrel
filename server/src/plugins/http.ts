/** The HTTP layer the adapters share: send one request and fail without leaking the credential. */
import { httpUrl, PluginError, textOf, type Connection } from "./plugin.ts";

const timeoutMs = 30_000;

export interface Call {
  url: string;
  init?: RequestInit;
  signal?: AbortSignal;
  /** The service's name in messages, e.g. "Plex". */
  name: string;
  /** A longer answer is cut off. */
  maxBytes?: number;
}

export interface Answer {
  status: number;
  headers: Headers;
  body: Uint8Array;
  text(): string;
}

export function redact(text: string, given: string): string {
  // Pasted with a space around it, it may come back without.
  const secret = given.trim();
  if (!secret) return text;
  // URLSearchParams, which the requests are built with, encodes more than encodeURIComponent.
  const inQuery = new URLSearchParams([["", secret]]).toString().slice(1);
  return text
    .replaceAll(secret, "***")
    .replaceAll(encodeURIComponent(secret), "***")
    .replaceAll(inQuery, "***");
}

/** The connection's `url` without a trailing slash. */
export function baseUrl(conn: Connection): string {
  const raw = textOf(conn, "url").trim().replace(/\/+$/, "");
  if (!httpUrl(raw))
    throw new PluginError("invalid", "URL must be an http(s) address");
  return raw;
}

/** Any status is an answer. Not reaching the service is `unavailable`; an abort by the caller is thrown as it is. */
export async function send({
  url,
  init,
  signal,
  name,
  maxBytes = 8 << 20,
}: Call): Promise<Answer> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const failed = (what: string, error: unknown) => {
    signal?.throwIfAborted();
    // Never the runtime's message: it can quote the URL, which carries keys, a release link's own included.
    const code = (error as { code?: unknown } | null)?.code;
    const why = timeout.aborted
      ? "no answer in time"
      : typeof code === "string"
        ? code
        : "the request failed";
    return new PluginError("unavailable", `${what} ${name}: ${why}`);
  };
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    throw failed("cannot reach", error);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    // Leaving the loop early cancels the rest of the body.
    for await (const chunk of response.body ?? []) {
      chunks.push(chunk.subarray(0, maxBytes - size));
      size += chunk.length;
      if (size >= maxBytes) break;
    }
  } catch (error) {
    throw failed("cannot read the answer of", error);
  }
  const body = Buffer.concat(chunks);
  return {
    status: response.status,
    headers: response.headers,
    body,
    text: () => body.toString("utf8"),
  };
}

// A longer pause than a day is a broken answer: budgets are daily.
const maxRetryAfterMs = 24 * 3_600_000;

/** A Retry-After header, in seconds or as an HTTP date, at most a day; 0 when absent. */
export function retryAfterMs(headers: Headers): number {
  const value = headers.get("Retry-After")?.trim();
  if (!value) return 0;
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now();
  return ms > 0 ? Math.min(ms, maxRetryAfterMs) : 0;
}

/** `send` for a media server: 401 and 403 are `auth`, 429 `rate_limited`, any other failure `unavailable`. */
export async function sendMedia(
  call: Call & { okStatuses?: number[] },
): Promise<Answer> {
  const answer = await send(call);
  const { status } = answer;
  if (status === 401 || status === 403)
    throw new PluginError("auth", `${call.name} rejected the credentials`);
  if (status === 429)
    throw new PluginError(
      "rate_limited",
      `${call.name} is rate limiting Kestrel`,
      { retryAfterMs: retryAfterMs(answer.headers) },
    );
  if ((status < 200 || status > 299) && !call.okStatuses?.includes(status))
    throw new PluginError(
      "unavailable",
      `${call.name} answered HTTP ${status}`,
    );
  return answer;
}

/** The answer as JSON, or `unavailable` with `message`. */
export function json<T>(answer: Answer, message: string): T {
  try {
    const value: unknown = JSON.parse(answer.text());
    if (typeof value === "object" && value !== null) return value as T;
  } catch {
    // Not JSON: judged below.
  }
  throw new PluginError("unavailable", message);
}
