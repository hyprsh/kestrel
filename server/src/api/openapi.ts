import { apiRoot, type Route } from "./contract/route.ts";

/** openapi.json, for outside scripts: the contract's routes and schemas. */
export function openapi(
  routes: Route[],
  info: { version: string; baseUrl: string },
) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of routes) {
    const parameters = [
      ...parametersOf(route.params?.json, "path"),
      ...parametersOf(route.query?.json, "query"),
    ];
    const status = route.status ?? (route.response ? 200 : 204);
    const path = (paths[route.path.replace(/:(\w+)/g, "{$1}")] ??= {});
    path[route.method.toLowerCase()] = {
      operationId: route.operationId,
      summary: route.summary,
      ...(route.public === "always" && { security: [] }),
      ...(parameters.length && { parameters }),
      ...(route.body && {
        requestBody: {
          required: !("optional" in route.body),
          content: { "application/json": { schema: route.body.json } },
        },
      }),
      responses: {
        [status]: {
          description: "OK",
          ...(route.response && {
            content: { "application/json": { schema: route.response.json } },
          }),
          ...(route.contentType && { content: { [route.contentType]: {} } }),
        },
        default: {
          description: "An RFC 9457 problem",
          content: { "application/problem+json": {} },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Kestrel API", version: info.version },
    servers: [{ url: `${info.baseUrl}${apiRoot}` }],
    security: [{ session: [] }, { apiKey: [] }],
    components: {
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "kestrel_session" },
        apiKey: { type: "apiKey", in: "header", name: "X-Api-Key" },
      },
    },
    paths,
  };
}

function parametersOf(
  json: Record<string, unknown> | undefined,
  where: "path" | "query",
) {
  const required = (json?.required ?? []) as string[];
  return Object.entries(
    (json?.properties ?? {}) as Record<string, unknown>,
  ).map(([name, schema]) => ({
    name,
    in: where,
    required: required.includes(name),
    schema,
  }));
}
