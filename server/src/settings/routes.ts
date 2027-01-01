import * as contract from "../api/contract/settings.ts";
import { invalidFields } from "../api/problem.ts";
import { handle, type Handler } from "../api/router.ts";
import { iso } from "../api/system.ts";
import {
  checkReverseProxy,
  reverseProxy,
  reverseProxyKey,
} from "../auth/proxy.ts";
import type { Store } from "../db/store.ts";
import type { History } from "../history/history.ts";
import type { Keys } from "../metadata/keys.ts";
import { changedKeys, recordChange } from "./changes.ts";
import type { ConfigFile } from "./config-file.ts";
import { display, displayKey, patchDisplay } from "./display.ts";
import type { Documents } from "./documents.ts";
import {
  checkMusicApart,
  checkRootFolders,
  rootFolders,
  rootFoldersKey,
} from "./root-folders.ts";

export interface SettingsDeps {
  store: Store;
  documents: Documents;
  history: History;
  configFile: ConfigFile;
  keys: Keys;
  dataDir: string;
}

const displayNames = [
  "season_order",
  "seasons_open",
  "manual_search_sort",
  "upcoming_display",
  "upcoming_filters",
] as const;

export function settingsHandlers({
  store,
  documents,
  history,
  configFile,
  keys,
  dataDir,
}: SettingsDeps): Handler[] {
  const roots = () => ({
    ...rootFolders(documents, dataDir),
    from_config_file: configFile.declares("root_folders"),
  });

  const declaredDisplay = () =>
    configFile.declared<Record<string, unknown>>("display") ?? {};
  const views = () => ({
    ...display(documents),
    from_config_file: Object.fromEntries(
      displayNames.map((name) => [
        name,
        Object.hasOwn(declaredDisplay(), name),
      ]),
    ) as Record<(typeof displayNames)[number], boolean>,
  });

  const proxy = () => ({
    ...reverseProxy(documents),
    untrusted: store.db
      .query<
        { ip: string; value: string; count: number; last_seen: number },
        []
      >(
        "SELECT ip, value, count, last_seen FROM untrusted_proxy_headers ORDER BY last_seen DESC LIMIT 50",
      )
      .all()
      .map((row) => ({ ...row, last_seen: iso(row.last_seen) })),
    from_config_file: configFile.declares("reverse_proxy"),
  });

  const providerKeys = () => {
    const set = keys.overridden();
    return { tmdb_api_key_set: set.tmdb, tvdb_api_key_set: set.tvdb };
  };

  return [
    handle(contract.rootFolders.get, roots),
    handle(contract.rootFolders.patch, ({ body }) => {
      configFile.refuse("root_folders");
      const errors = checkRootFolders(body);
      if (errors.length) throw invalidFields(errors);
      const before = rootFolders(documents, dataDir);
      const after = {
        movies: body.movies ?? before.movies,
        series: body.series ?? before.series,
        music: body.music ?? before.music,
      };
      const overlaps = checkMusicApart(after);
      if (overlaps.length) throw invalidFields(overlaps);
      documents.put(rootFoldersKey, after);
      recordChange(history, changedKeys("root_folders", before, after));
      return roots();
    }),
    handle(contract.display.get, views),
    handle(contract.display.patch, ({ body }) => {
      for (const name of Object.keys(body))
        if (Object.hasOwn(declaredDisplay(), name))
          configFile.refuse("display", `display.${name}`);
      const before = display(documents);
      const after = patchDisplay(before, body);
      documents.put(displayKey, after);
      recordChange(history, changedKeys("display", before, after));
      return views();
    }),
    handle(contract.reverseProxy.get, proxy),
    handle(contract.reverseProxy.patch, ({ body }) => {
      configFile.refuse("reverse_proxy");
      const before = reverseProxy(documents);
      const after = {
        ...before,
        ...body,
        header: (body.header ?? before.header).trim(),
      };
      const errors = checkReverseProxy(after);
      if (errors.length) throw invalidFields(errors);
      documents.put(reverseProxyKey, after);
      recordChange(history, changedKeys("reverse_proxy", before, after));
      return proxy();
    }),
    handle(contract.metadata.get, providerKeys),
    handle(contract.metadata.patch, ({ body }) => {
      keys.setOverrides({
        tmdb: body.tmdb_api_key?.trim(),
        tvdb: body.tvdb_api_key?.trim(),
      });
      // The keys are secrets: the Log says only which were sent.
      recordChange(
        history,
        Object.keys(body).map((key) => `metadata.${key}`),
      );
      return providerKeys();
    }),
  ];
}
