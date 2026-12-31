import { type Resource, route } from "./route.ts";

/**
 * GET /stream is Server-Sent Events: `changed` frames with a ChangedHint, and one snapshot frame per live state
 * (`jobs`, `activity`, `attention` with its count and worst severity, and those later pieces add), on connect and whenever it changes.
 */
export interface ChangedHint {
  resource: Resource;
  /** null when the hint is about the whole resource. */
  id: number | null;
}

/** The `search_finished` frame: the end of a Search now. */
export interface SearchFinished {
  search_id: string;
  title_id: number;
  version_id: number;
  title: string;
  upgrade: boolean;
  /** `nothing_to_upgrade`: an Upgrade search that had nothing to look for, so no indexer was asked. */
  outcome: "grabbed" | "none" | "nothing_to_upgrade" | "failed";
  /** The names of the Releases grabbed for the Version. */
  grabbed: string[];
  /** Why it failed. */
  error: string | null;
}

export const getStream = route({
  method: "GET",
  path: "/stream",
  operationId: "stream",
  summary: "Live state as Server-Sent Events",
  contentType: "text/event-stream",
});
