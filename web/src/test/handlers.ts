import { getSiloSettings, listRequests } from "@contract/requests.ts";
import { getSearchStatus } from "@contract/acquire.ts";
import { listOffers } from "@contract/acquire.ts";
import { listQueue } from "@contract/acquire.ts";
import {
  listRecentlyAdded,
  listTitles,
  listUpcoming,
} from "@contract/library.ts";
import { getSetup } from "@contract/auth.ts";
import { noProfileHandlers } from "./profiles";
import { settingsHandlers } from "./settings";
import { emptyStats } from "./statsData";
import { getApiKey, getMe } from "@contract/auth.ts";
import {
  getDownloads,
  listPluginInstances,
  listPlugins,
} from "@contract/plugins.ts";
import { reverseProxy } from "@contract/settings.ts";
import { getSystem } from "@contract/system.ts";
import { on } from "./v2";
import {
  listYoutubeChannels,
  listYoutubeDownloads,
  listYoutubeFolders,
  listYoutubeFollows,
} from "@contract/youtube.ts";
import type { PluginManifest } from "../api/queries";
import { getAdoption } from "@contract/adoption.ts";
import { getAttention, getSystemStatus } from "@contract/health.ts";
import { getStats } from "@contract/stats.ts";
import { listJobs } from "@contract/system.ts";
import { getAbout } from "@contract/updates.ts";

/** The SABnzbd manifest as the server describes it. */
export const sabnzbd: PluginManifest = {
  id: "sabnzbd",
  name: "SABnzbd",
  contract: "download_client.v1",
  version: "1",
  capabilities: { protocols: ["usenet"] },
  fields: [
    {
      key: "url",
      label: "URL",
      type: "url",
      required: true,
      default: null,
      help: "Where Kestrel reaches SABnzbd.",
      options: [],
      live: false,
    },
    {
      key: "api_key",
      label: "API key",
      type: "secret",
      required: true,
      default: null,
      help: "The full API key.",
      options: [],
      live: false,
    },
    {
      key: "movie_category",
      label: "Movie category",
      type: "text",
      required: false,
      default: "movies",
      help: "",
      options: [],
      live: true,
    },
    {
      key: "tv_category",
      label: "Series category",
      type: "text",
      required: false,
      default: "tv",
      help: "",
      options: [],
      live: true,
    },
    {
      key: "music_category",
      label: "Music category",
      type: "text",
      required: false,
      default: "music",
      help: "",
      options: [],
      live: true,
    },
  ],
};

/** The Newznab manifest as the server describes it. */
export const newznab: PluginManifest = {
  id: "newznab",
  name: "Newznab",
  contract: "indexer.v1",
  version: "1",
  capabilities: { protocols: ["usenet"] },
  fields: [
    {
      key: "url",
      label: "URL",
      type: "url",
      required: true,
      default: null,
      help: "The indexer address.",
      options: [],
      live: false,
    },
    {
      key: "api_key",
      label: "API key",
      type: "secret",
      required: true,
      default: null,
      help: "Your API key.",
      options: [],
      live: false,
    },
    {
      key: "movie_categories",
      label: "Movie categories",
      type: "text",
      required: false,
      default: "2000",
      help: "",
      options: [],
      live: false,
    },
    {
      key: "tv_categories",
      label: "Series categories",
      type: "text",
      required: false,
      default: "5000",
      help: "",
      options: [],
      live: false,
    },
    {
      key: "api_requests_per_day",
      label: "API requests per day",
      type: "int",
      required: false,
      default: null,
      help: "",
      options: [],
      live: false,
    },
  ],
};

/** Default handlers: a healthy instance with the admin logged in. Tests override with `server.use(...)`. */
export const handlers = [
  on(getSystem, ({ response }) =>
    response(200).json({
      version: "0.0.0-test",
      commit: "",
      api_major: 2,
      base_url: "",
    }),
  ),
  on(listPlugins, ({ response }) =>
    response(200).json({ items: [sabnzbd], next_cursor: null }),
  ),
  on(listPluginInstances, ({ response }) =>
    response(200).json({ items: [], next_cursor: null }),
  ),
  on(getMe, ({ response }) =>
    response(200).json({
      username: "admin",
      role: "admin",
      method: "session",
      proxy_user: null,
      from_config_file: false,
    }),
  ),
  on(getSiloSettings, ({ response }) =>
    response(200).json({
      watch_ahead: false,
      instance: null,
      from_config_file: false,
    }),
  ),
  on(getApiKey, ({ response }) =>
    response(200).json({
      prefix: null,
      created_at: null,
      from_environment: false,
    }),
  ),
  on(getSetup, ({ response }) =>
    response(200).json({
      account_exists: true,
      completed: true,
      sections: {
        account: "done",
        language: "done",
        download_client: "done",
        indexer: "done",
        root_folders: "done",
        version_defaults: "done",
      },
    }),
  ),
  ...settingsHandlers(undefined, undefined, { keep: false }),
  ...noProfileHandlers(),
  on(getDownloads, ({ response }) =>
    response(200).json({ download_client: null, indexers: [] }),
  ),
  on(listTitles, ({ response }) =>
    response(200).json({ items: [], next_cursor: null }),
  ),
  on(listYoutubeChannels, ({ response }) =>
    response(200).json({ channels: [] }),
  ),
  on(listYoutubeDownloads, ({ response }) =>
    response(200).json({ downloads: [] }),
  ),
  on(listYoutubeFolders, ({ response }) => response(200).json({ folders: [] })),
  on(listYoutubeFollows, ({ response }) => response(200).json({ follows: [] })),
  on(listOffers, ({ response }) => response(200).json({ items: [] })),
  on(listQueue, ({ response }) =>
    response(200).json({ items: [], stalled: [] }),
  ),
  on(getAbout, ({ response }) =>
    response(200).json({
      version: "0.0.0-test",
      commit: "",
      license: "GPL-3.0-only",
      trash_commit: "abc1234",
      check_github_updates: true,
      update: null,
      checked_at: null,
    }),
  ),
  on(getStats, ({ request, response }) =>
    response(200).json(
      emptyStats(
        (new URL(request.url).searchParams.get("range") ?? "30d") as
          "7d" | "30d" | "90d",
      ),
    ),
  ),
  on(listUpcoming, ({ request, response }) => {
    const q = new URL(request.url).searchParams;
    return response(200).json({
      from: q.get("from") ?? "",
      to: q.get("to") ?? "",
      items: [],
      undated: [],
    });
  }),
  on(listRecentlyAdded, ({ response }) =>
    response(200).json({ items: [], total: 0 }),
  ),
  on(listRequests, ({ response }) =>
    response(200).json({ items: [], next_cursor: null, total: 0 }),
  ),
  on(getSearchStatus, ({ response }) =>
    response(200).json({
      due: { versions: 0, episodes: 0, upgrades: 0 },
      pass: null,
      next_pass_at: null,
      last_pass: null,
      upgrades_per_pass: 5,
      indexers: [],
    }),
  ),
  on(listJobs, ({ response }) => response(200).json({ items: [] })),
  on(getAttention, ({ response }) =>
    response(200).json({
      count: 0,
      severity: null,
      rows: [],
      long_missing: { count: 0, items: [] },
      originals: { count: 0, items: [] },
    }),
  ),
  on(getSystemStatus, ({ response }) =>
    response(200).json({
      version: "dev",
      started_at: "2026-10-01T08:00:00Z",
      services: [],
      download_client: {
        state: "none",
        name: null,
        instance_id: null,
        message: null,
        since: null,
      },
      indexers: [],
      disks: [],
      trash: {
        commit: "abc1234",
        committed_at: "2026-10-01T00:00:00Z",
        checked_at: null,
        auto_update: true,
      },
      grabs_paused: false,
      update: null,
      database: {
        size_bytes: 0,
        backups: 0,
        last_backup_at: null,
        last_backup_bytes: null,
      },
      clock: {
        state: "unknown",
        offset_seconds: null,
        source: null,
        checked_at: null,
      },
    }),
  ),
  on(reverseProxy.get, ({ response }) =>
    response(200).json({
      enabled: false,
      trusted_proxies: [],
      header: "Remote-User",
      untrusted: [],
      from_config_file: false,
    }),
  ),
  on(getAdoption, ({ response }) =>
    response(200).json({
      state: "idle",
      progress: { done: 0, total: 0, current: null },
      summary: {
        adopting: 0,
        matched: 0,
        needs_choice: 0,
        skipped: 0,
        duplicate: 0,
        replacement: 0,
      },
      revision: 0,
      error: null,
      scanned_at: null,
      result: null,
      monitor: "all",
    }),
  ),
];
