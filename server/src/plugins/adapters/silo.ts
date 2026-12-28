/**
 * Silo: one POST /api/v2/scan per changed folder, with an admin API key, which also reads every account's playback
 * history for Watch-ahead. Silo documents no cheap authenticated check, so `test` scans a path that is in no library:
 * Silo checks the key first, so any answer but a 401 or 403 proves the key works.
 */
import { baseUrl, json, sendMedia } from "../http.ts";
import type { Play, PlayHistory } from "../media-server.ts";
import {
  asPluginError,
  type Connection,
  PluginError,
  textOf,
} from "../plugin.ts";

const probePath = "/kestrel-connection-test";
/** Silo's largest page. */
const historyPage = 200;
const notSilo = "that is not a Silo server (is the URL right?)";

function call(
  conn: Connection,
  path: string,
  init: RequestInit,
  extra: { signal?: AbortSignal; okStatuses?: number[]; profile?: string },
) {
  const key = textOf(conn, "api_key");
  const headers = {
    Authorization: `Bearer ${key}`,
    Accept: "application/json",
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...(extra.profile ? { "X-Profile-Id": extra.profile } : {}),
  };
  return sendMedia({
    url: `${baseUrl(conn)}${path}`,
    init: { ...init, headers },
    name: "Silo",
    signal: extra.signal,
    okStatuses: extra.okStatuses,
  });
}

const scan = (
  conn: Connection,
  path: string,
  signal?: AbortSignal,
  okStatuses?: number[],
) =>
  call(
    conn,
    "/api/v2/scan",
    { method: "POST", body: JSON.stringify({ path }) },
    { signal, okStatuses },
  );

interface HistoryEntry {
  media_item_id?: string;
  media_type?: string;
  ended_at?: string;
  season_number?: number | null;
  episode_number?: number | null;
}

interface CatalogItem {
  series_id?: string;
  tvdb_id?: string;
  tmdb_id?: string;
  imdb_id?: string;
}

interface Profile {
  id?: string;
  is_primary?: boolean;
  is_child?: boolean;
  has_pin?: boolean;
  library_restrictions_enabled?: boolean;
  max_content_rating?: string;
}

// The profile catalog lookups act as. Silo's catalog answers only for a profile of the key's account: its primary
// profile, or else one that sees every library, so no parental limit hides an item.
async function profileOf(
  conn: Connection,
  signal?: AbortSignal,
): Promise<string> {
  const { items = [] } = json<{ items?: Profile[] }>(
    await call(conn, "/api/v2/profiles", {}, { signal }),
    notSilo,
  );
  const profile =
    items.find((p) => p.is_primary && p.id) ??
    items.find(
      (p) =>
        p.id &&
        !p.is_child &&
        !p.has_pin &&
        !p.library_restrictions_enabled &&
        !p.max_content_rating,
    );
  if (!profile?.id)
    throw new PluginError(
      "unavailable",
      "the Silo API key's account has no profile that sees every library",
    );
  return profile.id;
}

/** null when Silo no longer has the item. */
async function item(
  conn: Connection,
  profile: string,
  id: string,
  signal?: AbortSignal,
): Promise<CatalogItem | null> {
  const answer = await call(
    conn,
    `/api/v2/catalog/items/${encodeURIComponent(id)}`,
    {},
    { signal, profile, okStatuses: [404] },
  );
  return answer.status === 404
    ? null
    : json<CatalogItem>(
        answer,
        `Silo's answer for item ${id} was not what an item looks like`,
      );
}

export const silo: PlayHistory = {
  manifest: {
    id: "silo",
    name: "Silo",
    contract: "media_server.v1",
    version: "1",
    fields: [
      {
        key: "url",
        label: "URL",
        type: "url",
        required: true,
        help: "Where Kestrel reaches Silo, e.g. http://silo:8080.",
      },
      {
        key: "api_key",
        label: "Admin API key",
        type: "secret",
        required: true,
        help: "A Silo admin API key (starts with sa_). It scans folders and reads every account's playback history for Watch-ahead.",
      },
    ],
  },

  async test(conn, signal) {
    await scan(conn, probePath, signal, [400, 404, 422]);
    return { message: "Silo accepted the API key" };
  },

  async refresh(conn, changes, signal) {
    let first: unknown;
    for (const change of changes) {
      try {
        await scan(conn, change.path, signal);
      } catch (error) {
        signal?.throwIfAborted();
        // A rate limit ends the batch: the host waits and sends it all again, and scans are idempotent.
        if (asPluginError(error).code === "rate_limited") throw error;
        first ??= error;
      }
    }
    if (first) throw first;
  },

  // /api/v2/admin/playback-history lists the finished plays of every account, newest first. Silo cannot sort oldest
  // first, so a read that stopped short would lose the older plays: it reads every page from `since` on.
  async plays(conn, since, signal) {
    let through = 0;
    let profile = "";
    const shows = new Map<string, string>(); // episode item id to its show's id, "" when unknown
    const newestFirst: Play[] = [];
    let cursor = "";
    do {
      const query = new URLSearchParams({
        limit: String(historyPage),
        completed: "true",
      });
      if (since)
        query.set(
          "ended_after",
          new Date(since).toISOString().replace(/\.\d+Z$/, "Z"),
        );
      if (cursor) query.set("cursor", cursor);
      const body = json<{
        items?: HistoryEntry[];
        page?: { has_more?: boolean; next_cursor?: string };
      }>(
        await call(
          conn,
          `/api/v2/admin/playback-history?${query}`,
          {},
          { signal },
        ),
        notSilo,
      );
      for (const entry of body.items ?? []) {
        const at = Date.parse(entry.ended_at ?? "");
        if (Number.isNaN(at)) continue;
        through = Math.max(through, at);
        const {
          media_item_id: id,
          season_number: season,
          episode_number: episode,
        } = entry;
        if (
          entry.media_type !== "episode" ||
          !id ||
          season == null ||
          episode == null
        )
          continue;
        let show = shows.get(id);
        if (show === undefined) {
          profile ||= await profileOf(conn, signal);
          show = (await item(conn, profile, id, signal))?.series_id ?? "";
          shows.set(id, show);
        }
        if (show)
          newestFirst.push({ viewedAt: at, showKey: show, season, episode });
      }
      cursor = body.page?.has_more ? (body.page.next_cursor ?? "") : "";
    } while (cursor);
    return { items: newestFirst.reverse(), through };
  },

  async showGuids(conn, showKey, signal) {
    const found = await item(
      conn,
      await profileOf(conn, signal),
      showKey,
      signal,
    );
    if (!found)
      throw new PluginError("not_found", `Silo has no item ${showKey}`);
    const ids = {
      tvdb: found.tvdb_id,
      tmdb: found.tmdb_id,
      imdb: found.imdb_id,
    };
    return Object.entries(ids).flatMap(([scheme, id]) =>
      id ? [`${scheme}://${id}`] : [],
    );
  },
};
