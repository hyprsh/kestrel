import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createChecks } from "../../src/health/checks.ts";
import { offsetWords } from "../../src/health/clock.ts";
import { createIssues } from "../../src/health/health.ts";
import { createHistory } from "../../src/history/history.ts";
import { MetadataError } from "../../src/metadata/error.ts";
import { tempDir, testStore } from "../fakes.ts";

const minute = 60_000;
const hour = 60 * minute;

function rig() {
  const store = testStore();
  const clock = {
    now: Date.UTC(2026, 2, 1, 10),
    advance: (ms: number) => (clock.now += ms),
  };
  const history = createHistory(store, () => clock.now);
  const issues = createIssues(store, history, () => clock.now);
  const dir = tempDir();
  const world = {
    setup: true,
    roots: [] as string[],
    space: { free: 500 * 2 ** 30, total: 1000 * 2 ** 30, filesystem: "1" },
    client: { id: 9, name: "SABnzbd" } as
      { id: number; name: string } | undefined,
    indexers: [{ id: 1, name: "One" }],
    servers: [] as { id: number; name: string }[],
    tested: [] as number[],
    probed: 0,
    stray: [] as string[],
    unmanaged: [] as string[],
  };
  const checks = createChecks({
    issues,
    setupDone: () => world.setup,
    rootFolders: () => world.roots,
    dataDir: dir,
    disk: () => world.space,
    downloadClient: () => world.client,
    indexers: () => world.indexers,
    mediaServers: () => world.servers,
    pingClient: async () => false,
    testMediaServer: async ({ id }) => void world.tested.push(id),
    probes: { TMDB: async () => void world.probed++ },
    strayProxies: () => world.stray,
    unmanaged: () => world.unmanaged,
    now: () => clock.now,
  });
  const keys = () => issues.list().map((r) => r.key);
  return { checks, issues, history, clock, world, keys, dir };
}

const down = { auth: false, message: "connection refused" };
const refused = { auth: true, message: "bad key" };
const sab = { id: 9, name: "SABnzbd" };

describe("connections", () => {
  test("the download client is a row after two minutes of failing, and the Log keeps its tries when it is back", async () => {
    const { checks, issues, history, clock, keys } = rig();
    checks.observeClient(sab, down);
    clock.advance(minute);
    checks.observeClient(sab, down);
    expect(keys()).toEqual([]);
    clock.advance(minute);
    checks.observeClient(sab, down);
    checks.observeClient(sab, down);
    expect(issues.list()).toMatchObject([
      {
        key: "download_client",
        severity: "blocking",
        count: 1,
        message: "SABnzbd is unreachable: connection refused",
      },
    ]);
    expect(checks.client()).toMatchObject({ message: "connection refused" });
    checks.observeClient(sab, null);
    expect(keys()).toEqual([]);
    expect(checks.client()).toBeUndefined();
    expect(
      (history.list()[0]!.data as { attempts: string[] }).attempts,
    ).toHaveLength(4);
  });

  test("a good call clears a stored row that no failure of this run backs", () => {
    const { checks, issues, keys } = rig();
    issues.raise({
      key: "download_client",
      kind: "download_client_unreachable",
      severity: "blocking",
      message: "x",
    });
    checks.observeClient(sab, null);
    expect(keys()).toEqual([]);
  });

  test("the download client’s row goes when the client is removed", async () => {
    const { checks, clock, world, keys } = rig();
    checks.observeClient(sab, down);
    clock.advance(2 * minute);
    checks.observeClient(sab, down);
    world.client = undefined;
    await checks.run();
    expect(keys()).not.toContain("download_client");
    expect(checks.client()).toBeUndefined();
  });

  test("a provider’s stored row clears on a good call after a restart", () => {
    const { checks, issues, keys } = rig();
    issues.raise({
      key: "metadata:TMDB",
      kind: "metadata_provider_failing",
      severity: "blocking",
      message: "x",
    });
    checks.observeMetadata("TMDB");
    expect(keys()).toEqual([]);
  });

  test("an indexer failing is a Warning at once for bad credentials and after six hours otherwise", () => {
    const { checks, clock, keys, world } = rig();
    world.indexers = [
      { id: 1, name: "One" },
      { id: 2, name: "Two" },
    ];
    checks.observeIndexer({ id: 2, name: "Two" }, down);
    checks.observeIndexer({ id: 1, name: "One" }, refused);
    expect(keys()).toEqual(["indexer:1"]);
    clock.advance(6 * hour);
    checks.observeIndexer({ id: 2, name: "Two" }, down);
    expect(keys()).toContain("indexer:2");
    expect(keys()).toContain("no_indexer");
  });

  test("No indexer can search when none is enabled or all fail, once setup is done", async () => {
    const { checks, world, keys } = rig();
    world.indexers = [];
    world.setup = false;
    await checks.run();
    expect(keys()).not.toContain("no_indexer");
    world.setup = true;
    await checks.run();
    expect(keys()).toContain("no_indexer");
    world.indexers = [{ id: 1, name: "One" }];
    await checks.run();
    expect(keys()).not.toContain("no_indexer");
  });

  test("a media server takes two failed checks, or one refusal, and its rows go with it", async () => {
    const { checks, world, keys, issues, clock } = rig();
    const jellyfin = { id: 3, name: "Jellyfin" };
    world.servers = [jellyfin];
    checks.observeMediaServer(jellyfin, down);
    expect(keys()).toEqual([]);
    checks.observeMediaServer(jellyfin, down);
    expect(keys()).toEqual(["media_server:3"]);
    checks.observeMediaServer(jellyfin, null);
    checks.observeMediaServer(jellyfin, {
      auth: true,
      message: "Jellyfin rejected the credentials",
    });
    expect(issues.list()[0]!.message).toBe("Jellyfin rejected the credentials");
    issues.raise({
      key: "refresh_failed:3",
      kind: "refresh_failed",
      severity: "warning",
      message: "x",
    });
    await checks.run();
    clock.advance(5 * minute);
    await checks.run();
    clock.advance(10 * minute);
    await checks.run();
    expect(world.tested).toEqual([3, 3]);
    world.servers = [];
    await checks.run();
    expect(keys()).toEqual([]);
  });
});

describe("metadata providers and the clock", () => {
  test("a refused key is Blocking at once, another failure a Warning after a day; rate limits say nothing", () => {
    const { checks, issues, clock, keys } = rig();
    checks.observeMetadata(
      "TMDB",
      new MetadataError("rate_limited", "slow down"),
    );
    checks.observeMetadata("TMDB", new DOMException("aborted", "AbortError"));
    checks.observeMetadata(
      "TMDB",
      new MetadataError("unavailable", "TMDB answered 500"),
    );
    expect(keys()).toEqual([]);
    clock.advance(24 * hour);
    checks.observeMetadata(
      "TMDB",
      new MetadataError("unavailable", "TMDB answered 500"),
    );
    expect(issues.list()).toMatchObject([{ severity: "warning" }]);
    checks.observeMetadata(
      "TMDB",
      new MetadataError("auth", "TMDB refused the API key or token"),
    );
    expect(issues.list()).toMatchObject([{ severity: "blocking" }]);
    checks.observeMetadata(
      "TMDB",
      new MetadataError("not_found", "no such record"),
    );
    expect(keys()).toEqual([]);
  });

  test("a provider is probed only after an hour without a call", async () => {
    const { checks, world, clock } = rig();
    checks.observeMetadata("TMDB");
    await checks.run();
    expect(world.probed).toBe(0);
    clock.advance(hour);
    await checks.run();
    expect(world.probed).toBe(1);
  });

  test("a clock more than a minute off is a Warning", () => {
    const { checks, issues, keys } = rig();
    const at = new Date("2026-03-01T10:00:00Z");
    checks.observeClock("TMDB", at, new Date(at.getTime() - 60_000));
    expect(keys()).toEqual([]);
    checks.observeClock("TMDB", at, new Date(at.getTime() - 3 * minute));
    expect(issues.list()[0]!.message).toBe(
      "The server's clock is 3 min behind TMDB's",
    );
    expect([
      offsetWords(500),
      offsetWords(2 * hour),
      offsetWords(72 * hour),
    ]).toEqual(["in sync with", "2.0 h ahead of", "3 days ahead of"]);
  });
});

describe("folders, disks and the proxy header", () => {
  test("a Root folder that is missing, a file or read-only blocks, and clears when it is back", async () => {
    const { checks, world, dir, issues, keys } = rig();
    const missing = join(dir, "gone");
    const file = join(dir, "file");
    writeFileSync(file, "");
    world.roots = [missing, file];
    world.setup = false;
    await checks.run();
    expect(keys()).toEqual([]);
    world.setup = true;
    await checks.run();
    expect(issues.list().map((r) => r.message)).toContain(
      `Root folder ${missing} does not exist (is the drive mounted?)`,
    );
    expect(checks.checkRootFolder(file)).toBe(
      `Root folder ${file} is not a directory`,
    );
    mkdirSync(missing);
    rmSync(file);
    mkdirSync(file);
    await checks.run();
    expect(keys()).toEqual([]);
  });

  test.skipIf(process.getuid?.() === 0)(
    "a folder Kestrel cannot write to is unavailable",
    () => {
      const { checks, dir } = rig();
      chmodSync(dir, 0o500);
      expect(checks.checkRootFolder(dir)).toContain("is not writable");
      chmodSync(dir, 0o700);
    },
  );

  test("low disk space fires under the larger of 5 % and 50 GiB, and clears with room", async () => {
    const { checks, world, keys } = rig();
    world.space = { free: 49 * 2 ** 30, total: 200 * 2 ** 30, filesystem: "1" };
    await checks.run();
    expect(keys()).toEqual(["low_disk"]);
    world.space = {
      free: 90 * 2 ** 30,
      total: 2000 * 2 ** 30,
      filesystem: "1",
    };
    await checks.run();
    expect(keys()).toEqual(["low_disk"]);
    world.space = {
      free: 101 * 2 ** 30,
      total: 2000 * 2 ** 30,
      filesystem: "1",
    };
    await checks.run();
    expect(keys()).toEqual([]);
  });

  test("each stray proxy address is a Warning until it stops", async () => {
    const { checks, world, keys } = rig();
    world.stray = ["10.0.0.9"];
    await checks.run();
    expect(keys()).toEqual(["untrusted_proxy:10.0.0.9"]);
    world.stray = [];
    await checks.run();
    expect(keys()).toEqual([]);
  });

  test("a failing check does not stop the others", async () => {
    const { checks, world, keys } = rig();
    Object.defineProperty(world, "roots", {
      get() {
        throw new Error("boom");
      },
    });
    world.stray = ["10.0.0.9"];
    await expect(checks.run()).rejects.toThrow("root folders: boom");
    expect(keys()).toEqual(["untrusted_proxy:10.0.0.9"]);
  });
});

describe("folders that are not in the Library", () => {
  test("are one warning that stays dismissed until the list changes", async () => {
    const { checks, issues, world } = rig();
    world.unmanaged = ["/tv/A", "/tv/B", "/tv/C", "/films/D.mkv"];
    await checks.run();
    expect(issues.list()).toMatchObject([
      {
        kind: "unmanaged_folders",
        severity: "warning",
        dismissible: true,
        message:
          "4 folders or files with videos are not in the Library: D.mkv, A, B and 1 more",
      },
    ]);
    issues.dismiss(issues.list()[0]!.id);
    await checks.run();
    expect(issues.list()).toEqual([]);
    world.unmanaged = ["/tv/A"];
    await checks.run();
    expect(issues.list()).toMatchObject([
      { message: "1 folder or file with videos is not in the Library: A" },
    ]);
    world.unmanaged = [];
    await checks.run();
    expect(issues.list()).toEqual([]);
  });
});
