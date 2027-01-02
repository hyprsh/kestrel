import { join } from "node:path";
import { recordedPaths } from "./imports/files.ts";
import { createAdoption } from "./adoption/adoption.ts";
import { adoptionHandlers } from "./adoption/routes.ts";
import { apiRoot, type Resource } from "./api/contract/route.ts";
import { getStream } from "./api/contract/stream.ts";
import { openapi } from "./api/openapi.ts";
import { Problem } from "./api/problem.ts";
import { apiRoutes, type Guard, handle, type Handler } from "./api/router.ts";
import { createStream, type Stream, type StreamOptions } from "./api/stream.ts";
import { activity, jobList, systemHandlers } from "./api/system.ts";
import { createAccounts } from "./auth/accounts.ts";
import { createAcquire } from "./acquire/acquire.ts";
import { albumRows, grabRows } from "./acquire/attention.ts";
import { createPause, pauseSection } from "./acquire/pause.ts";
import { quietRow, quietRows } from "./requests/attention.ts";
import { createRequests } from "./requests/requests.ts";
import { requestHandlers } from "./requests/routes.ts";
import { createSiloSettings } from "./requests/settings.ts";
import { createWatchAhead } from "./requests/watch-ahead.ts";
import { createPlays } from "./history/plays.ts";
import { spaceHandlers } from "./space/routes.ts";
import { createSpace } from "./space/space.ts";
import { createReturns } from "./space/returns.ts";
import { createTrash } from "./space/trash.ts";
import { createReports } from "./reports/reports.ts";
import { reportHandlers } from "./reports/routes.ts";
import { acquireHandlers, offerView } from "./acquire/routes.ts";
import { reverseProxy, trusts } from "./auth/proxy.ts";
import { authHandlers } from "./auth/routes.ts";
import { completeSetup, setupCompleted, setupState } from "./auth/setup.ts";
import type { ContractId } from "./plugins/plugin.ts";
import type { Config } from "./config.ts";
import type { Store } from "./db/store.ts";
import { createDownloads } from "./downloads/downloads.ts";
import { createCleanup } from "./imports/cleanup.ts";
import { unmanagedEntries } from "./adoption/planner.ts";
import { createContext } from "./imports/context.ts";
import { createFolderFeed } from "./imports/folder-feed.ts";
import { createImporter } from "./imports/import.ts";
import { importLoop } from "./imports/loop.ts";
import { createOrganiser } from "./imports/organise.ts";
import { createMediaRefresher } from "./imports/refresher.ts";
import { createRescorer } from "./imports/rescore.ts";
import { importsHandlers } from "./imports/routes.ts";
import {
  type AudioProber,
  ffprobe,
  ffprobeAudio,
  type Prober,
} from "./probe/probe.ts";
import { createChecks } from "./health/checks.ts";
import { createIssues } from "./health/health.ts";
import { healthHandlers, providerNames } from "./health/routes.ts";
import { statsHandlers } from "./stats/routes.ts";
import { createReleaseCheck } from "./updates/releases.ts";
import { updatesHandlers } from "./updates/routes.ts";
import { diskSpace } from "./health/disk.ts";
import * as s from "./api/contract/schema.ts";
import { webApp } from "./web.ts";
import { Covers } from "./music/covers.ts";
import { createAlbumFiles } from "./music/import.ts";
import { createMusic } from "./music/music.ts";
import { MusicBrainz } from "./music/musicbrainz.ts";
import { musicHandlers } from "./music/routes.ts";
import { createAlbumVideos } from "./music/youtube.ts";
import { createYoutubeAccount } from "./youtube/account.ts";
import { checkEveryMs as followEveryMs } from "./youtube/follow.ts";
import { youtubeHandlers } from "./youtube/routes.ts";
import { createYoutube } from "./youtube/youtube.ts";
import {
  createYtDlp,
  type YtDlp,
  ytDlpCopy,
  ytDlpUpdates,
} from "./youtube/ytdlp.ts";
import { createIndexers } from "./indexers/indexers.ts";
import { downloadHandlers } from "./downloads/routes.ts";
import { profileHandlers } from "./profiles/api.ts";
import { profileSections } from "./profiles/config.ts";
import { createProfiles } from "./profiles/service.ts";
import { trashHandlers } from "./scoring/api.ts";
import type { TrashSource } from "./scoring/github.ts";
import { createUpdates } from "./scoring/updates.ts";
import {
  createHistory,
  type History,
  type NewEvent,
} from "./history/history.ts";
import { libraryHandlers } from "./library/routes.ts";
import { createLinks } from "./metadata/links.ts";
import { createRefresher } from "./library/refresh.ts";
import { createUpcoming } from "./library/upcoming.ts";
import { createLibrary } from "./library/service.ts";
import { withTrigger } from "./history/trigger.ts";
import { createRunner, type Runner } from "./jobs/runner.ts";
import {
  embeddedKeys,
  type KeyOverrides,
  Keys,
  metadataSettingsKey,
} from "./metadata/keys.ts";
import type { Fetch } from "./metadata/http.ts";
import { Posters } from "./metadata/posters.ts";
import { Tmdb } from "./metadata/tmdb.ts";
import { Tvdb } from "./metadata/tvdb.ts";
import { pluginSection, testDeclared } from "./plugins/config-section.ts";
import { createInstances } from "./plugins/instances.ts";
import { builtins } from "./plugins/registry.ts";
import { pluginHandlers } from "./plugins/routes.ts";
import {
  type ConfigFile,
  configSection,
  createConfigFile,
} from "./settings/config-file.ts";
import { createDocuments, type Documents } from "./settings/documents.ts";
import { settingsHandlers } from "./settings/routes.ts";
import { rootFolders } from "./settings/root-folders.ts";
import { settingsSections } from "./settings/sections.ts";

export interface AppOptions {
  config: Pick<Config, "port" | "baseUrl"> & Partial<Config>;
  /** Where the Config File's secrets are read from. */
  env?: Record<string, string | undefined>;
  store: Store;
  version?: string;
  commit?: string;
  /** Who may call. Default: the accounts. */
  guard?: Guard;
  /** The routes of the pieces built on top, built from the core they record to, kick and stream through. */
  handlers?: (core: Core) => Handler[];
  stream?: StreamOptions;
  /** What reads a video file. Default: ffprobe on the PATH. */
  prober?: Prober;
  /** The same for a music file. */
  audioProber?: AudioProber;
  /** What fetches from YouTube. Default: yt-dlp, the copy in the config dir or the one on the PATH. */
  ytdlp?: YtDlp;
  /** What fetches a YouTube channel's pictures. */
  pictureFetch?: typeof fetch;
  /** How the pause between two YouTube downloads is waited out. */
  youtubeSleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** What says how full the disk of a followed show is. */
  youtubeDisk?: typeof diskSpace;
  /** What asks MusicBrainz and its cover archive, and how long it waits. */
  music?: { fetch: Fetch; gapMs?: number; patienceMs?: number };
  /** Where TRaSH's data comes from. `main` passes GitHub; without one it is unreachable, so no test asks GitHub. */
  trash?: TrashSource;
  /** The web app's build. `main` passes it; without one only the API is served. */
  web?: string;
  /** GitHub's API, for the update check. `main` passes it; without one GitHub is not asked. */
  github?: string;
}

const unreachable = () =>
  Promise.reject(new Error("no source of TRaSH data is configured"));
const noTrash: TrashSource = {
  latest: unreachable,
  download: unreachable,
  commits: unreachable,
};

export interface Core {
  history: History;
  jobs: Runner;
  stream: Stream;
  documents: Documents;
  configFile: ConfigFile;
  keys: Keys;
}

// What a recorded event tells an open tab to refetch.
function changedBy(event: NewEvent): [Resource, number | null][] {
  const out: [Resource, number | null][] = [["log", null]];
  if (event.titleId) out.push(["title", event.titleId]);
  if (event.albumId) out.push(["music", null]);
  if (event.grabId) out.push(["grab", event.grabId]);
  if (event.requestId) out.push(["request", event.requestId]);
  if (/^(grab|import)/.test(event.kind)) out.push(["queue", null]);
  if (/^blocklist/.test(event.kind)) out.push(["blocklist", null]);
  if (/^adoption/.test(event.kind)) out.push(["adoption", null]);
  if (/^(health|import)|^title_refreshed$|^original_offered$/.test(event.kind))
    out.push(["attention", null]);
  return out;
}

/** Builds the modules, wires them and serves. Loops run after `jobs.start()`. */
export function createApp({
  config,
  store,
  version = "dev",
  commit = "",
  env = process.env,
  guard: givenGuard,
  handlers,
  stream: streamOptions,
  trash = noTrash,
  github,
  prober = ffprobe,
  audioProber = ffprobeAudio,
  web,
  ytdlp,
  youtubeSleep,
  youtubeDisk,
  pictureFetch,
  music: musicSource,
}: AppOptions) {
  const history = createHistory(store);
  const jobs = createRunner(store);
  const stream = createStream(streamOptions);
  history.onRecord((event) => {
    for (const [resource, id] of changedBy(event)) stream.changed(resource, id);
  });
  stream.snapshot("jobs", () => jobList(jobs));
  stream.snapshot("activity", () => activity(jobs, adoption));

  const dataDir = config.dataDir ?? "/data";
  const documents = createDocuments(store);
  const accounts = createAccounts({
    store,
    documents,
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
  });
  const keys = new Keys({
    overrides: {
      read: () => documents.get<KeyOverrides>(metadataSettingsKey) ?? {},
      write: (value) => documents.put(metadataSettingsKey, value),
    },
    env: { tmdb: config.tmdbApiKey, tvdb: config.tvdbApiKey },
    embedded: embeddedKeys(),
  });

  const instances = createInstances(store, builtins());
  // What a change to a Profile, the Primary Language or TRaSH's data does to the files already stored.
  const rescore = (why: string, key?: string) =>
    key === undefined ? rescorer.all(why) : rescorer.profileKey(key, why);
  const issues = createIssues(store, history);
  const releases = createReleaseCheck({
    store,
    documents,
    history,
    issues,
    version,
    api: github,
  });
  const updates = createUpdates({
    store,
    history,
    source: trash,
    used: () => profiles.used(),
    rescore,
    kick: () => jobs.kick("trash"),
    githubAllowed: releases.enabled,
    onRejected: (message) =>
      issues.raise({
        key: "trash_rejected",
        kind: "trash_update_rejected",
        severity: "warning",
        message,
      }),
    onUpdated: () => issues.clear("trash_rejected"),
  });
  const profiles = createProfiles({
    store,
    history,
    snapshot: updates.current,
    changed: rescore,
  });

  const links = createLinks(store);
  const tmdb = new Tmdb({
    links,
    key: () => keys.key("tmdb"),
    baseUrl: config.tmdbApiUrl || undefined,
    imageBase: config.tmdbImageUrl || undefined,
    onCall: (error) => checks.observeMetadata(providerNames.tmdb, error),
    onClock: (reference, local) =>
      checks.observeClock(providerNames.tmdb, reference, local),
  });
  const tvdb = new Tvdb({
    key: () => keys.key("tvdb"),
    baseUrl: config.tvdbApiUrl || undefined,
    onCall: (error) => checks.observeMetadata(providerNames.tvdb, error),
  });
  const posters = new Posters({
    configDir: config.configDir ?? dataDir,
    imageBase: config.tmdbImageUrl || undefined,
  });
  const library = createLibrary({
    store,
    history,
    profiles,
    switched: (titleId, versionId, profile) =>
      rescorer.version(
        titleId,
        versionId,
        `the Version moved to the Profile ${profile}`,
      ),
    formats: (titleId) => rescorer.formats(titleId),
    requestsOf: (titleId) => requests.originsOf(titleId),
    reportsOf: (titleId) => reports.openOfTitle(titleId),
  });
  const upcoming = createUpcoming({ store, profiles });
  const roots = () => {
    const folders = rootFolders(documents, dataDir);
    return [...folders.movies, ...folders.series, ...folders.music];
  };
  const indexers = createIndexers({ instances, store, history });

  const feed = createFolderFeed(store);
  const health = {
    raise: issues.raise,
    clear: issues.clear,
    checkRootFolder: (path: string) => checks.checkRootFolder(path),
  };
  const media = createMediaRefresher({ instances, feed, health });
  const imports = createContext({
    store,
    history,
    profiles,
    prober,
    health,
    placeholders: library.addPlaceholders,
    folderChanged: media.changed,
  });
  const rescorer = createRescorer(imports);
  const ytdlpCopy = ytDlpCopy(config.configDir ?? dataDir);
  const youtubeAccount = createYoutubeAccount({
    documents,
    dir: join(config.configDir ?? dataDir, "youtube-cookies"),
  });
  const ytDlp = ytdlp ?? createYtDlp(ytdlpCopy.path, youtubeAccount);

  // A download client may never delete in or above where the Library lives.
  const downloads = createDownloads({
    instances,
    keep: roots,
    music: () =>
      store.db
        .query(
          "SELECT 1 FROM grabs WHERE album_id IS NOT NULL AND protocol != 'youtube' AND state NOT IN ('imported', 'failed') LIMIT 1",
        )
        .get() !== null,
  });
  const musicbrainz = new MusicBrainz({
    version,
    baseUrl: config.musicbrainzUrl || undefined,
    ...musicSource,
  });
  const musicRoots = () => rootFolders(documents, dataDir).music;
  const albumFiles = createAlbumFiles({
    store,
    roots: musicRoots,
    rootUsable: imports.rootUsable,
    prober: audioProber,
    musicbrainz,
    folderChanged: media.albumChanged,
  });
  const albumVideos = createAlbumVideos({
    store,
    history,
    roots: musicRoots,
    files: albumFiles,
    ytdlp: ytDlp,
    kick: () => jobs.kick("youtube"),
    moved: () => jobs.kick("downloads"),
    now: Date.now,
  });
  const youtube = createYoutube({
    store,
    history,
    documents,
    ytdlp: ytDlp,
    roots: () => rootFolders(documents, dataDir),
    folderChanged: media.changed,
    changed: () => stream.changed("youtube"),
    kick: () => jobs.kick("youtube"),
    albums: albumVideos,
    describeSoon: () => jobs.kick("youtube-details"),
    fetch: pictureFetch ?? fetch,
    sleep: youtubeSleep,
    disk: youtubeDisk,
  });
  const music = createMusic({
    store,
    history,
    roots: musicRoots,
    musicbrainz,
    files: albumFiles,
    covers: new Covers({
      configDir: config.configDir ?? dataDir,
      fetch: musicSource?.fetch,
    }),
    ytdlp: ytDlp,
    videos: albumVideos,
    indexers,
    downloads,
    cancelAlbum: (id) => acquire.cancelAlbum(id),
    discard: (id) => acquire.discard(id),
    grabsPaused: () => pause.paused(),
    kickSearch: () => jobs.kick("search"),
    changed: () => {
      stream.changed("music");
      stream.changed("attention");
    },
  });

  const enabled = (contract: ContractId) =>
    instances.enabled(contract).map(({ id, name }) => ({ id, name }));
  // One cheap lookup of a title that has always existed: The Matrix and Breaking Bad. A provider without a key is not in
  // use, and a call would only raise a row for it.
  const probes = {
    [providerNames.tmdb]: async () =>
      void (keys.key("tmdb") && (await tmdb.movie(603))),
    [providerNames.tvdb]: async () =>
      void (keys.key("tvdb") && (await tvdb.series(81189))),
  };
  const checks = createChecks({
    issues,
    setupDone: () => setupCompleted(documents),
    rootFolders: roots,
    dataDir,
    downloadClient: () => enabled("download_client.v1")[0],
    indexers: () => enabled("indexer.v1"),
    mediaServers: () => enabled("media_server.v1"),
    pingClient: () => downloads.ping(),
    testMediaServer: async ({ id }) => {
      const instance = instances.get(id);
      const { plugin, connection } = instances.resolve(
        instance.pluginId,
        id,
        undefined,
        false,
      );
      await instances.test(plugin, connection, true);
    },
    probes,
    unmanaged: () => {
      const folders = store.db
        .query<{ path: string }, []>(
          "SELECT root_folder || '/' || folder AS path FROM titles WHERE folder IS NOT NULL UNION ALL SELECT root_folder || '/' || folder FROM youtube_channels",
        )
        .all()
        .map((row) => join(row.path));
      return unmanagedEntries(
        rootFolders(documents, dataDir),
        recordedPaths(folders),
        imports.records.heldPaths(),
      );
    },
    strayProxies: () => {
      const proxy = reverseProxy(documents);
      if (!proxy.enabled) return [];
      // Sent more than once, and within the last day.
      return store.db
        .query<{ ip: string }, [number]>(
          "SELECT ip FROM untrusted_proxy_headers WHERE count >= 2 AND last_seen > ?",
        )
        .all(Date.now() - 24 * 3_600_000)
        .map((row) => row.ip)
        .filter((ip) => !trusts(proxy, ip));
    },
  });
  instances.onCheck((instance, error, tested) => {
    if (!instance.enabled || error?.code === "rate_limited") return;
    // A failed Test of the download client or an indexer says nothing: their rows and grace timers follow real calls.
    // A media server has no other calls to go by.
    if (error && tested && instance.contract !== "media_server.v1") return;
    // A passed Test also ends the warning about a refresh that failed.
    if (!error && tested && instance.contract === "media_server.v1")
      issues.clear(`refresh_failed:${instance.id}`);
    const failure = error
      ? { auth: error.code === "auth", message: error.message }
      : null;
    if (instance.contract === "download_client.v1")
      checks.observeClient(instance, failure);
    else if (instance.contract === "indexer.v1")
      checks.observeIndexer(instance, failure);
    else checks.observeMediaServer(instance, failure);
  });
  const gone = (titleId: number) => `gone_upstream:${titleId}`;
  const refresher = createRefresher({
    library,
    tmdb,
    tvdb,
    posters,
    history,
    profiles,
    documents,
    gone: (titleId) => {
      const { title, original_title } = library.detail(titleId);
      const message = `${title || original_title} is gone upstream: the metadata provider no longer has it`;
      issues.raise({
        key: gone(titleId),
        kind: "title_gone_upstream",
        severity: "warning",
        subject: { titleId },
        message,
      });
    },
    found: (titleId) => issues.clear(gone(titleId)),
    renamed: (titleId) => organiser.rename(titleId),
  });
  stream.snapshot("attention", () => {
    const rows = [...issues.list(), ...liveRows()];
    return { count: rows.length, severity: rows[0]?.severity ?? null };
  });

  // Switching Pause Grabs off makes due again what was searched while it was on.
  const pause = createPause(documents, (since) => {
    acquire.searchedSince(since);
    jobs.kick("search");
  });
  const acquire = createAcquire({
    store,
    history,
    downloads,
    indexers,
    profiles,
    library,
    albums: music.auto,
    own: albumVideos,
    grabsPaused: pause.paused,
    searchMoved: () => stream.changed("search"),
    queueMoved: () => stream.changed("queue"),
  });
  const kickSearch = () => jobs.kick("search");
  const requests = createRequests({
    store,
    history,
    library,
    profiles,
    documents,
    dataDir,
    tmdb,
    tvdb,
    posters,
    acquire,
    kickSearch,
  });
  const reports = createReports({ store, library, acquire });
  const silo = createSiloSettings(documents, instances, history);
  const readPlays = createPlays({
    store,
    instances,
    also: () => silo.get().instance,
  });
  const organiser = createOrganiser(imports, (grabId, reason) => {
    if (!acquire.blockGrab(grabId, reason)) throw new Error("the Grab is gone");
  });
  const cleanup = createCleanup(imports);
  const spaceTrash = createTrash({
    store,
    context: imports,
    library,
    rescore: (titleId, versionId) =>
      rescorer.version(titleId, versionId, "it was put back from the trash"),
  });
  const watchAheadOn = () => {
    const { watch_ahead, instance } = silo.get();
    return watch_ahead && instance !== null;
  };
  const watchAhead = createWatchAhead({
    store,
    history,
    requests,
    returns: createReturns({
      store,
      context: imports,
      library,
      trash: spaceTrash,
    }),
    instance: () => silo.get().instance,
    on: watchAheadOn,
    kickSearch,
  });
  const space = createSpace({
    store,
    library,
    trash: spaceTrash,
    imports,
    instances,
    readPlays,
    watchAheadInstance: () => silo.get().instance,
    watchAhead: watchAheadOn,
  });
  const adoption = createAdoption({
    store,
    context: imports,
    library,
    rescorer,
    profiles,
    tmdb,
    tvdb,
    roots: () => rootFolders(documents, dataDir),
  });

  const liveRows = () => [
    ...grabRows(store, acquire, () => enabled("download_client.v1")[0]?.name),
    ...albumRows(music),
    ...quietRows(requests),
  ];
  const configFile = createConfigFile(config.configFile ?? "");
  withTrigger({ kind: "startup", actor: null, via: "config file" }, () => {
    configFile.apply(
      store,
      [
        ...settingsSections({ accounts, documents, history, dataDir }),
        ...profileSections(profiles),
        pluginSection(instances),
        pauseSection(pause, history),
        silo.section,
        configSection(
          "check_github_updates",
          s.boolean(),
          (on) => void releases.setEnabled(on, "declared in the Config File"),
        ),
      ],
      env,
    );
  });
  updates.start();
  // What an earlier file declared goes back to the UI.
  if (!configFile.declares("plugin_instances")) instances.undeclare();
  else testDeclared(instances);
  // A file that declares everything leaves the wizard nothing to do.
  if (
    configFile.path &&
    Object.values(setupState(store, documents).sections).every(
      (state) => state === "done",
    )
  )
    completeSetup(documents);

  jobs.add({
    name: "prune",
    run: () => {
      history.prune();
      accounts.pruneSessions();
      feed.prune();
    },
    everyMs: 3_600_000,
  });
  // Before the Imports, so that what a crash left half moved is settled first.
  jobs.add({
    name: "space-trash",
    run: () => spaceTrash.run(),
    everyMs: 3_600_000,
  });
  for (const loop of acquire.loops) jobs.add(loop);
  // What makes something due, or gives the download client work, is followed at once.
  history.onRecord((event) => {
    if (
      [
        "title_added",
        "album_added",
        "version_added",
        "version_changed",
        "monitoring",
      ].includes(event.kind)
    )
      jobs.kick("search");
    if (event.kind === "grab") jobs.kick("downloads");
    if (event.kind === "grab_completed") jobs.kick("import");
    const rules =
      event.kind === "settings_changed" &&
      (event.data as { keys?: string[] } | undefined)?.keys?.some((k) =>
        /^(language_region|profiles)\./.test(k),
      );
    if (event.kind.startsWith("trash") || rules) acquire.rescored();
    // Music may be off now.
    if (event.kind === "settings_changed") albumVideos.check();
  });
  jobs.add(updates.loop);
  jobs.add(refresher.loop);
  jobs.add(importLoop(acquire, createImporter(imports), albumFiles));
  jobs.add({
    name: "health",
    run: () => checks.run(),
    everyMs: 5 * 60_000,
    runnable: true,
  });
  jobs.add(releases.loop);
  jobs.add({
    name: "youtube",
    run: (pass) => youtube.run(pass.signal),
    everyMs: 60_000,
  });
  jobs.add({
    name: "youtube-details",
    run: (pass) => youtube.describe(pass.signal),
    everyMs: 3_600_000,
  });
  jobs.add({
    name: "youtube-follow",
    run: (pass) => youtube.followPass(pass.signal),
    everyMs: 5 * 60_000,
    runsEveryMs: followEveryMs,
  });
  // Only main asks the outside: without GitHub, yt-dlp is not updated either.
  if (github) jobs.add(ytDlpUpdates(ytdlpCopy, documents));
  jobs.add({
    name: "plays",
    run: async (pass) => {
      if (await readPlays(pass.signal)) jobs.kick("watch-ahead");
    },
    everyMs: 15 * 60_000,
  });
  jobs.add({
    name: "watch-ahead",
    run: () => watchAhead(),
    everyMs: 15 * 60_000,
  });
  jobs.add({
    name: "backup",
    run: () => store.backupDaily(),
    everyMs: 3_600_000,
    runsEveryMs: 24 * 3_600_000,
  });

  const all = [
    ...systemHandlers({
      version,
      commit,
      baseUrl: config.baseUrl,
      history,
      jobs,
      adoption,
    }),
    handle(getStream, ({ request, noTimeout }) => {
      noTimeout();
      return stream.response(request);
    }),
    ...authHandlers({ store, documents, accounts, configFile }),
    ...settingsHandlers({
      store,
      documents,
      history,
      configFile,
      keys,
      dataDir,
    }),
    ...profileHandlers(profiles, configFile, history, rescorer.belowCutoff),
    ...trashHandlers(updates),
    ...pluginHandlers(instances),
    ...downloadHandlers(instances, store),
    ...libraryHandlers({
      library,
      history,
      profiles,
      documents,
      dataDir,
      tmdb,
      tvdb,
      links,
      posters,
      refresher,
      upcoming,
      acquire,
      organiser,
      settled: (titleId) => issues.clear(gone(titleId)),
      kickSearch: () => jobs.kick("search"),
    }),
    ...acquireHandlers({
      store,
      acquire,
      pause,
      history,
      configFile,
      kickSearch: () => jobs.kick("search"),
      kickImport: () => jobs.kick("import"),
      nextSearchAt: () =>
        jobs.list().find((j) => j.loop.name === "search")?.nextAt ?? null,
      indexers,
      stream,
    }),
    ...healthHandlers({
      version,
      startedAt: Date.now(),
      store,
      issues,
      checks,
      library,
      instances,
      indexers,
      keys,
      trash: updates,
      update: releases.update,
      dataDir,
      rootFolders: roots,
      grabsPaused: pause.paused,
      liveRows,
      dismissLive: (id) =>
        id.startsWith(quietRow) &&
        requests.dismissQuiet(Number(id.slice(quietRow.length))),
      originals: () =>
        acquire.offers
          .list()
          .filter((o) => !o.dismissed)
          .map(offerView),
    }),
    ...statsHandlers({
      store,
      library,
      instances,
      country: () => profiles.region().release_date_country,
      disks: () =>
        roots().flatMap((path) => {
          try {
            return [{ path, ...diskSpace(path) }];
          } catch {
            return [];
          }
        }),
      clientFailing: () => !!checks.client(),
      activeSpeed: () =>
        acquire
          .active()
          .reduce(
            (sum, a) =>
              sum +
              (a.live.phase === "downloading" ? a.live.bytesPerSecond : 0),
            0,
          ),
      belowCutoff: () =>
        [...rescorer.belowCutoff().values()].reduce((sum, n) => sum + n, 0),
    }),
    ...updatesHandlers({
      version,
      commit,
      releases,
      trash: updates,
      configFile,
      kick: () => jobs.kick("updates"),
    }),
    ...requestHandlers({ requests, silo, configFile }),
    ...reportHandlers(reports),
    ...youtubeHandlers(youtube, youtubeAccount, history),
    ...musicHandlers(music),
    ...importsHandlers({ library, organiser, cleanup, feed }),
    ...spaceHandlers(space, spaceTrash),
    ...adoptionHandlers({
      adoption,
      baseUrl: config.baseUrl,
      hasPoster: (id) => library.has(id) && !!library.poster(id).posterPath,
    }),
    ...(handlers?.({ history, jobs, stream, documents, configFile, keys }) ??
      []),
  ];
  const guard = givenGuard ?? accounts.guard;
  const root = `${config.baseUrl}${apiRoot}`;
  const spec = openapi(
    all.map((handler) => handler.route),
    { version, baseUrl: config.baseUrl },
  );
  const unknown = () =>
    new Problem(404, "not_found", "no such API endpoint").response();

  const server = Bun.serve({
    port: config.port,
    // Bun cuts a request off after 10 s; a search over slow indexers takes longer.
    idleTimeout: 60,
    routes: {
      ...apiRoutes({
        baseUrl: config.baseUrl,
        guard,
        handlers: all,
        changed: stream.changed,
      }),
      [`${root}/openapi.json`]: { GET: () => Response.json(spec) },
      [`${config.baseUrl}/api/*`]: unknown,
      [`${config.baseUrl}/ping`]: {
        GET: () => {
          try {
            store.db.query("SELECT 1 FROM settings LIMIT 1").get();
            return new Response();
          } catch (error) {
            console.error("ping: database unreachable", error);
            return new Response(null, { status: 503 });
          }
        },
      },
    },
    fetch:
      web === undefined
        ? () => new Response("Not found", { status: 404 })
        : webApp(web, config.baseUrl),
  });

  return {
    server,
    history,
    jobs,
    stream,
    adoption,
    async stop(): Promise<void> {
      await Promise.all([
        jobs.stop(),
        refresher.stop(),
        acquire.stop(),
        adoption.stop(),
      ]);
      await media.stop();
      stream.close();
      await server.stop();
    },
  };
}
