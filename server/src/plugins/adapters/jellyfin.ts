/** Jellyfin, told which folders changed with POST /Library/Media/Updated. */
import { baseUrl, json, sendMedia } from "../http.ts";
import type { MediaServer } from "../media-server.ts";
import { type Connection, PluginError, textOf } from "../plugin.ts";

function call(
  conn: Connection,
  path: string,
  init: RequestInit = {},
  signal?: AbortSignal,
) {
  const key = textOf(conn, "api_key");
  const headers = {
    Authorization: `MediaBrowser Token="${key}"`,
    ...(init.body ? { "Content-Type": "application/json" } : {}),
  };
  return sendMedia({
    url: `${baseUrl(conn)}${path}`,
    init: { ...init, headers },
    signal,
    name: "Jellyfin",
  });
}

const updateTypes = {
  created: "Created",
  modified: "Modified",
  deleted: "Deleted",
};

export const jellyfin: MediaServer = {
  music: true,
  manifest: {
    id: "jellyfin",
    name: "Jellyfin",
    contract: "media_server.v1",
    version: "1",
    fields: [
      {
        key: "url",
        label: "URL",
        type: "url",
        required: true,
        help: "Where Kestrel reaches Jellyfin, e.g. http://jellyfin:8096.",
      },
      {
        key: "api_key",
        label: "API key",
        type: "secret",
        required: true,
        help: "Create one in Jellyfin's Dashboard under API Keys.",
      },
    ],
  },

  async test(conn, signal) {
    const wrong = "that is not a Jellyfin server (is the URL right?)";
    const info = json<{ Version?: string }>(
      await call(conn, "/System/Info", {}, signal),
      wrong,
    );
    if (!info.Version) throw new PluginError("unavailable", wrong);
    return { message: `Jellyfin ${info.Version}` };
  },

  async refresh(conn, changes, signal) {
    const Updates = changes.map((change) => ({
      Path: change.path,
      UpdateType: updateTypes[change.kind],
    }));
    await call(
      conn,
      "/Library/Media/Updated",
      { method: "POST", body: JSON.stringify({ Updates }) },
      signal,
    );
  },
};
