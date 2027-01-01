import {
  displayFields,
  upcomingFiltersPatch,
} from "../api/contract/settings.ts";
import * as s from "../api/contract/schema.ts";
import type { Accounts } from "../auth/accounts.ts";
import { minPasswordLength, tooShort } from "../auth/accounts.ts";
import {
  checkReverseProxy,
  type ReverseProxy,
  reverseProxy,
  reverseProxyKey,
} from "../auth/proxy.ts";
import type { History } from "../history/history.ts";
import { changedKeys, recordChange } from "./changes.ts";
import {
  type ConfigSection,
  configSection,
  secretFrom,
} from "./config-file.ts";
import {
  display,
  displayKey,
  type DisplayPatch,
  patchDisplay,
} from "./display.ts";
import type { Documents } from "./documents.ts";
import {
  checkMusicApart,
  checkRootFolders,
  type RootFolders,
  rootFolders,
  rootFoldersKey,
} from "./root-folders.ts";

export interface SectionDeps {
  accounts: Accounts;
  documents: Documents;
  history: History;
  dataDir: string;
}

/** The Config File sections of accounts and settings. Every field of a declared section is required, but for display. */
export function settingsSections({
  accounts,
  documents,
  history,
  dataDir,
}: SectionDeps): ConfigSection[] {
  const record = (keys: string[]) =>
    recordChange(history, keys, "declared in the Config File");
  const save = (name: string, key: string, before: object, after: object) => {
    const keys = changedKeys(name, before, after);
    if (!keys.length) return;
    documents.put(key, after);
    record(keys);
  };
  const refuseAny = (
    section: string,
    errors: { message: string; field: string }[],
  ) => {
    if (errors.length)
      throw new Error(
        errors.map((e) => `${section}.${e.field}: ${e.message}`).join("; "),
      );
  };

  return [
    configSection(
      "account",
      s.object({ username: s.string(), password_env: s.string() }),
      (declared, env) => {
        const username = declared.username.trim();
        if (!username) throw new Error("account.username is required");
        const password = secretFrom(
          env,
          "account.password_env",
          declared.password_env,
        );
        if (tooShort(password))
          throw new Error(
            `account.password_env: the password must be at least ${minPasswordLength} characters`,
          );
        if (accounts.declare(username, password)) record(["account"]);
      },
    ),
    configSection(
      "root_folders",
      s.object({
        movies: s.array(s.string()),
        series: s.array(s.string()),
        music: s.optional(s.array(s.string())),
      }),
      ({ music = [], ...rest }) => {
        const declared: RootFolders = { ...rest, music };
        refuseAny("root_folders", [
          ...checkRootFolders(declared),
          ...checkMusicApart(declared),
        ]);
        // Saved even when it equals the unsaved default, so that setup sees it.
        const keys = documents.get(rootFoldersKey)
          ? changedKeys(
              "root_folders",
              rootFolders(documents, dataDir),
              declared,
            )
          : [
              "root_folders.movies",
              "root_folders.series",
              ...(music.length ? ["root_folders.music"] : []),
            ];
        if (!keys.length) return;
        documents.put(rootFoldersKey, declared);
        record(keys);
      },
    ),
    configSection(
      "display",
      s.object({
        season_order: s.optional(displayFields.season_order),
        seasons_open: s.optional(displayFields.seasons_open),
        manual_search_sort: s.optional(displayFields.manual_search_sort),
        upcoming_display: s.optional(displayFields.upcoming_display),
        upcoming_filters: s.optional(upcomingFiltersPatch),
      }),
      (declared: DisplayPatch) => {
        if (!Object.keys(declared).length)
          throw new Error("display: name at least one setting");
        // The filters are declared as a whole: one left out is the default.
        const patch = declared.upcoming_filters
          ? {
              ...declared,
              upcoming_filters: {
                kind: "all" as const,
                wanted_only: false,
                hide_imported: false,
                ...declared.upcoming_filters,
              },
            }
          : declared;
        save(
          "display",
          displayKey,
          display(documents),
          patchDisplay(display(documents), patch),
        );
      },
    ),
    configSection(
      "reverse_proxy",
      s.object({
        enabled: s.boolean(),
        trusted_proxies: s.array(s.string()),
        header: s.string(),
      }),
      (declared: ReverseProxy) => {
        refuseAny("reverse_proxy", checkReverseProxy(declared));
        save(
          "reverse_proxy",
          reverseProxyKey,
          reverseProxy(documents),
          declared,
        );
      },
    ),
  ];
}
