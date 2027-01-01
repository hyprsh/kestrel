import type { Schema } from "./schema.ts";

/** What a `changed` frame on the stream tells a client to refetch. */
export type Resource =
  | "adoption"
  | "attention"
  | "blocklist"
  | "grab"
  | "log"
  | "music"
  | "queue"
  | "request"
  | "search"
  | "title"
  | "youtube";

export interface Route<P = unknown, Q = unknown, B = unknown, R = unknown> {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Below /api/v2, with `:name` for a path parameter. */
  path: string;
  operationId: string;
  summary: string;
  /** Who may call it without logging in: nobody, anybody, or anybody until an account exists. */
  public?: "always" | "until_setup";
  params?: Schema<P>;
  query?: Schema<Q>;
  body?: Schema<B>;
  /** For a reply that is not JSON, such as an image: the handler returns a Response. */
  contentType?: string;
  /** Left out for a route that answers with no body. */
  response?: Schema<R>;
  /** 200 with a response, 204 without one, unless said otherwise. */
  status?: number;
}

export function route<
  P = undefined,
  Q = undefined,
  B = undefined,
  R = undefined,
>(spec: Route<P, Q, B, R>): Route<P, Q, B, R> {
  return spec;
}

export type Params<T> =
  T extends Route<infer P, unknown, unknown, unknown> ? P : never;
export type Query<T> =
  T extends Route<unknown, infer Q, unknown, unknown> ? Q : never;
export type Body<T> =
  T extends Route<unknown, unknown, infer B, unknown> ? B : never;
export type Reply<T> =
  T extends Route<unknown, unknown, unknown, infer R> ? R : never;

export const apiMajor = 2;
export const apiRoot = `/api/v${apiMajor}`;
