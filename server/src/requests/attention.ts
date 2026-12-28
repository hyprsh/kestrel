// Needs attention's rows for Requests Silo stopped asking about: built from what is there now.
import type { attentionRow } from "../api/contract/health.ts";
import type { Infer } from "../api/contract/schema.ts";
import { iso } from "../api/system.ts";
import type { Requests } from "./requests.ts";

/** Silo retries a failed Fulfill 10 times over about 6 hours, holding each try for 10 minutes; quiet for longer than that, it has stopped. */
export const siloSilenceMs = (6 * 60 + 10) * 60_000;
export const quietRow = "silo-silent-";

export function quietRows(
  requests: Pick<Requests, "quiet">,
  now: () => number = Date.now,
): Infer<typeof attentionRow>[] {
  return requests
    .quiet("silo", now() - siloSilenceMs)
    .map(({ request, lastAsked }) => {
      const id = `${quietRow}${request.id}`;
      const about = request.title
        ? `${request.title} for ${request.requester.name}`
        : request.requester.name;
      return {
        id,
        severity: "warning",
        kind: "silo_silent",
        message: `Silo stopped asking about the Request for ${about}. It may have been cancelled in Silo.`,
        since: iso(lastAsked + siloSilenceMs),
        count: 1,
        subject: {
          title_id: request.title_id,
          version_id: null,
          grab_id: null,
          plugin_instance_id: null,
        },
        actions: [
          {
            key: "open",
            label: "Show the Request",
            method: "GET",
            path: `/requests?q=${encodeURIComponent(`status:open source:silo "${(request.title ?? "").replaceAll('"', "")}"`)}`,
            body: null,
            confirm: null,
          },
          {
            key: "end",
            label: "End Request",
            method: "POST",
            path: `/requests/${request.id}/end`,
            body: null,
            confirm:
              "End this Request? Silo no longer asks about it. It ends as a rejected Request does; the Title and any files stay.",
          },
          {
            key: "dismiss",
            label: "Dismiss",
            method: "POST",
            path: `/attention/${id}/dismiss`,
            body: null,
            confirm: null,
          },
        ],
      };
    });
}
