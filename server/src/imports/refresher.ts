// Tells the media servers that Title folders changed: once per folder however many changes land in it within the delay,
// in batches, waiting out a server that rate limits. Every settled change also goes to the folder feed.
import { existsSync } from "node:fs";
import type { Change, MediaServer } from "../plugins/media-server.ts";
import { connectionOf, type Instances } from "../plugins/instances.ts";
import { asPluginError, PluginError } from "../plugins/plugin.ts";
import type { Health } from "./context.ts";
import type { FolderFeed } from "./folder-feed.ts";

const delayMs = 10_000;
const batchSize = 50;
const inFlight = 2;
const retryBaseMs = 1000;
const retryMaxMs = 60_000;
/** How long a shutdown waits for the media servers to hear the last changes. */
const stopWaitMs = 5000;

export interface RefresherDeps {
  instances: Instances;
  feed: FolderFeed;
  health?: Health;
  delayMs?: number;
  retryBaseMs?: number;
}

export function createMediaRefresher({
  instances,
  feed,
  health,
  delayMs: delay = delayMs,
  retryBaseMs: base = retryBaseMs,
}: RefresherDeps) {
  const pending = { titles: new Set<string>(), albums: new Set<string>() };
  const sending = new Set<Promise<void>>();
  const stopping = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const servers = () =>
    instances
      .list()
      .filter((i) => i.enabled && i.contract === "media_server.v1")
      .flatMap((instance) => {
        const plugin = instances.registry.get(instance.pluginId) as
          MediaServer | undefined;
        return plugin ? [{ instance, plugin }] : [];
      });

  type Server = ReturnType<typeof servers>[number];

  function outcome(
    { instance }: Server,
    batch: Change[],
    error: unknown,
  ): void {
    instances.observe(instance.id, error);
    const key = `refresh_failed:${instance.id}`;
    if (error === undefined) {
      health?.clear(key);
      for (const change of batch)
        health?.clear(`plex_no_section:${change.path}`);
      return;
    }
    const { code, message } = asPluginError(error);
    console.warn(`media server refresh of ${instance.name} failed: ${message}`);
    // The error names the folders in no library; the rest of the batch was sent.
    const unplaced =
      code === "not_found" ? batch.filter((c) => message.includes(c.path)) : [];
    for (const change of unplaced) {
      health?.raise({
        key: `plex_no_section:${change.path}`,
        kind: "plex_no_section",
        severity: "warning",
        dismissible: true,
        subject: { pluginInstanceId: instance.id },
        message: `${instance.name} has no library that contains ${change.path}`,
      });
    }
    if (unplaced.length) return;
    health?.raise({
      key,
      kind: "refresh_failed",
      severity: "warning",
      dismissible: true,
      subject: { pluginInstanceId: instance.id },
      message: `${instance.name} could not be told about a change: ${message}`,
    });
  }

  // A rate limited answer waits and tries again until the server takes it: the changes are never dropped.
  async function tell(server: Server, batch: Change[]): Promise<void> {
    let wait = base;
    for (;;) {
      try {
        await server.plugin.refresh(
          connectionOf(server.instance),
          batch,
          stopping.signal,
        );
        return outcome(server, batch, undefined);
      } catch (error) {
        if (stopping.signal.aborted) return;
        if (!(error instanceof PluginError) || error.code !== "rate_limited")
          return outcome(server, batch, error);
        const pause = Math.min(error.retryAfterMs || wait, retryMaxMs);
        if (!error.retryAfterMs) wait = Math.min(wait * 2, retryMaxMs);
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(sleeping);
            stopping.signal.removeEventListener("abort", done);
            resolve();
          };
          const sleeping = setTimeout(done, pause);
          stopping.signal.addEventListener("abort", done);
        });
        if (stopping.signal.aborted) return;
      }
    }
  }

  async function send(folders: string[], music: boolean): Promise<void> {
    const changes = folders.map((path): Change => ({
      path,
      kind: existsSync(path) ? "modified" : "deleted",
    }));
    // The feed comes first, so it is written with no media server configured. Silo reads it, which plays no music.
    if (!music)
      for (const change of changes)
        feed.record(change.path, change.kind !== "deleted");
    await Promise.all(
      servers()
        .filter((s) => !music || s.plugin.music)
        .map(async (server) => {
          const batches = Array.from(
            { length: Math.ceil(changes.length / batchSize) },
            (_, i) => changes.slice(i * batchSize, (i + 1) * batchSize),
          );
          await Promise.all(
            Array.from({ length: inFlight }, async () => {
              for (
                let batch = batches.shift();
                batch && !stopping.signal.aborted;
                batch = batches.shift()
              )
                await tell(server, batch);
            }),
          );
        }),
    );
  }

  /** Sends what is pending now. */
  async function flush(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    for (const [kind, folders] of Object.entries(pending)) {
      if (!folders.size) continue;
      const changed = [...folders];
      folders.clear();
      const task: Promise<void> = send(changed, kind === "albums")
        .catch((error) => console.warn("media server refresh failed:", error))
        .finally(() => sending.delete(task));
      sending.add(task);
    }
    await Promise.all(sending);
  }

  function note(folders: Set<string>, folder: string): void {
    if (stopping.signal.aborted) return;
    folders.add(folder);
    timer ??= setTimeout(() => void flush(), delay);
  }

  return {
    /** Never blocks and never fails the change it follows. */
    changed: (folder: string) => note(pending.titles, folder),
    /** The same for an album's folder, which only the servers that play music are told of. */
    albumChanged: (folder: string) => note(pending.albums, folder),
    flush,
    /** Sends what is pending, and cuts off what no server has taken in time. */
    async stop(): Promise<void> {
      const cut = setTimeout(() => stopping.abort(), stopWaitMs);
      await flush();
      clearTimeout(cut);
      stopping.abort();
    },
  };
}
