import { getRequest, listRequests } from "@contract/requests.ts";
import type { Request, RequestSlot } from "../api/requests";
import { server } from "./server";
import { on } from "./v2";

const hoursAgo = (h: number) =>
  new Date(Date.now() - h * 3_600_000).toISOString();

/** A Slot of a Request, still searching for its Version 11. */
export const requestSlot = (over: Partial<RequestSlot> = {}): RequestSlot => ({
  slot: "hd",
  profile: "hd-primary",
  version_id: 11,
  status: "queued",
  status_label: "Searching",
  stalled: false,
  download: null,
  ...over,
});

/** Anna's Request via Silo, two hours ago, for the Movie Paddington (Title 5) in HD. */
export const request = (over: Partial<Request> = {}): Request => ({
  id: 1,
  source: "silo",
  source_request_id: "r-1",
  requester: { id: "u-1", name: "Anna" },
  outcome: "accepted",
  reject_reason: null,
  title_id: 5,
  title: "Paddington",
  has_poster: false,
  seasons: [],
  created_at: hoursAgo(2),
  slots: [requestSlot()],
  ...over,
});

/** The server's shape of a fixture Request. */
export const rawRequest = ({ slots, ...r }: Request) => ({
  ...r,
  resolutions: slots.map(({ slot, profile, ...rest }) => ({
    ...rest,
    resolution: slot,
    profile_key: profile,
  })),
});

/** GET /requests/{id} serving the one of `items` asked for. */
export const oneRequest = (items: Request[]) =>
  on(getRequest, ({ params, response }) =>
    response(200).json(
      rawRequest(items.find((x) => x.id === Number(params.id))!),
    ),
  );

/**
 * GET /requests serving `items` newest first, `limit` at a time, as matching every filter (the
 * server filters). It records each call's query so a test can see what was asked for.
 */
export function fakeRequests(items: Request[], total = items.length) {
  const queries: URLSearchParams[] = [];
  server.use(
    on(listRequests, ({ request: r, response }) => {
      const q = new URL(r.url).searchParams;
      queries.push(q);
      const from = Number(q.get("cursor") ?? 0);
      const to = from + Number(q.get("limit") ?? 100);
      return response(200).json({
        items: items.slice(from, to).map(rawRequest),
        next_cursor: to < items.length ? String(to) : null,
        total,
      });
    }),
  );
  return queries;
}
