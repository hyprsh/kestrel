/**
 * Plex. It refreshes a library section, so the adapter finds the section whose location holds the folder and asks for a
 * partial scan of that folder.
 */
import { baseUrl, json, sendMedia } from "../http.ts";
import type { MediaServer } from "../media-server.ts";
import {
  asPluginError,
  type Connection,
  PluginError,
  textOf,
} from "../plugin.ts";

interface Section {
  key: string;
  Location?: { path: string }[];
}

function get(conn: Connection, path: string, signal?: AbortSignal) {
  const token = textOf(conn, "token");
  return sendMedia({
    url: `${baseUrl(conn)}${path}`,
    init: { headers: { "X-Plex-Token": token, Accept: "application/json" } },
    signal,
    name: "Plex",
  });
}

async function sections(
  conn: Connection,
  signal?: AbortSignal,
): Promise<Section[]> {
  const wrong = "that is not a Plex server (is the URL right?)";
  const out = json<{ MediaContainer?: { Directory?: Section[] } }>(
    await get(conn, "/library/sections", signal),
    wrong,
  );
  if (!out.MediaContainer) throw new PluginError("unavailable", wrong);
  return out.MediaContainer.Directory ?? [];
}

/** Whether `path` is `dir` or lies below it. */
function within(dir: string, path: string): boolean {
  const trimmed = dir.replace(/\/+$/, "");
  return path === trimmed || path.startsWith(`${trimmed}/`);
}

export const plex: MediaServer = {
  music: true,
  manifest: {
    id: "plex",
    name: "Plex",
    contract: "media_server.v1",
    version: "1",
    fields: [
      {
        key: "url",
        label: "URL",
        type: "url",
        required: true,
        help: "Where Kestrel reaches Plex, e.g. http://plex:32400.",
      },
      {
        key: "token",
        label: "Token",
        type: "secret",
        required: true,
        help: "A Plex token (X-Plex-Token) of an account that may scan libraries.",
      },
    ],
  },

  async test(conn, signal) {
    const count = (await sections(conn, signal)).length;
    return {
      message: `Plex (${count} library section${count === 1 ? "" : "s"})`,
    };
  },

  async refresh(conn, changes, signal) {
    const all = await sections(conn, signal);
    const missing: string[] = [];
    let first: unknown;
    for (const change of changes) {
      const section = all.findLast((s) =>
        s.Location?.some((l) => within(l.path, change.path)),
      );
      if (!section) {
        missing.push(change.path);
        continue;
      }
      try {
        await get(
          conn,
          `/library/sections/${encodeURIComponent(section.key)}/refresh?${new URLSearchParams({ path: change.path })}`,
          signal,
        );
      } catch (error) {
        signal?.throwIfAborted();
        // The host waits and sends the batch again.
        if (asPluginError(error).code === "rate_limited") throw error;
        first ??= error;
      }
    }
    if (first) throw first;
    if (missing.length)
      throw new PluginError(
        "not_found",
        `no Plex library section contains ${missing.join(", ")}`,
      );
  },
};
