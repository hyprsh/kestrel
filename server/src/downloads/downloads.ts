/**
 * The host of the download_client.v1 plugins. One download client is enabled at a time; the host picks its category per
 * kind of Title and hands it NZBs, reads its queue and history for the download poll, and removes jobs.
 */
import type {
  DownloadClient,
  FolderLeft,
  Item,
} from "../plugins/download-client.ts";
import {
  connectionOf,
  type Instance,
  type Instances,
} from "../plugins/instances.ts";
import type { Connection } from "../plugins/plugin.ts";
import { isDownloadClient } from "../plugins/registry.ts";

/** No download client is enabled. */
export class NoClient extends Error {
  override name = "NoClient";
  constructor() {
    super("no download client is enabled");
  }
}

/** The download client has no category of this name, and would put the job in another where nobody looks. */
export class NoCategory extends Error {
  override name = "NoCategory";
  constructor(readonly category: string) {
    super(`the download client has no category "${category}"`);
  }
}

export type Kind = "movie" | "series" | "music";

export interface Job {
  kind: Kind;
  /** The release's name, which labels the job in the client. */
  name: string;
  nzb: Uint8Array;
}

/** Where a job went: the Grab keeps these to join on. */
export interface Sent {
  instanceId: number;
  /** The client's own id for the job. */
  clientId: string;
  category: string;
}

export interface Listed {
  instanceId: number;
  item: Item;
}

export interface DownloadsDeps {
  instances: Instances;
  /**
   * Where the Library lives: the paths a client must never delete downloaded files in or above. A throw stops a removal
   * with data.
   */
  keep: () => string[] | Promise<string[]>;
  /** Whether an Album is being downloaded. Only then is the client asked about the music category. */
  music?: () => boolean;
}

const categories = {
  movie: { field: "movie_category", unset: "movies" },
  series: { field: "tv_category", unset: "tv" },
  music: { field: "music_category", unset: "music" },
} as const;

const categoryOf = (conn: Connection, kind: Kind): string => {
  const { field, unset } = categories[kind];
  const set = conn.config[field];
  return typeof set === "string" && set ? set : unset;
};

export function createDownloads({
  instances,
  keep,
  music = () => false,
}: DownloadsDeps) {
  function clientOf(instance: Instance): DownloadClient {
    const plugin = instances.registry.get(instance.pluginId);
    if (!plugin || !isDownloadClient(plugin)) throw new NoClient();
    return plugin;
  }

  function enabled(): { instance: Instance; client: DownloadClient } | null {
    const instance = instances.enabled("download_client.v1")[0];
    return instance ? { instance, client: clientOf(instance) } : null;
  }

  // Records how a call went as the instance's last check.
  async function observed<T>(
    instance: Instance,
    call: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    try {
      const result = await call();
      instances.observe(instance.id);
      return result;
    } catch (error) {
      if (!signal?.aborted) instances.observe(instance.id, error);
      throw error;
    }
  }

  return {
    /** Tests the enabled client's connection; false with none enabled. */
    async ping(signal?: AbortSignal): Promise<boolean> {
      const found = enabled();
      if (!found) return false;
      await observed(
        found.instance,
        () => found.client.test(connectionOf(found.instance), signal),
        signal,
      );
      return true;
    },

    /** Throws when no client is enabled or the one that is has no music category. */
    async musicReady(signal?: AbortSignal): Promise<void> {
      const found = enabled();
      if (!found) throw new NoClient();
      const conn = connectionOf(found.instance);
      const wanted = categoryOf(conn, "music");
      const there = await observed(
        found.instance,
        async () =>
          found.client.listOptions?.(conn, categories.music.field, signal),
        signal,
      );
      if (there && !there.some((c) => c.value === wanted))
        throw new NoCategory(wanted);
    },

    /** Hands the job to the enabled client, in the category of its kind. */
    async add({ kind, name, nzb }: Job, signal?: AbortSignal): Promise<Sent> {
      const found = enabled();
      if (!found) throw new NoClient();
      const conn = connectionOf(found.instance);
      const category = categoryOf(conn, kind);
      const clientId = await found.client.add(
        conn,
        { nzb, filename: name, category },
        signal,
      );
      return { instanceId: found.instance.id, clientId, category };
    },

    /** The enabled client's jobs in the categories Kestrel uses; empty with none enabled. */
    async list(signal?: AbortSignal): Promise<Listed[]> {
      const found = enabled();
      if (!found) return [];
      const conn = connectionOf(found.instance);
      const used = [
        ...new Set([
          categoryOf(conn, "movie"),
          categoryOf(conn, "series"),
          ...(music() ? [categoryOf(conn, "music")] : []),
        ]),
      ];
      return observed(
        found.instance,
        async () => {
          const out: Listed[] = [];
          for (const category of used) {
            for (const item of await found.client.list(conn, category, signal))
              out.push({ instanceId: found.instance.id, item });
          }
          return out;
        },
        signal,
      );
    },

    /** Deletes a job from the instance that holds it. A FolderLeft means the job is gone but its folder is not. */
    async remove(
      instanceId: number,
      clientId: string,
      deleteData: boolean,
      signal?: AbortSignal,
    ): Promise<FolderLeft | null> {
      const instance = instances.get(instanceId);
      const client = clientOf(instance);
      const conn = connectionOf(instance);
      // Without the Library's paths no folder may be deleted, so their failure stops the removal.
      if (deleteData) conn.keep = await keep();
      return client.remove(conn, clientId, deleteData, signal);
    },
  };
}

export type Downloads = ReturnType<typeof createDownloads>;
