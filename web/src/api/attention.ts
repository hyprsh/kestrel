// Needs attention and the system status (the Health screen): GET /attention, GET /system/status, and the
// actions the server builds for each row.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getAttention, getSystemStatus } from "@contract/health.ts";
import type { Reply } from "@contract/route.ts";
import { failure } from "./errors";
import { apiUrl, call } from "./v2";

export type AttentionRow = Reply<typeof getAttention>["rows"][number];
export type AttentionAction = AttentionRow["actions"][number];
export type SystemStatus = Reply<typeof getSystemStatus>;

/** Kept live by the stream: an `attention` frame or hint invalidates this (live/stream.ts). */
export function useAttention() {
  return useQuery({
    queryKey: ["attention"],
    queryFn: () => call(getAttention),
  });
}

export function useStatus() {
  return useQuery({
    queryKey: ["status"],
    queryFn: () => call(getSystemStatus),
  });
}

/**
 * What an action answered: a plugin test reports `ok` and `message`; most others
 * answer 204 or an object without them, and `ok` is then null (there was no verdict).
 */
export type ActionResult = { message: string | null; ok: boolean | null };

/**
 * Runs an API action the server built. The path is relative to the API root and
 * the server decides everything about the call, so the SPA needs no code per kind of row.
 * GET actions are not API calls; they open an SPA path (see `Shell`).
 */
export function useRunAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: AttentionAction): Promise<ActionResult> => {
      const res = await fetch(`${apiUrl}${a.path}`, {
        method: a.method,
        headers: { "Content-Type": "application/json" },
        body: a.body ? JSON.stringify(a.body) : undefined,
      });
      if (!res.ok) throw failure(await res.json().catch(() => undefined), res);
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;
      return {
        message: body?.message ?? null,
        ok: typeof body?.ok === "boolean" ? body.ok : null,
      };
    },
    // An action can change anything the screen shows; refetch the lot.
    onSettled: () => qc.invalidateQueries(),
  });
}
