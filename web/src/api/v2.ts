// The client of the server's API, typed from its contract.
import {
  apiRoot,
  type Body,
  type Params,
  type Query,
  type Reply,
  type Route,
} from "@contract/route.ts";
import { failure } from "./errors";

/**
 * The API root. index.html carries a <base href> set by the server to KESTREL_BASE_URL, so resolving against it works
 * under any prefix.
 */
export const apiUrl = new URL(apiRoot.slice(1), document.baseURI).href;

type Part<K extends string, V> = [V] extends [undefined]
  ? unknown
  : undefined extends V
    ? { [P in K]?: V }
    : object extends V
      ? { [P in K]?: V }
      : { [P in K]: V };
/** What a call of the route `T` takes: its path parameters, query and body, each only where it has one. */
export type Input<T> = Part<"params", Params<T>> &
  Part<"query", Query<T>> &
  Part<"body", Body<T>>;
/** Ends the request, so that the server can stop too. */
type Ends = { signal?: AbortSignal };
type Args<T> =
  object extends Input<T>
    ? [input?: Input<T> & Ends]
    : [input: Input<T> & Ends];

type Loose = {
  params?: Record<string, string | number>;
  query?: Record<string, unknown>;
  body?: unknown;
  signal?: AbortSignal;
};

/** The URL of a route with its parameters filled in. */
function urlOf(route: Route, { params, query }: Loose = {}): string {
  const url = new URL(
    apiUrl +
      route.path.replace(/:(\w+)/g, (_, name: string) =>
        encodeURIComponent(params![name]),
      ),
  );
  for (const [key, value] of Object.entries(query ?? {})) {
    for (const one of Array.isArray(value) ? value : [value])
      if (one !== undefined) url.searchParams.append(key, String(one));
  }
  return url.href;
}

/** Calls a route. Anything but success throws an ApiError. */
export async function call<T extends Route<any, any, any, any>>(
  route: T,
  ...[input]: Args<T>
): Promise<Reply<T>> {
  const given = (input ?? {}) as Loose;
  const response = await fetch(urlOf(route, given), {
    method: route.method,
    // The server refuses state-changing requests that are not JSON (CSRF rule), so say so on every call.
    headers: { "Content-Type": "application/json" },
    body: given.body === undefined ? undefined : JSON.stringify(given.body),
    signal: given.signal,
  });
  if (!response.ok)
    throw failure(await response.json().catch(() => undefined), response);
  return (
    response.status === 204 || !route.response
      ? undefined
      : await response.json()
  ) as Reply<T>;
}
