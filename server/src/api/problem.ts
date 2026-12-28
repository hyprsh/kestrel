import type { Issue } from "./contract/schema.ts";

export interface FieldError {
  field: string;
  code: string;
  message: string;
}

/** An RFC 9457 problem. A handler throws it; the router answers with it. */
export class Problem extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
    readonly extra: { errors?: FieldError[]; retryAfter?: number } = {},
  ) {
    super(`${code}: ${detail}`);
  }

  response(): Response {
    const headers = new Headers({ "Content-Type": "application/problem+json" });
    if (this.extra.retryAfter)
      headers.set("Retry-After", String(Math.ceil(this.extra.retryAfter)));
    const title = (reasons[this.status] ?? "error").toLowerCase();
    const body = {
      type: "about:blank",
      title,
      status: this.status,
      code: this.code,
      detail: this.detail,
      ...(this.extra.errors && { errors: this.extra.errors }),
    };
    return new Response(JSON.stringify(body), { status: this.status, headers });
  }
}

const reasons: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
};

export function invalidFields(issues: Issue[] | FieldError[]): Problem {
  return new Problem(422, "validation", issues[0]!.message, { errors: issues });
}

export const notFound = (detail: string) =>
  new Problem(404, "not_found", detail);
export const conflict = (detail: string) =>
  new Problem(409, "conflict", detail);
