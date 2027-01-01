/**
 * Silo: one POST /api/v2/scan per changed folder, with an admin API key, which also reads every account's playback
 * history and watchlist, and what the key's own profiles marked or imported. Silo documents no cheap authenticated check, so `test` scans a path that is in no library:
 * Silo checks the key first, so any answer but a 401 or 403 proves the key works.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { baseUrl, json, sendMedia } from "../http.ts";
import {
  type Mark,
  markRef,
  type Play,
  type PlayHistory,
  type Watchlisted,
} from "../media-server.ts";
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

/** How often a rate-limited read is sent again before it gives up. */
const rateLimitTries = 20;

/**
 * A read that waits out Silo's rate limit: the first read of a history asks for every item in it, and would otherwise
 * stop after a few dozen each time. It waits as long as Silo says, or else longer each time, up to a minute.
 */
async function read(
  conn: Connection,
  path: string,
  extra: Parameters<typeof call>[3],
) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call(conn, path, {}, extra);
    } catch (error) {
      const limited = asPluginError(error);
      if (limited.code !== "rate_limited" || attempt === rateLimitTries)
        throw error;
      await sleep(
        limited.retryAfterMs || Math.min(60_000, 1000 * 2 ** attempt),
        undefined,
        { signal: extra.signal },
      );
    }
  }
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
  session_id?: string;
  user_id?: string | number;
  profile_id?: string | number;
  profile_name?: string;
  media_item_id?: string;
  media_file_id?: string | number | null;
  media_type?: string;
  ended_at?: string;
  season_number?: number | null;
  episode_number?: number | null;
  completed?: boolean;
  played_seconds?: number | null;
  duration_seconds?: number | null;
  source_resolution?: string | null;
}

interface CatalogItem {
  type?: string;
  season_number?: number;
  episode_number?: number;
  series_id?: string;
  tvdb_id?: string;
  tmdb_id?: string;
}

interface ProgressEntry {
  media_item_id?: string;
  position_seconds?: number;
  duration_seconds?: number;
  completed?: boolean;
  updated_at?: string;
}

interface Profile {
  id?: string;
  name?: string;
  is_primary?: boolean;
  is_child?: boolean;
  has_pin?: boolean;
  library_restrictions_enabled?: boolean;
  max_content_rating?: string;
}

async function profiles(
  conn: Connection,
  signal?: AbortSignal,
): Promise<Profile[]> {
  return (
    json<{ items?: Profile[] }>(
      await read(conn, "/api/v2/profiles", { signal }),
      notSilo,
    ).items ?? []
  );
}

// The profile catalog lookups act as. Silo's catalog answers only for a profile of the key's account: its primary
// profile, or else one that sees every library, so no parental limit hides an item.
async function profileOf(
  conn: Connection,
  signal?: AbortSignal,
): Promise<string> {
  const items = await profiles(conn, signal);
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
  const answer = await read(
    conn,
    `/api/v2/catalog/items/${encodeURIComponent(id)}`,
    { signal, profile, okStatuses: [404] },
  );
  return answer.status === 404
    ? null
    : json<CatalogItem>(
        answer,
        `Silo's answer for item ${id} was not what an item looks like`,
      );
}

/** Every item of a list. An answer that is not a page of one throws, so that a broken one never reads as empty. */
async function every<T>(
  conn: Connection,
  path: string,
  query: Record<string, string>,
  signal?: AbortSignal,
): Promise<T[]> {
  const items: T[] = [];
  let cursor = "";
  do {
    const params = new URLSearchParams(cursor ? { ...query, cursor } : query);
    const { items: found, page } = json<{
      items?: T[];
      page?: { has_more?: boolean; next_cursor?: string };
    }>(await read(conn, `${path}?${params}`, { signal }), notSilo);
    if (
      !Array.isArray(found) ||
      typeof page?.has_more !== "boolean" ||
      (page.has_more && !page.next_cursor)
    )
      throw new PluginError("unavailable", `Silo's answer for ${path} was cut`);
    items.push(...found);
    cursor = page.has_more ? page.next_cursor! : "";
  } while (cursor);
  return items;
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
        help: "A Silo admin API key (starts with sa_). It scans folders and reads every profile's playback history and watchlist, and what the profiles of its own account marked as watched.",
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

  // /api/v2/admin/playback-history lists the plays of every account, newest first. Silo cannot sort oldest first, so a
  // read that stopped short would lose the older plays: it reads every page from `since` on.
  async plays(conn, since, signal) {
    let through = 0;
    const newestFirst: Play[] = [];
    let cursor = "";
    do {
      const query = new URLSearchParams({ limit: String(historyPage) });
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
        await read(conn, `/api/v2/admin/playback-history?${query}`, {
          signal,
        }),
        notSilo,
      );
      for (const entry of body.items ?? []) {
        const at = Date.parse(entry.ended_at ?? "");
        if (Number.isNaN(at)) continue;
        through = Math.max(through, at);
        const { session_id: ref, media_item_id: itemKey } = entry;
        const kind = entry.media_type;
        const season = entry.season_number ?? null;
        const episode = entry.episode_number ?? null;
        if (!ref || !itemKey || (kind !== "movie" && kind !== "episode"))
          continue;
        if (kind === "episode" && (season === null || episode === null))
          continue;
        newestFirst.push({
          ref,
          endedAt: at,
          account: String(entry.user_id ?? ""),
          profile: String(entry.profile_id ?? ""),
          profileName: entry.profile_name ?? "",
          kind,
          itemKey,
          season: kind === "episode" ? season : null,
          episode: kind === "episode" ? episode : null,
          completed: entry.completed === true,
          playedSeconds: entry.played_seconds ?? null,
          durationSeconds: entry.duration_seconds ?? null,
          fileKey:
            entry.media_file_id == null ? null : String(entry.media_file_id),
          resolution: entry.source_resolution || null,
        });
      }
      cursor = body.page?.has_more ? (body.page.next_cursor ?? "") : "";
    } while (cursor);
    return { items: newestFirst.reverse(), through };
  },

  // What a profile has marked as watched or imported is not in the playback history. Silo gives it only for the
  // profiles of the API key's own account. All of it is read each time: an import can carry old dates.
  async marks(conn, signal) {
    const marks: Mark[] = [];
    for (const profile of await profiles(conn, signal)) {
      if (!profile.id) continue;
      let cursor = "";
      do {
        const query = new URLSearchParams({ limit: String(historyPage) });
        if (cursor) query.set("cursor", cursor);
        const body = json<{
          items?: ProgressEntry[];
          page?: { has_more?: boolean; next_cursor?: string };
        }>(
          await read(conn, `/api/v2/progress?${query}`, {
            signal,
            profile: profile.id,
          }),
          notSilo,
        );
        for (const entry of body.items ?? []) {
          const at = Date.parse(entry.updated_at ?? "");
          const itemKey = entry.media_item_id;
          if (Number.isNaN(at) || !itemKey) continue;
          if (!entry.completed && !entry.position_seconds) continue;
          marks.push({
            ref: `${markRef}${profile.id}:${itemKey}`,
            at,
            profile: profile.id,
            profileName: profile.name ?? "",
            itemKey,
            completed: entry.completed === true,
            playedSeconds: entry.position_seconds ?? null,
            durationSeconds: entry.duration_seconds ?? null,
          });
        }
        cursor = body.page?.has_more ? (body.page.next_cursor ?? "") : "";
      } while (cursor);
    }
    return marks;
  },

  // An admin key may ask for the catalog as any profile of any account sees it (Silo's docs/admin-users-api.md, "Catalog
  // and libraries"). The rule finds all that is on its watchlist; `source=watchlist` leaves out shows it has finished.
  async watchlist(conn, signal) {
    const found: Watchlisted[] = [];
    const limit = String(historyPage);
    const accounts = "/api/v2/admin/users";
    const groups = JSON.stringify([
      {
        match: "all",
        rules: [{ field: "in_watchlist", op: "is", value: true }],
      },
    ]);
    for (const { id } of await every<{ id: string }>(
      conn,
      accounts,
      { limit },
      signal,
    )) {
      const ofAccount = `${accounts}/${encodeURIComponent(id)}/profiles`;
      for (const profile of await every<{ id: string }>(
        conn,
        ofAccount,
        {},
        signal,
      ))
        for (const item of await every<CatalogItem>(
          conn,
          `${ofAccount}/${encodeURIComponent(profile.id)}/catalog`,
          { type: "video", groups, limit },
          signal,
        )) {
          if (item.type !== "movie" && item.type !== "series")
            throw new PluginError(
              "unavailable",
              "Silo's watchlist holds something that is no movie or series",
            );
          found.push({
            kind: item.type,
            tmdbId: Number(item.tmdb_id) || null,
            tvdbId: Number(item.tvdb_id) || null,
          });
        }
    }
    return found;
  },

  catalog(conn, signal) {
    let profile = "";
    return async (key) => {
      profile ||= await profileOf(conn, signal);
      const found = await item(conn, profile, key, signal);
      return (
        found && {
          showKey: found.series_id || null,
          tmdbId: Number(found.tmdb_id) || null,
          tvdbId: Number(found.tvdb_id) || null,
          kind:
            found.type === "movie" || found.type === "episode"
              ? found.type
              : null,
          season: found.season_number ?? null,
          episode: found.episode_number ?? null,
        }
      );
    };
  },
};
