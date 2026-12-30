import * as contract from "../api/contract/health.ts";
import type { Infer } from "../api/contract/schema.ts";
import { conflict, notFound } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import { iso } from "../api/system.ts";
import type { Store } from "../db/store.ts";
import type { Indexers } from "../indexers/indexers.ts";
import type { Library } from "../library/service.ts";
import type { Keys, Provider } from "../metadata/keys.ts";
import type { Instances } from "../plugins/instances.ts";
import { numberOf } from "../plugins/plugin.ts";
import type { Updates } from "../scoring/updates.ts";
import { responseTimes } from "../stats/stats.ts";
import type { Failing, Checks, Ref } from "./checks.ts";
import { drifting } from "./clock.ts";
import { diskSpace, lowDiskFloor, type Space } from "./disk.ts";
import type { IssueRow, Issues } from "./health.ts";

type Action = Infer<typeof contract.attentionAction>;
type Status = Infer<typeof contract.systemStatus>;

/** The metadata providers as health names them. */
export const providerNames: Record<Provider, string> = {
  tmdb: "TMDB",
  tvdb: "TheTVDB",
};

const action = (
  key: string,
  label: string,
  method: Action["method"],
  path: string,
  extra: Partial<Action> = {},
): Action => ({
  key,
  label,
  method,
  path,
  body: null,
  confirm: null,
  ...extra,
});
const open = (path: string, label: string) =>
  action("open", label, "GET", path);
const test = (r: IssueRow) =>
  action(
    "test",
    "Test",
    "POST",
    `/plugin-instances/${r.subject.pluginInstanceId}/test`,
  );
// The history of the rows that come and go.
const log = action(
  "log",
  "Show in the Log",
  "GET",
  "/log?q=kind:health_raised,health_cleared",
);
const mediaServer = (r: IssueRow) => [
  test(r),
  open("/settings/media-servers", "Open Media servers"),
  log,
];

/** Each kind's buttons. A kind without an entry shows its message only, plus Dismiss when the row allows it. */
const actions: Record<string, (row: IssueRow) => Action[]> = {
  download_client_unreachable: (r) => [
    test(r),
    open("/settings/download-client", "Open in Settings"),
    log,
  ],
  no_indexer: () => [open("/settings/indexers", "Open Indexers")],
  root_folder_unavailable: () => [
    open("/settings/root-folders", "Open Root folders"),
    log,
  ],
  metadata_provider_failing: () => [
    open("/settings/metadata", "Open provider keys"),
    log,
  ],
  indexer_failing: (r) => [
    test(r),
    open("/settings/indexers", "Open in Settings"),
    action(
      "disable",
      "Disable",
      "PATCH",
      `/plugin-instances/${r.subject.pluginInstanceId}`,
      { body: { enabled: false } },
    ),
    log,
  ],
  title_gone_upstream: (r) => [
    action("remove", "Remove", "DELETE", `/titles/${r.subject.titleId}`, {
      confirm: "Remove this Title from the Library? Files stay on disk.",
    }),
    action("keep", "Keep as is", "PATCH", `/titles/${r.subject.titleId}`, {
      body: { metadata_frozen: true },
    }),
  ],
  security_fix_available: () => [open("/about", "Open About")],
  refresh_failed: mediaServer,
  media_server_unreachable: mediaServer,
  plex_no_section: () => [
    open("/settings/media-servers", "Open Media servers"),
  ],
  trash_update_rejected: () => [
    action("update_trash", "Update from TRaSH", "POST", "/trash/update"),
  ],
  unmanaged_folders: () => [open("/adoption", "Open Adoption")],
  clock_drift: () => [log],
  untrusted_proxy_header: () => [open("/settings/security", "Open Security")],
};

export interface HealthRoutesDeps {
  version: string;
  startedAt: number;
  store: Store;
  issues: Issues;
  checks: Checks;
  library: Library;
  instances: Instances;
  indexers: Indexers;
  keys: Keys;
  trash: Updates;
  update: () => Status["update"];
  dataDir: string;
  rootFolders: () => string[];
  disk?: (path: string) => Space;
  grabsPaused?: () => boolean;
  /** Rows that are read from what is there now, not raised: stalled Imports and stuck downloads. */
  liveRows?: () => Infer<typeof contract.attentionRow>[];
  /** Dismisses one of the live rows; false when the id is none that can be. */
  dismissLive?: (id: string) => boolean;
  originals?: () => Infer<typeof contract.attention>["originals"]["items"];
  now?: () => number;
}

export function healthHandlers(deps: HealthRoutesDeps): Handler[] {
  const {
    version,
    startedAt,
    store,
    issues,
    checks,
    library,
    instances,
    indexers,
    keys,
    trash,
    update,
    dataDir,
    rootFolders,
    disk = diskSpace,
    grabsPaused,
    liveRows = () => [],
    dismissLive = () => false,
    originals = () => [],
    now = Date.now,
  } = deps;

  function rows(): Infer<typeof contract.attentionRow>[] {
    const all = new Map(instances.list().map((i) => [i.id, i]));
    const raised = issues
      .list()
      .map((r): Infer<typeof contract.attentionRow> => {
        const id = `health-${r.id}`;
        const instance = all.get(r.subject.pluginInstanceId ?? 0);
        // What the Config File declares cannot be changed here, but for an `enabled` it leaves out.
        const refused = (a: Action) =>
          a.key === "disable" &&
          !!instance?.declared &&
          instances.enabledByFile(instance);
        const own = (actions[r.kind]?.(r) ?? []).filter((a) => !refused(a));
        if (r.dismissible)
          own.push(
            action("dismiss", "Dismiss", "POST", `/attention/${id}/dismiss`),
          );
        return {
          id,
          severity: r.severity,
          kind: r.kind,
          message: r.message,
          since: iso(r.firstAt),
          count: r.count,
          subject: {
            title_id: r.subject.titleId ?? null,
            version_id: r.subject.versionId ?? null,
            grab_id: r.subject.grabId ?? null,
            plugin_instance_id: r.subject.pluginInstanceId ?? null,
          },
          actions: own,
        };
      });
    // Blocking first, then newest first.
    return [...raised, ...liveRows()].sort(
      (a, b) =>
        Number(b.severity === "blocking") - Number(a.severity === "blocking") ||
        b.since.localeCompare(a.since),
    );
  }

  function longMissing(): Infer<typeof contract.attention>["long_missing"] {
    // Why the latest failed Grab of each Version failed.
    const failures = new Map(
      store.db
        .query<{ version_id: number; failure: string }, []>(
          "SELECT version_id, failure FROM grabs WHERE state = 'failed' AND version_id IS NOT NULL AND failure IS NOT NULL ORDER BY id",
        )
        .all()
        .map((r) => [r.version_id, r.failure]),
    );
    const items = library.rows({ longMissing: true }).flatMap((t) =>
      (["hd", "uhd"] as const).flatMap((resolution) => {
        const v = t.versions[resolution];
        return v?.long_missing
          ? [
              {
                title_id: t.id,
                version_id: v.id,
                title: t.title,
                resolution,
                profile_key: v.profile_key,
                wanted_since: v.wanted_since!,
                last_failure: failures.get(v.id) ?? null,
                has_poster: t.has_poster,
              },
            ]
          : [];
      }),
    );
    items.sort((a, b) => b.wanted_since.localeCompare(a.wanted_since));
    return { count: items.length, items: items.slice(0, 5) };
  }

  const failing = (f: Failing | undefined) => ({
    message: f?.message ?? null,
    since: f ? iso(f.since) : null,
  });
  const orNull = (at: number) => (at ? iso(at) : null);

  function status(): Status {
    const client = instances.enabled("download_client.v1")[0];
    const answers = responseTimes(store, now());
    const shown = new Map(issues.list().map((r) => [r.key, r]));
    const service = (
      kind: "metadata_provider" | "media_server",
      name: string,
      key: string,
      ref: Ref | null,
      whose: "own" | "project" | null,
    ) => {
      const row = shown.get(key);
      return {
        kind,
        name,
        state: row ? ("failing" as const) : ("ok" as const),
        instance_id: ref?.id ?? null,
        message: row?.message ?? null,
        since: row ? iso(row.firstAt) : null,
        key: whose,
      };
    };
    const paths = [dataDir, ...rootFolders()];
    const db = store.info();
    const clock = checks.clock();
    const t = trash.status();
    return {
      version,
      started_at: iso(startedAt),
      update: update(),
      grabs_paused: grabsPaused?.() ?? false,
      download_client: client
        ? {
            state: checks.client() ? "failing" : "ok",
            name: client.name,
            instance_id: client.id,
            ...failing(checks.client()),
          }
        : {
            state: "none",
            name: null,
            instance_id: null,
            ...failing(undefined),
          },
      indexers: instances
        .list()
        .filter((i) => i.contract === "indexer.v1")
        .map((i) => {
          const b = indexers.status(
            i.id,
            numberOf({ id: i.id, config: i.config }, "api_requests_per_day"),
            numberOf({ id: i.id, config: i.config }, "grabs_per_day"),
            0,
          );
          const failure = i.enabled ? checks.indexer(i.id) : undefined;
          return {
            instance_id: i.id,
            name: i.name,
            state: !i.enabled
              ? ("disabled" as const)
              : failure
                ? ("failing" as const)
                : ("ok" as const),
            ...failing(failure),
            search_used: b.searchUsed,
            search_max: b.searchMax || null,
            grab_used: b.grabMax ? b.grabUsed : null,
            grab_max: b.grabMax || null,
            search_paused_until: orNull(b.searchPausedUntil),
            grabs_paused_until: orNull(b.grabsPausedUntil),
            grabs_paused: b.grabsPaused,
            median_ms: answers.get(i.id) ?? null,
          };
        }),
      disks: paths.flatMap((path) => {
        try {
          const { free, total, filesystem } = disk(path);
          return [
            {
              path,
              free_bytes: free,
              total_bytes: total,
              low_free_bytes: lowDiskFloor(total),
              filesystem,
            },
          ];
        } catch {
          return [];
        }
      }),
      services: [
        ...(["tmdb", "tvdb"] as const)
          .filter((p) => keys.key(p))
          .map((p) =>
            service(
              "metadata_provider",
              providerNames[p],
              `metadata:${providerNames[p]}`,
              null,
              keys.origin(p),
            ),
          ),
        ...instances
          .enabled("media_server.v1")
          .map((i) =>
            service("media_server", i.name, `media_server:${i.id}`, i, null),
          ),
      ],
      database: {
        size_bytes: db.sizeBytes,
        backups: db.backups,
        last_backup_at: db.lastBackup ? iso(db.lastBackup.at) : null,
        last_backup_bytes: db.lastBackup?.bytes ?? null,
      },
      clock: clock
        ? {
            state: drifting(clock) ? "drifting" : "in_sync",
            offset_seconds: Math.round(clock.offsetMs / 1000),
            source: clock.source,
            checked_at: iso(clock.at),
          }
        : {
            state: "unknown",
            offset_seconds: null,
            source: null,
            checked_at: null,
          },
      trash: {
        commit: t.commit,
        committed_at: iso(Date.parse(t.committedAt)),
        checked_at: orNull(t.checkedAt ?? 0),
        auto_update: t.autoUpdate,
      },
    };
  }

  return [
    handle(contract.getAttention, () => {
      const list = rows();
      const offered = originals();
      return {
        count: list.length,
        severity: list[0]?.severity ?? null,
        rows: list,
        long_missing: longMissing(),
        originals: { count: offered.length, items: offered },
      };
    }),
    handle(
      contract.dismissAttention,
      ({ params }) => {
        if (dismissLive(params.id)) return;
        const id = /^health-(\d+)$/.exec(params.id)?.[1];
        const outcome = id ? issues.dismiss(Number(id)) : "not_found";
        if (outcome === "not_found")
          throw notFound("no such Needs attention row");
        if (outcome === "not_dismissible")
          throw conflict("this row clears itself once the problem is fixed");
      },
      ["attention"],
    ),
    handle(contract.getSystemStatus, status),
  ];
}
