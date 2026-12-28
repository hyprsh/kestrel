// One Kestrel connection, speaking the server's own contract.
//
// The error texts carry the phrases Silo's options probe looks for
// (internal/requests/integration_probe.go): "HTTP <status>", "base URL is
// required", "unsupported protocol scheme", "API key is required" and "decode
// response", so Silo marks the base URL or API key field in its form.
import {
  apiMajor,
  apiRoot,
  type Route,
} from "../../server/src/api/contract/route.ts";
import { getSystem } from "../../server/src/api/contract/system.ts";

/** A non-2xx answer from Kestrel. */
export class KestrelError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail: string,
  ) {
    super(`kestrel answered HTTP ${status}${detail && `: ${detail}`}`);
    this.detail = detail;
  }
  readonly detail: string;
}

export interface Connection {
  baseUrl: string;
  apiKey: string;
}

interface Input<P, Q, B> {
  params?: P;
  query?: Q;
  body?: B;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class Kestrel {
  readonly base: string;
  readonly #key: string;
  readonly #signal: AbortSignal;

  /** `signal` ends the calls when Silo gives up on its own. */
  constructor(connection: Connection | undefined, signal: AbortSignal) {
    if (!connection) throw new Error("no Kestrel connection was given");
    const base = connection.baseUrl.trim().replace(/\/+$/, "");
    if (!base) throw new Error("base URL is required");
    const url = URL.parse(base);
    if (url && url.protocol !== "http:" && url.protocol !== "https:")
      throw new Error(
        `the base URL "${base}" has an unsupported protocol scheme; it needs http:// or https://`,
      );
    if (!url?.host)
      throw new Error(
        `base URL is required to name a host; "${base}" names none`,
      );
    if (!connection.apiKey) throw new Error("API key is required");
    this.base = base;
    this.#key = connection.apiKey;
    this.#signal = signal;
  }

  async call<P, Q, B, R>(
    route: Route<P, Q, B, R>,
    input: Input<P, Q, B> = {},
  ): Promise<{ status: number; data: R }> {
    const params = (input.params ?? {}) as Record<string, unknown>;
    const path = route.path.replace(/:(\w+)/g, (_, name: string) =>
      encodeURIComponent(String(params[name])),
    );
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(input.query ?? {}))
      for (const one of Array.isArray(value) ? value : [value])
        if (one !== undefined) query.append(name, String(one));
    const answer = await fetch(
      `${this.base}${apiRoot}${path}${query.size ? `?${query}` : ""}`,
      {
        method: route.method,
        headers: {
          "X-Api-Key": this.#key,
          Accept: "application/json",
          ...(input.body !== undefined && {
            "Content-Type": "application/json",
          }),
        },
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
        signal: AbortSignal.any([this.#signal, AbortSignal.timeout(30_000)]),
      },
    );
    const text = await answer.text();
    if (!answer.ok) {
      const problem = parse(text) as
        { code?: string; detail?: string; title?: string } | undefined;
      throw new KestrelError(
        answer.status,
        problem?.code ?? "",
        problem?.detail || problem?.title || "",
      );
    }
    const data = text ? parse(text) : null;
    if (data === undefined)
      throw new Error(
        "kestrel sent an unreadable answer (decode response); is the base URL Kestrel's?",
      );
    return { status: answer.status, data: data as R };
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function majorMismatch(version: string, major: number): string {
  return `Kestrel ${version} speaks API v${major} but this plugin speaks v${apiMajor}; install the plugin release that matches Kestrel`;
}

/** The API version, or why the plugin cannot work with this Kestrel. */
export async function checkSystem(kestrel: Kestrel): Promise<string> {
  const { data } = await kestrel.call(getSystem);
  if (data.api_major !== apiMajor)
    throw new Error(majorMismatch(data.version, data.api_major));
  return data.version;
}

/** A Test connection of either capability, said for the admin. */
export async function testConnection(
  connection: Connection | undefined,
  signal: AbortSignal,
): Promise<{ ok: boolean; message: string }> {
  let kestrel: Kestrel;
  try {
    kestrel = new Kestrel(connection, signal);
  } catch (error) {
    return { ok: false, message: errorText(error) };
  }
  try {
    const { data } = await kestrel.call(getSystem);
    return data.api_major === apiMajor
      ? { ok: true, message: `Connected to Kestrel ${data.version}` }
      : { ok: false, message: majorMismatch(data.version, data.api_major) };
  } catch (error) {
    if (error instanceof KestrelError && error.status === 401)
      return { ok: false, message: "Kestrel rejected the API key" };
    return {
      ok: false,
      message: `Could not reach Kestrel: ${errorText(error)}`,
    };
  }
}

export function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size),
  );
}

/** A positive whole number, as Kestrel's ids and the outside ids are. */
export function positiveInt(text: string | undefined): number | undefined {
  const n = Number(text);
  return text && /^\d+$/.test(text) && Number.isSafeInteger(n) && n > 0
    ? n
    : undefined;
}
