import notices from "../../THIRD_PARTY_NOTICES.md" with { type: "text" };
import * as contract from "../api/contract/updates.ts";
import { handle, type Handler } from "../api/router.ts";
import { iso } from "../api/system.ts";
import type { Updates } from "../scoring/updates.ts";
import type { ConfigFile } from "../settings/config-file.ts";
import type { ReleaseCheck } from "./releases.ts";

export interface UpdatesRoutesDeps {
  version: string;
  commit: string;
  releases: ReleaseCheck;
  trash: Updates;
  configFile: ConfigFile;
  /** Wakes the update check. */
  kick: () => void;
}

export function updatesHandlers({
  version,
  commit,
  releases,
  trash,
  configFile,
  kick,
}: UpdatesRoutesDeps): Handler[] {
  const settings = () => ({
    check_github_updates: releases.enabled(),
    from_config_file: configFile.declares("check_github_updates"),
  });
  return [
    handle(contract.getUpdatesSettings, settings),
    handle(
      contract.patchUpdatesSettings,
      ({ body }) => {
        configFile.refuse("check_github_updates");
        if (
          body.check_github_updates !== undefined &&
          releases.setEnabled(body.check_github_updates)
        )
          kick();
        return settings();
      },
      ["attention"],
    ),
    handle(contract.getNotices, () => ({ markdown: notices })),
    handle(contract.getAbout, () => {
      const checkedAt = releases.checkedAt();
      return {
        version,
        commit,
        license: "GPL-3.0-only",
        trash_commit: trash.status().commit,
        check_github_updates: releases.enabled(),
        checked_at: checkedAt === null ? null : iso(checkedAt),
        update: releases.update(),
      };
    }),
  ];
}
