// MSW handlers typed from the server's contract: `on(route, resolver)`, where `response(200).json(…)` takes the route's
// reply. A successful reply is also checked against the route's schema, so a mock cannot drift from the server.
import { http, HttpResponse } from "msw";
import type { Body, Params, Reply, Route } from "@contract/route.ts";
import type { Issue } from "@contract/schema.ts";
import { apiUrl } from "../api/v2";

type AnyRoute = Route<any, any, any, any>;
type ProblemBody = {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  errors?: { field: string; code: string; message: string }[];
};

type Given<T> = {
  params: Params<T>;
  request: Omit<Request, "json" | "clone"> & {
    json(): Promise<Body<T>>;
    clone(): Request;
  };
  response: {
    (status: 200 | 201 | 202): { json(reply: Reply<T>): Response };
    (status: 204): { empty(): Response };
    (status: "default"): {
      json(
        problem: ProblemBody,
        init: { status: number; headers?: Record<string, string> },
      ): Response;
    };
  };
};

export function on<T extends AnyRoute>(
  route: T,
  resolver: (given: Given<T>) => Response | Promise<Response>,
) {
  return http[route.method.toLowerCase() as "get"](
    apiUrl + route.path,
    ({ request, params }) => {
      const respond = (status: number | "default") => ({
        json(
          value: unknown,
          init?: { status: number; headers?: Record<string, string> },
        ) {
          if (status !== "default" && route.response) check(route, value);
          return HttpResponse.json(
            value as object,
            init ?? { status: status as number },
          );
        },
        empty: () => new HttpResponse(null, { status: 204 }),
      });
      const given = Object.fromEntries(
        Object.entries(params).map(([k, v]) => [
          k,
          /^\d+$/.test(String(v)) ? Number(v) : v,
        ]),
      );
      return resolver({
        params: given as Params<T>,
        request: request as unknown as Given<T>["request"],
        response: respond as Given<T>["response"],
      });
    },
  );
}

function check(route: AnyRoute, value: unknown) {
  const issues: Issue[] = [];
  route.response!.check(value, "", issues);
  if (issues.length)
    throw new Error(
      `the mocked reply of ${route.operationId} is not the contract's: ${issues.map((i) => i.message).join(", ")}`,
    );
}
