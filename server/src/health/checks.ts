// What raises and clears the rows: the outcomes of calls to the download client, the indexers, the media servers and
// the metadata providers, and the checks that look on a timer.
import { statSync } from "node:fs";
import { basename } from "node:path";
import { MetadataError } from "../metadata/error.ts";
import { checkFolder } from "../settings/root-folders.ts";
import { type ClockSample, drifting, offsetWords } from "./clock.ts";
import { diskSpace, humanBytes, lowDiskFloor, type Space } from "./disk.ts";
import type { Attempts, Issues } from "./health.ts";

const minute = 60_000;
const hour = 60 * minute;
/** The download client must fail for this long, call after call, before it is a row. */
const downloadClientGrace = 2 * minute;
/** An indexer whose error is not bad credentials counts for "No indexer can search" after this long. */
const noIndexerGrace = 2 * minute;
/** Errors other than bad credentials make an "Indexer failing" row after this long. */
const indexerGrace = 6 * hour;
/** A provider failing without an auth error is a Warning after this long. */
const metadataGrace = 24 * hour;
/** A provider without a call for this long is probed. */
const metadataEvery = hour;
const mediaServerEvery = 15 * minute;
/** Failed checks in a row before a server that is not refusing Kestrel is a row: 30 minutes. */
const mediaServerFailures = 2;
/** Lets a timed check run on the tick that lands just before its interval is up. */
const dueSlack = minute;
/** The failed tries a watch remembers. */
const attemptsKept = 20;

/** A failed call to a plugin or a provider. */
export interface Failure {
  /** The credentials were rejected. */
  auth: boolean;
  message: string;
}

/** An instance a row is about. */
export interface Ref {
  id: number;
  name: string;
}

/** A connection that is failing now. */
export interface Failing extends Failure {
  since: number;
}

export interface ChecksDeps {
  issues: Issues;
  /** The checks that need configuration stay quiet until the setup wizard finished. */
  setupDone: () => boolean;
  rootFolders: () => string[];
  /** The media mount, whose free space is watched. */
  dataDir: string;
  disk?: (path: string) => Space;
  /** The enabled instances. */
  downloadClient: () => Ref | undefined;
  indexers: () => Ref[];
  mediaServers: () => Ref[];
  /** One call to the download client, so that an idle outage is seen too. Its outcome comes back through observe. */
  pingClient: () => Promise<unknown>;
  /** Tests a media server; the outcome comes back through observe. */
  testMediaServer: (ref: Ref) => Promise<unknown>;
  /** One cheap call to each metadata provider that has a key, by the provider's name. */
  probes: Record<string, () => Promise<unknown>>;
  /** Addresses that keep sending the login header without being trusted proxies. */
  strayProxies: () => string[];
  /** The folders and files with videos in the Root folders that nothing manages. */
  unmanaged: () => string[] | null;
  now?: () => number;
}

interface Watch {
  since: number;
  auth: boolean;
  message: string;
  /** The message of the row raised for this streak, "" for none. */
  raised: string;
  attempts: Attempts;
}

// A plugin's message often names the instance already; the row then does not name it twice.
const failureMessage = (
  name: string,
  f: Failure,
  authLead: string,
  lead: string,
) =>
  f.message.includes(name)
    ? f.message
    : `${name} ${f.auth ? authLead : lead}: ${f.message}`;

// Why a folder could not be looked at.
function unreadable(path: string): string {
  try {
    statSync(path);
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    if (code !== "ENOENT") return `cannot be read: ${message}`;
  }
  return "does not exist (is the drive mounted?)";
}

export function createChecks({
  issues,
  setupDone,
  rootFolders,
  dataDir,
  disk = diskSpace,
  downloadClient,
  indexers,
  mediaServers,
  pingClient,
  testMediaServer,
  probes,
  strayProxies,
  unmanaged,
  now = Date.now,
}: ChecksDeps) {
  let client: (Watch & { id: number }) | undefined;
  const failingIndexers = new Map<number, Watch>();
  const failingServers = new Map<
    number,
    { failures: number; raised: string }
  >();
  const failingProviders = new Map<string, Watch>();
  /** When each provider last had a call, real or probed. */
  const providerCalls = new Map<string, number>();
  let serversTested: number | undefined;
  let clock: ClockSample | undefined;

  function failed(watch: Watch | undefined, f: Failure): Watch {
    const at = now();
    const w = watch ?? {
      since: at,
      auth: false,
      message: "",
      raised: "",
      attempts: [],
    };
    w.attempts = [...w.attempts, at].slice(-attemptsKept);
    Object.assign(w, { auth: f.auth, message: f.message });
    return w;
  }

  function observeClient(ref: Ref, f: Failure | null): void {
    if (!f) {
      // The row is stored and the watch is not: after a restart there is a row and no watch.
      issues.clear("download_client", client?.attempts);
      client = undefined;
      return;
    }
    client = {
      ...failed(client?.id === ref.id ? client : undefined, f),
      id: ref.id,
    };
    const message = failureMessage(
      ref.name,
      f,
      "rejected Kestrel's credentials",
      "is unreachable",
    );
    if (now() - client.since < downloadClientGrace || client.raised === message)
      return;
    client.raised = message;
    issues.raise({
      key: "download_client",
      kind: "download_client_unreachable",
      severity: "blocking",
      subject: { pluginInstanceId: ref.id },
      message,
    });
  }

  /** Raises "No indexer can search" when none is enabled or every enabled one is failing, and clears it otherwise. */
  function evaluateNoIndexer(): void {
    const key = "no_indexer";
    if (!setupDone()) return issues.clear(key);
    const enabled = indexers();
    const usable = enabled.filter(({ id }) => {
      const w = failingIndexers.get(id);
      return !w || !(w.auth || now() - w.since >= noIndexerGrace);
    });
    if (usable.length) return issues.clear(key);
    const message = enabled.length
      ? "Every enabled indexer is failing, so nothing can be searched"
      : "No indexer is enabled, so nothing can be searched";
    issues.raise({ key, kind: "no_indexer", severity: "blocking", message });
  }

  /** Callers leave out rate limits, which are pauses and not failures. */
  function observeIndexer(ref: Ref, f: Failure | null): void {
    const key = `indexer:${ref.id}`;
    const watch = failingIndexers.get(ref.id);
    if (!f) {
      failingIndexers.delete(ref.id);
      issues.clear(key, watch?.attempts);
    } else {
      const w = failed(watch, f);
      failingIndexers.set(ref.id, w);
      const message = failureMessage(
        ref.name,
        f,
        "rejected its credentials",
        "keeps failing",
      );
      if ((f.auth || now() - w.since >= indexerGrace) && w.raised !== message) {
        w.raised = message;
        issues.raise({
          key,
          kind: "indexer_failing",
          severity: "warning",
          subject: { pluginInstanceId: ref.id },
          message,
        });
      }
    }
    evaluateNoIndexer();
  }

  /** Imports go on without a media server, so this is never Blocking. */
  function observeMediaServer(ref: Ref, f: Failure | null): void {
    const key = `media_server:${ref.id}`;
    if (!f) {
      failingServers.delete(ref.id);
      return issues.clear(key);
    }
    const w = failingServers.get(ref.id) ?? { failures: 0, raised: "" };
    failingServers.set(ref.id, w);
    w.failures++;
    const message = failureMessage(
      ref.name,
      f,
      "rejected Kestrel's credentials",
      "is unreachable",
    );
    if (!(f.auth || w.failures >= mediaServerFailures) || w.raised === message)
      return;
    w.raised = message;
    issues.raise({
      key,
      kind: "media_server_unreachable",
      severity: "warning",
      subject: { pluginInstanceId: ref.id },
      message,
    });
  }

  /**
   * How a call to TMDB or TheTVDB went. A good call and a not-found are healthy; a rate limit and an error that is not
   * the provider's, such as a cancelled request, say nothing.
   */
  function observeMetadata(provider: string, error?: unknown): void {
    if (
      error !== undefined &&
      (!(error instanceof MetadataError) || error.code === "rate_limited")
    )
      return;
    providerCalls.set(provider, now());
    const key = `metadata:${provider}`;
    if (!(error instanceof MetadataError) || error.code === "not_found") {
      // The row is stored and the watch is not: after a restart there is a row and no watch.
      failingProviders.delete(provider);
      issues.clear(key);
      return;
    }
    const auth = error.code === "auth";
    const w = failed(failingProviders.get(provider), {
      auth,
      message: error.message,
    });
    failingProviders.set(provider, w);
    const message = auth
      ? `${provider} rejected its API key: ${error.message}`
      : `${provider} has been failing for a day: ${error.message}`;
    if (!(auth || now() - w.since >= metadataGrace) || w.raised === message)
      return;
    w.raised = message;
    issues.raise({
      key,
      kind: "metadata_provider_failing",
      severity: auth ? "blocking" : "warning",
      message,
    });
  }

  function observeClock(source: string, reference: Date, local: Date): void {
    const offsetMs =
      Math.round((local.getTime() - reference.getTime()) / 1000) * 1000;
    clock = { offsetMs, at: local.getTime(), source };
    if (!drifting(clock)) return issues.clear("clock_drift");
    issues.raise({
      key: "clock_drift",
      kind: "clock_drift",
      severity: "warning",
      message: `The server's clock is ${offsetWords(offsetMs)} ${source}'s`,
    });
  }

  // An instance that was deleted or disabled takes its failure with it.
  function retire(
    kind: string,
    prefix: string,
    enabled: Ref[],
    watches?: Map<number, unknown>,
  ): void {
    const live = new Set(enabled.map((ref) => ref.id));
    for (const id of watches?.keys() ?? [])
      if (!live.has(id)) watches!.delete(id);
    issues.clearExcept(
      kind,
      enabled.map((ref) => prefix + ref.id),
    );
  }

  /** Checks one Root folder now and says what is wrong with it, or null. Imports ask before each Import. */
  function checkRootFolder(path: string): string | null {
    const key = `root_folder:${path}`;
    const problem = checkFolder(path);
    if (!problem) {
      issues.clear(key);
      return null;
    }
    const words: Record<string, string> = {
      not_found: unreadable(path),
      not_directory: "is not a directory",
      not_writable: "is not writable",
    };
    const message = `Root folder ${path} ${words[problem[0]] ?? "is not an absolute path"}`;
    issues.raise({
      key,
      kind: "root_folder_unavailable",
      severity: "blocking",
      message,
    });
    return message;
  }

  function checkRootFolders(): void {
    // The wizard prefills folders that may not exist yet.
    const unusable = setupDone()
      ? rootFolders().filter((path) => checkRootFolder(path) !== null)
      : [];
    issues.clearExcept(
      "root_folder_unavailable",
      unusable.map((path) => `root_folder:${path}`),
    );
  }

  function checkDisk(): void {
    let space: Space;
    try {
      space = disk(dataDir);
    } catch {
      return; // an unreadable mount is the Root folder check's to report
    }
    if (space.free >= lowDiskFloor(space.total))
      return issues.clear("low_disk");
    const message = `Low disk space on ${dataDir}: ${humanBytes(space.free)} free of ${humanBytes(space.total)}`;
    issues.raise({
      key: "low_disk",
      kind: "low_disk_space",
      severity: "warning",
      message,
    });
  }

  async function probeProviders(): Promise<void> {
    for (const [provider, probe] of Object.entries(probes)) {
      const last = providerCalls.get(provider);
      if (last !== undefined && now() - last < metadataEvery - dueSlack)
        continue;
      providerCalls.set(provider, now()); // a probe that counts for nothing waits an hour too
      await probe().catch(() => {}); // the provider's client reports the outcome
    }
  }

  async function testMediaServers(): Promise<void> {
    if (
      serversTested !== undefined &&
      now() - serversTested < mediaServerEvery - dueSlack
    )
      return;
    serversTested = now();
    for (const ref of mediaServers())
      await testMediaServer(ref).catch(() => {});
  }

  // Raised once per list, so that a dismissed warning stays away until another folder turns up.
  function checkUnmanaged(): void {
    const found = setupDone() ? unmanaged() : [];
    // What cannot be read is not known to be gone: the warning stays as it is, dismissed or not.
    if (!found) return;
    const paths = found.sort();
    const key = `unmanaged_folders:${Bun.hash(paths.join("\n"))}`;
    issues.clearExcept("unmanaged_folders", paths.length ? [key] : []);
    if (!paths.length || issues.has(key)) return;
    const names = paths.slice(0, 3).map((path) => basename(path));
    const more = paths.length - names.length;
    const what =
      paths.length === 1
        ? "1 folder or file with videos is"
        : `${paths.length} folders or files with videos are`;
    issues.raise({
      key,
      kind: "unmanaged_folders",
      severity: "warning",
      dismissible: true,
      message: `${what} not in the Library: ${names.join(", ")}${more ? ` and ${more} more` : ""}`,
    });
  }

  function checkProxy(): void {
    const stray = strayProxies();
    for (const ip of stray) {
      issues.raise({
        key: `untrusted_proxy:${ip}`,
        kind: "untrusted_proxy_header",
        severity: "warning",
        message: `Proxy header received from an untrusted address (${ip})`,
      });
    }
    issues.clearExcept(
      "untrusted_proxy_header",
      stray.map((ip) => `untrusted_proxy:${ip}`),
    );
  }

  const checks: [string, () => unknown][] = [
    [
      "download client",
      async () => {
        // A client that was deleted, disabled or replaced takes its failure with it.
        const enabled = downloadClient();
        if (!enabled || (client && client.id !== enabled.id)) {
          client = undefined;
          issues.clear("download_client");
        }
        await pingClient().catch(() => {});
      },
    ],
    [
      "indexers",
      () => {
        retire("indexer_failing", "indexer:", indexers(), failingIndexers);
        evaluateNoIndexer();
      },
    ],
    ["root folders", checkRootFolders],
    ["disk space", checkDisk],
    ["unmanaged folders", checkUnmanaged],
    [
      "media servers",
      async () => {
        const enabled = mediaServers();
        retire(
          "media_server_unreachable",
          "media_server:",
          enabled,
          failingServers,
        );
        retire("refresh_failed", "refresh_failed:", enabled);
        await testMediaServers();
      },
    ],
    ["metadata providers", probeProviders],
    ["untrusted proxy header", checkProxy],
  ];

  return {
    observeClient,
    observeIndexer,
    observeMediaServer,
    observeMetadata,
    observeClock,
    checkRootFolder,

    /** Runs every check. A failing one does not stop the others. */
    async run(): Promise<void> {
      const failures: string[] = [];
      for (const [name, check] of checks) {
        try {
          await check();
        } catch (error) {
          failures.push(
            `${name}: ${error instanceof Error ? error.message : error}`,
          );
        }
      }
      if (failures.length)
        throw new Error(`health checks failed: ${failures.join("; ")}`);
    },

    clock: () => clock,
    /** The download client's failure, or undefined while its last call worked. */
    client: (): Failing | undefined => client,
    indexer: (id: number): Failing | undefined => failingIndexers.get(id),
  };
}

export type Checks = ReturnType<typeof createChecks>;
