import { promisify } from "node:util";
import { gzip } from "node:zlib";
import {
  apiRoot,
  type Body,
  type Params,
  type Query,
  type Reply,
  type Resource,
  type Route,
} from "./contract/route.ts";
import type { Issue, Schema } from "./contract/schema.ts";
import { invalidFields, notFound, Problem } from "./problem.ts";
import { type Trigger, withTrigger } from "../history/trigger.ts";
import { acceptsGzip } from "../web.ts";

/** Who is calling. */
export type Principal = {
  method: "session" | "proxy" | "api_key";
  name: string;
};

export interface Guard {
  /** The caller, or null when there is no login. Throws a Problem for a bad or throttled credential. */
  /** `headers` go on the answer whatever it is, so a guard can renew a session cookie. */
  authenticate(
    request: Request,
    client: string,
    headers: Headers,
  ): Promise<Principal | null> | Principal | null;
  accountExists(): boolean;
}

export interface Context<P, Q, B> {
  params: P;
  query: Q;
  body: B;
  request: Request;
  /** The socket's address. */
  client: string;
  /** null only on a public route. */
  principal: Principal | null;
  /** Set on the answer, for cookies. */
  headers: Headers;
  /** Set for a success that is not the route's usual status. */
  status?: number;
  /** Lets the answer stay open for as long as it likes, as the event stream does. */
  noTimeout(): void;
}

export interface Handler {
  route: Route;
  /** Sent to the open streams after a successful call. */
  hints: Resource[];
  run(context: Context<unknown, unknown, unknown>): unknown;
}

// A route with no response body need not return anything.
type Answer<T> = (Reply<T> extends undefined ? void : Reply<T>) | Response;

export function handle<T extends Route>(
  route: T,
  run: (
    context: Context<Params<T>, Query<T>, Body<T>>,
  ) => Answer<T> | Promise<Answer<T>>,
  hints: Resource[] = [],
): Handler {
  return { route, run, hints };
}

export interface RouterOptions {
  /** "" or "/prefix". */
  baseUrl: string;
  guard: Guard;
  handlers: Handler[];
  changed?: (resource: Resource) => void;
}

type BunHandler = (
  request: Bun.BunRequest,
  server: Bun.Server<undefined>,
) => Promise<Response>;

/** The handlers as Bun.serve routes under {base}/api/v2. */
export function apiRoutes({
  baseUrl,
  guard,
  handlers,
  changed,
}: RouterOptions): Record<
  string,
  Partial<Record<Route["method"], BunHandler>>
> {
  const routes: Record<
    string,
    Partial<Record<Route["method"], BunHandler>>
  > = {};
  for (const handler of handlers) {
    const path = `${baseUrl}${apiRoot}${handler.route.path}`;
    const methods = (routes[path] ??= {});
    if (methods[handler.route.method])
      throw new Error(`two handlers for ${handler.route.method} ${path}`);
    methods[handler.route.method] = async (request, server) => {
      const headers = new Headers();
      let response: Response;
      try {
        const client = server.requestIP(request)?.address ?? "";
        response = await answer(
          handler,
          guard,
          request,
          { client, headers, noTimeout: () => server.timeout(request, 0) },
          changed,
        );
      } catch (error) {
        // Who asked has left, and took the work along.
        const left =
          request.signal.aborted &&
          error instanceof Error &&
          error.name === "AbortError";
        if (!(error instanceof Problem) && !left)
          console.error(`${handler.route.operationId} failed:`, error);
        response = (
          error instanceof Problem
            ? error
            : new Problem(500, "internal", "internal error")
        ).response();
      }
      for (const [name, value] of headers) response.headers.append(name, value);
      return response;
    };
  }
  return routes;
}

type Call = Pick<
  Context<unknown, unknown, unknown>,
  "client" | "headers" | "noTimeout"
>;

async function answer(
  handler: Handler,
  guard: Guard,
  request: Bun.BunRequest,
  call: Call,
  changed?: (resource: Resource) => void,
): Promise<Response> {
  const { route } = handler;
  const principal = await guard.authenticate(
    request,
    call.client,
    call.headers,
  );
  // An API key needs no session and is exempt from the CSRF rules: a browser never sends it on its own.
  if (principal?.method !== "api_key") checkOrigin(request);
  if (!principal) {
    const open =
      route.public === "always" ||
      (route.public === "until_setup" && !guard.accountExists());
    if (!open) {
      throw guard.accountExists()
        ? new Problem(401, "unauthenticated", "log in first")
        : new Problem(401, "setup_required", "create the admin account first");
    }
  }

  // The path first: one that names nothing is not found, whatever else is wrong.
  const pathIssues: Issue[] = [];
  const params =
    route.params &&
    route.params.check(
      fromStrings(route.params, request.params),
      "",
      pathIssues,
    );
  if (pathIssues.length) throw notFound("no such resource");

  const issues: Issue[] = [];
  const context: Context<unknown, unknown, unknown> = {
    ...call,
    params,
    query:
      route.query &&
      route.query.check(
        fromQuery(route.query, new URL(request.url).searchParams),
        "",
        issues,
      ),
    body:
      route.body &&
      route.body.check(await readJson(request, route.body), "", issues),
    request,
    principal,
  };
  if (issues.length) throw invalidFields(issues);

  const via = route.operationId;
  const trigger: Trigger =
    principal?.method === "api_key"
      ? { kind: "api_key", actor: null, via }
      : { kind: "person", actor: principal?.name ?? null, via };
  const result = await withTrigger(trigger, async () => handler.run(context));
  for (const resource of handler.hints) changed?.(resource);

  if (result instanceof Response) return result;
  const status = context.status ?? route.status ?? (route.response ? 200 : 204);
  if (!route.response) return new Response(null, { status });
  if (route.method !== "GET") return Response.json(result, { status });
  return readAnswer(request, result, status);
}

const gzipAsync = promisify(gzip);
/** Smaller answers fit in a packet or so as they are. */
const gzipFrom = 1024;

/**
 * Only what a GET reads is gzipped. The size of a gzipped answer can give away a secret in it (BREACH), and no GET
 * returns one: what does, such as a new API key, answers a write.
 */
async function readAnswer(
  request: Request,
  result: unknown,
  status: number,
): Promise<Response> {
  const json = Buffer.from(JSON.stringify(result));
  const headers = new Headers({
    "Content-Type": "application/json;charset=utf-8",
  });
  if (json.length < gzipFrom) return new Response(json, { status, headers });
  headers.set("Vary", "Accept-Encoding");
  if (!acceptsGzip(request)) return new Response(json, { status, headers });
  headers.set("Content-Encoding", "gzip");
  // Off the main thread. Above level 3 the whole library shrinks little more and takes half as long again.
  return new Response(await gzipAsync(json, { level: 3 }), { status, headers });
}

// Writes must be JSON and, from a browser, from this origin: Origin's host[:port] must equal Host. The scheme is
// ignored so a TLS-terminating proxy works. SameSite=Lax on the cookie covers the rest.
function checkOrigin(request: Request): void {
  if (request.method === "GET" || request.method === "HEAD") return;
  const refuse = (detail: string) =>
    new Problem(403, "forbidden_origin", detail);
  const type = request.headers
    .get("Content-Type")
    ?.split(";")[0]!
    .trim()
    .toLowerCase();
  if (type !== "application/json")
    throw refuse("state-changing requests must be application/json");
  const origin = request.headers.get("Origin");
  if (
    origin &&
    URL.parse(origin)?.host.toLowerCase() !==
      request.headers.get("Host")?.toLowerCase()
  )
    throw refuse("Origin does not match Host");
}

async function readJson(
  request: Request,
  schema: Schema<unknown>,
): Promise<unknown> {
  const text = await request.text();
  if (!text && "optional" in schema) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new Problem(400, "validation", "the body is not JSON");
  }
}

// Path and query values arrive as text. Each is read as the type its schema names, and left as text when it is not one,
// so the check says what is wrong with it.
function fromString(json: Record<string, unknown>, value: string): unknown {
  if (json.type === "integer")
    return /^-?\d+$/.test(value) ? Number(value) : value;
  if (json.type === "boolean")
    return value === "true" ? true : value === "false" ? false : value;
  return value;
}

const properties = (schema: Schema<unknown>) =>
  schema.json.properties as Record<string, Record<string, unknown>>;

function fromStrings(
  schema: Schema<unknown>,
  values: Record<string, string>,
): Record<string, unknown> {
  const fields = properties(schema);
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      fromString(fields[key] ?? {}, value),
    ]),
  );
}

function fromQuery(
  schema: Schema<unknown>,
  search: URLSearchParams,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, json] of Object.entries(properties(schema))) {
    const values = search.getAll(key);
    if (!values.length) continue;
    out[key] =
      json.type === "array"
        ? values.map((value) =>
            fromString(json.items as Record<string, unknown>, value),
          )
        : fromString(json, values[0]!);
  }
  return out;
}
